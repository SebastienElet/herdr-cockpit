import type { Repo, Sha, Timestamp, WorkId } from "../contracts.ts";
import type { RunKind, RunRow, RunState } from "./types.ts";
import type { Database } from "bun:sqlite";

const ACTIVE_STATES = new Set<RunState>([
  "reserved",
  "launching",
  "active",
  "uncertain",
]);
const MAX_RUN_TITLE_LENGTH = 300;
const RUN_COLUMNS =
  "run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, title, started_at, updated_at";
const RUN_COLUMNS_LEGACY =
  "run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, NULL AS title, started_at, updated_at";
const OPEN_RUN_STATES_SQL =
  "state IN ('reserved','launching','active','uncertain') ORDER BY updated_at DESC, attempt DESC";

function runColumnsFor(database: Database): string {
  const cols = database
    .query<{ name: string }, []>("PRAGMA table_info(runs)")
    .all();
  return cols.some((col) => col.name === "title")
    ? RUN_COLUMNS
    : RUN_COLUMNS_LEGACY;
}

function normalizeRunTitle(title: string | null | undefined): string | null {
  if (typeof title !== "string") {
    return null;
  }
  const cleaned = title.replaceAll(/\s+/gu, " ").trim();
  return cleaned === "" ? null : cleaned.slice(0, MAX_RUN_TITLE_LENGTH);
}

interface ReserveInput {
  readonly workId: WorkId;
  readonly kind: RunKind;
  readonly repo: Repo;
  readonly sha: Sha | null;
  readonly runId: string;
  readonly title?: string | null | undefined;
  readonly now: Timestamp;
}

type RestorableRunState = Exclude<RunState, "abandoned">;

interface RestoreRunInput {
  readonly runId: string;
  readonly state: RestorableRunState;
  readonly now: Timestamp;
}

type RestoreRunResult =
  | { readonly ok: true; readonly run: RunRow }
  | { readonly ok: false; readonly reason: string };

interface UpdateRunInput {
  readonly runId: string;
  readonly state: RunState;
  readonly terminalId?: string | null;
  readonly verdict?: string | null;
  readonly now: Timestamp;
}

function queryRun(
  database: Database,
  where: string,
  param: string,
): RunRow | null {
  return (
    database
      .query<RunRow, [string]>(
        `SELECT ${runColumnsFor(database)} FROM runs WHERE ${where} LIMIT 1`,
      )
      .get(param) ?? null
  );
}

function latestRunForWork(database: Database, workId: WorkId): RunRow | null {
  return queryRun(database, "work_key = ? ORDER BY attempt DESC", workId);
}

function listRunsForWork(database: Database, workId: WorkId): RunRow[] {
  return database
    .query<RunRow, [string]>(
      `SELECT ${runColumnsFor(database)} FROM runs WHERE work_key = ? ORDER BY attempt DESC`,
    )
    .all(workId);
}

function findRunById(database: Database, runId: string): RunRow | null {
  return queryRun(database, "run_id = ?", runId);
}

function findRunByTerminal(
  database: Database,
  terminalId: string,
): RunRow | null {
  return queryRun(
    database,
    "terminal_id = ? ORDER BY updated_at DESC, attempt DESC",
    terminalId,
  );
}

function listOpenRuns(database: Database): RunRow[] {
  return database
    .query<RunRow, []>(
      `SELECT ${runColumnsFor(database)} FROM runs WHERE ${OPEN_RUN_STATES_SQL}`,
    )
    .all();
}

function reserveRun(
  database: Database,
  input: ReserveInput,
):
  | { readonly ok: true; readonly attempt: number }
  | { readonly ok: false; readonly reason: string } {
  const latest = latestRunForWork(database, input.workId);
  if (latest !== null && ACTIVE_STATES.has(latest.state)) {
    return {
      ok: false,
      reason: `active run ${latest.run_id} (${latest.state}) already exists for ${input.workId}`,
    };
  }
  const attempt = (latest?.attempt ?? 0) + 1;
  const sql =
    "INSERT INTO runs (work_key, attempt, kind, repo, sha, run_id, terminal_id, state, verdict, title, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 'reserved', NULL, ?, ?, ?)";
  database
    .query(sql)
    .run(
      input.workId,
      attempt,
      input.kind,
      input.repo,
      input.sha,
      input.runId,
      normalizeRunTitle(input.title),
      input.now,
      input.now,
    );
  return { attempt, ok: true };
}

function restoreAbandonedRun(
  database: Database,
  input: RestoreRunInput,
): RestoreRunResult {
  const run = findRunById(database, input.runId);
  if (run === null) {
    return { ok: false, reason: `run ${input.runId} not found` };
  }
  if (run.state !== "abandoned") {
    return {
      ok: false,
      reason: `run ${input.runId} is ${run.state}, not abandoned`,
    };
  }
  const latest = latestRunForWork(database, run.work_id);
  if (latest !== null && latest.run_id !== run.run_id) {
    return {
      ok: false,
      reason: `newer run ${latest.run_id} (${latest.state}) already exists for ${run.work_id}`,
    };
  }
  const updated = database
    .query(
      "UPDATE runs SET state = ?, updated_at = ? WHERE run_id = ? AND state = 'abandoned'",
    )
    .run(input.state, input.now, input.runId);
  return updated.changes === 1
    ? { ok: true, run: { ...run, state: input.state, updated_at: input.now } }
    : { ok: false, reason: `run ${input.runId} is no longer abandoned` };
}

function updateRun(database: Database, input: UpdateRunInput): void {
  if (input.terminalId !== undefined) {
    database
      .query(
        "UPDATE runs SET state = ?, terminal_id = ?, updated_at = ? WHERE run_id = ?",
      )
      .run(input.state, input.terminalId, input.now, input.runId);
    return;
  }
  if (input.verdict !== undefined) {
    database
      .query(
        "UPDATE runs SET state = ?, verdict = ?, updated_at = ? WHERE run_id = ?",
      )
      .run(input.state, input.verdict, input.now, input.runId);
    return;
  }
  database
    .query("UPDATE runs SET state = ?, updated_at = ? WHERE run_id = ?")
    .run(input.state, input.now, input.runId);
}

export type { AutoMergedPullRequestRow } from "./auto-merge-store.ts";
export type { DeliveryRow, DeliveryState } from "./delivery-store.ts";
export type {
  ReserveInput,
  RestorableRunState,
  RestoreRunInput,
  RestoreRunResult,
  UpdateRunInput,
};
export {
  findRunById,
  findRunByTerminal,
  latestRunForWork,
  listOpenRuns,
  listRunsForWork,
  reserveRun,
  restoreAbandonedRun,
  updateRun,
};
export {
  listDeliveries,
  readDelivery,
  recoverInterruptedDeliveries,
  writeDelivery,
} from "./delivery-store.ts";
export { listAutoMerges } from "./auto-merge-store.ts";

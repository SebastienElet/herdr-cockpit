import type { Repo, Sha, Timestamp, WorkId } from "../contracts.ts";
import type { RunKind, RunRow, RunState } from "./types.ts";
import type { Database } from "bun:sqlite";

const ACTIVE_STATES = new Set<RunState>([
  "reserved",
  "launching",
  "active",
  "uncertain",
]);

interface ReserveInput {
  readonly workId: WorkId;
  readonly kind: RunKind;
  readonly repo: Repo;
  readonly sha: Sha | null;
  readonly runId: string;
  readonly now: Timestamp;
}

interface UpdateRunInput {
  readonly runId: string;
  readonly state: RunState;
  readonly terminalId?: string | null;
  readonly verdict?: string | null;
  readonly now: Timestamp;
}

type DeliveryState = "sending" | "sent" | "applied" | "uncertain" | "stale";

interface DeliveryRow {
  readonly fingerprint: string;
  readonly item_id: string;
  readonly state: DeliveryState;
  readonly sent_at: string | null;
  readonly updated_at: string;
}

const DELIVERY_RANK: Readonly<Record<DeliveryState, number>> = {
  applied: 4,
  sending: 1,
  sent: 2,
  stale: 0,
  uncertain: 3,
};

function latestRunForWork(database: Database, workId: WorkId): RunRow | null {
  const row = database
    .query<RunRow, [string]>(
      "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs WHERE work_key = ? ORDER BY attempt DESC LIMIT 1",
    )
    .get(workId);
  return row ?? null;
}

function listRunsForWork(database: Database, workId: WorkId): RunRow[] {
  return database
    .query<RunRow, [string]>(
      "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs WHERE work_key = ? ORDER BY attempt DESC",
    )
    .all(workId);
}

function findRunByTerminal(
  database: Database,
  terminalId: string,
): RunRow | null {
  const row = database
    .query<RunRow, [string]>(
      "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs WHERE terminal_id = ? ORDER BY updated_at DESC, attempt DESC LIMIT 1",
    )
    .get(terminalId);
  return row ?? null;
}

function listOpenRuns(database: Database): RunRow[] {
  return database
    .query<RunRow, []>(
      "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs WHERE state IN ('reserved','launching','active','uncertain') ORDER BY updated_at DESC, attempt DESC",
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
  database
    .query(
      "INSERT INTO runs (work_key, attempt, kind, repo, sha, run_id, terminal_id, state, verdict, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 'reserved', NULL, ?, ?)",
    )
    .run(
      input.workId,
      attempt,
      input.kind,
      input.repo,
      input.sha,
      input.runId,
      input.now,
      input.now,
    );
  return { attempt, ok: true };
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

function listDeliveries(database: Database): ReadonlyMap<string, DeliveryRow> {
  const rows = database
    .query<DeliveryRow, []>(
      "SELECT fingerprint, item_id, state, sent_at, updated_at FROM deliveries",
    )
    .all();
  return new Map(rows.map((row) => [row.fingerprint, row]));
}

function readDelivery(
  database: Database,
  fingerprint: string,
): DeliveryRow | null {
  const row = database
    .query<DeliveryRow, [string]>(
      "SELECT fingerprint, item_id, state, sent_at, updated_at FROM deliveries WHERE fingerprint = ?",
    )
    .get(fingerprint);
  return row ?? null;
}

function canTransitionDelivery(
  existing: DeliveryRow | null,
  nextState: DeliveryState,
  now: Timestamp,
): boolean {
  if (existing === null) {
    return true;
  }
  if (existing.state === "applied") {
    return false;
  }
  if (now < existing.updated_at) {
    return false;
  }
  if (now === existing.updated_at) {
    return DELIVERY_RANK[nextState] >= DELIVERY_RANK[existing.state];
  }
  return true;
}

function writeDelivery(
  database: Database,
  entry: Readonly<{
    fingerprint: string;
    itemId: string;
    state: DeliveryState;
    sentAt: Timestamp | null;
    now: Timestamp;
  }>,
): boolean {
  const existing = readDelivery(database, entry.fingerprint);
  if (!canTransitionDelivery(existing, entry.state, entry.now)) {
    return false;
  }
  database
    .query(
      "INSERT INTO deliveries (fingerprint, item_id, state, sent_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (fingerprint) DO UPDATE SET state = excluded.state, sent_at = COALESCE(excluded.sent_at, deliveries.sent_at), updated_at = excluded.updated_at",
    )
    .run(entry.fingerprint, entry.itemId, entry.state, entry.sentAt, entry.now);
  return true;
}

function recoverInterruptedDeliveries(
  database: Database,
  now: Timestamp,
): number {
  const result = database
    .query(
      "UPDATE deliveries SET state = 'uncertain', updated_at = ? WHERE state IN ('sending', 'sent')",
    )
    .run(now);
  return result.changes;
}

export type { AutoMergedPullRequestRow } from "./auto-merge-store.ts";
export type { DeliveryRow, DeliveryState, ReserveInput, UpdateRunInput };
export { listAutoMerges } from "./auto-merge-store.ts";
export {
  findRunByTerminal,
  latestRunForWork,
  listDeliveries,
  listOpenRuns,
  listRunsForWork,
  readDelivery,
  recoverInterruptedDeliveries,
  reserveRun,
  updateRun,
  writeDelivery,
};

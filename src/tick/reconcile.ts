import {
  type PruneFailureRow,
  listPruneFailures,
  partitionLivePruneFailures,
  purgeStalePruneFailures,
} from "../wt/prune-store.ts";
import type { Timestamp, WorkId } from "../contracts.ts";
import { buildCloseEvidence, reconcileRun } from "./lifecycle.ts";
import {
  isPruneFailureDismissed,
  pruneFailureFingerprint,
  readDismissedPruneFingerprints,
} from "../wt/prune-dismiss.ts";
import type { ArbitrationNote } from "./interventions.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { Snapshot } from "./collect.ts";
import { openRegistry } from "../registry.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;
const ACTIVE_RUNS_SQL =
  "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, title, started_at, updated_at FROM runs WHERE state = 'active' AND terminal_id IS NOT NULL ORDER BY updated_at DESC, attempt DESC";
const RECENT_RUNS_SQL =
  "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, title, started_at, updated_at FROM runs ORDER BY updated_at DESC, attempt DESC LIMIT 100";

interface ReconcileOutcome {
  readonly runs: Snapshot["runs"];
  readonly arbitrations: readonly ArbitrationNote[];
  readonly pruneFailures: readonly PruneFailureRow[];
}

function evidenceFor(
  run: Snapshot["runs"][number],
  snapshot: Snapshot,
  stateDirectory: string,
): Parameters<typeof reconcileRun>[0] | null {
  return buildCloseEvidence(run, snapshot, stateDirectory);
}

interface ReconcileTarget {
  readonly stateDirectory: string;
  readonly registry: string;
  readonly lock: string;
  readonly openWorktrees?: ReadonlySet<string> | undefined;
}

function stampFinishedWorktrees(
  database: Database,
  entries: readonly (readonly [WorkId, Timestamp])[],
): void {
  const stmt = database.query(
    "UPDATE worktrees SET finished_at = ? WHERE work_key = ? AND finished_at IS NULL",
  );
  for (const [workKey, finishedAt] of entries) {
    stmt.run(finishedAt, workKey);
  }
}

async function reconcileActiveRuns(
  input: Readonly<{
    active: readonly Snapshot["runs"][number][];
    snapshot: Snapshot;
    stateDirectory: string;
    database: Database;
    io: Io;
  }>,
): Promise<ArbitrationNote[]> {
  const { active, database, io, snapshot, stateDirectory } = input;
  const arbitrations: ArbitrationNote[] = [];
  for (const run of active) {
    const evidence = evidenceFor(run, snapshot, stateDirectory);
    if (evidence !== null) {
      const decision = await reconcileRun(evidence, database, io);
      if (decision.action === "arbitrate") {
        arbitrations.push({
          reason: decision.reason,
          run,
          ...(decision.summary === undefined
            ? {}
            : { summary: decision.summary }),
          ...(decision.terminal === undefined
            ? {}
            : { terminal: decision.terminal }),
        });
      }
    }
  }
  return arbitrations;
}

function readPruneFailures(path: string): PruneFailureRow[] {
  const database = openRegistry(path);
  try {
    return listPruneFailures(database);
  } finally {
    database.close();
  }
}

async function reconcilePruneFailures(
  snapshot: Snapshot,
  paths: Readonly<{ registry: string; lock: string }>,
  options: Readonly<{ readOnly: boolean; io: Io }>,
): Promise<readonly PruneFailureRow[]> {
  const stored = readPruneFailures(paths.registry);
  if (stored.length === 0) {
    return [];
  }
  const { active, stale } = await partitionLivePruneFailures(
    stored,
    snapshot.config.repos,
    options.io,
  );
  if (!options.readOnly && stale.length > 0) {
    await purgeStalePruneFailures(paths, stale);
  }
  return active.filter((row) => !isPruneFailureDismissed(row));
}

async function reconcileLocked(
  input: Readonly<{
    reconcileRuns: boolean;
    pendingFinished: readonly (readonly [WorkId, Timestamp])[];
    snapshot: Snapshot;
    target: ReconcileTarget;
    io: Io;
  }>,
): Promise<{
  readonly arbitrations: readonly ArbitrationNote[];
  readonly runs: Snapshot["runs"];
}> {
  const { io, pendingFinished, reconcileRuns, snapshot, target } = input;
  const database = openRegistry(target.registry);
  try {
    const arbitrations = reconcileRuns
      ? await reconcileActiveRuns({
          active: database
            .query<Snapshot["runs"][number], []>(ACTIVE_RUNS_SQL)
            .all(),
          database,
          io,
          snapshot,
          stateDirectory: target.stateDirectory,
        })
      : [];
    if (pendingFinished.length > 0) {
      stampFinishedWorktrees(database, pendingFinished);
    }
    const runs = reconcileRuns
      ? database.query<Snapshot["runs"][number], []>(RECENT_RUNS_SQL).all()
      : snapshot.runs;
    return { arbitrations, runs };
  } finally {
    database.close();
  }
}

async function reconcileOpenRuns(
  snapshot: Snapshot,
  target: ReconcileTarget,
  options: Readonly<{ io: Io; readOnly?: boolean }>,
): Promise<ReconcileOutcome> {
  const readOnly = options.readOnly ?? false;
  const pruneFailures = await reconcilePruneFailures(snapshot, target, {
    io: options.io,
    readOnly,
  });
  if (readOnly) {
    return { arbitrations: [], pruneFailures, runs: snapshot.runs };
  }
  const active = snapshot.agents.status.ok
    ? snapshot.runs.filter(
        (run) => run.state === "active" && run.terminal_id !== null,
      )
    : [];
  const pendingFinished = [...(snapshot.finishedWorktrees ?? [])].filter(
    ([workKey]) =>
      target.openWorktrees === undefined || target.openWorktrees.has(workKey),
  );
  if (active.length === 0 && pendingFinished.length === 0) {
    return { arbitrations: [], pruneFailures, runs: snapshot.runs };
  }
  const locked = await withLock(target.lock, LOCK_TIMEOUT_SECONDS, () =>
    reconcileLocked({
      io: options.io,
      pendingFinished,
      reconcileRuns: active.length > 0,
      snapshot,
      target,
    }),
  );
  return { ...locked, pruneFailures };
}

function filterUndismissedPruneFailures(
  failures: readonly PruneFailureRow[],
  registryPath: string,
): readonly PruneFailureRow[] {
  if (failures.length === 0) {
    return failures;
  }
  const dismissed = readDismissedPruneFingerprints(registryPath);
  if (dismissed.size === 0) {
    return failures;
  }
  return failures.filter(
    (failure) =>
      !dismissed.has(
        pruneFailureFingerprint(failure.canonical_path, failure.reason),
      ),
  );
}

export type { ReconcileOutcome };
export { readRegistry } from "./runs.ts";
export { readFeedbackRecordsFromRegistry } from "./feedback-store.ts";
export {
  readHarnessFingerprint,
  recordResumedInterventions,
} from "./intervention-audit.ts";
export { filterUndismissedPruneFailures, reconcileOpenRuns };

import {
  type PruneFailureRow,
  listPruneFailures,
  partitionLivePruneFailures,
  purgeStalePruneFailures,
} from "../wt/prune-store.ts";
import type { ArbitrationNote } from "./interventions.ts";
import type { Io } from "../tool.ts";
import type { Snapshot } from "./collect.ts";
import { openRegistry } from "../registry.ts";
import { reconcileRun } from "./lifecycle.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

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
  if (run.kind === "arbitrate") {
    return null;
  }
  if (run.kind === "review") {
    const repoSnap = snapshot.repos.find((entry) => entry.repo === run.repo);
    const pr = repoSnap?.reviews.items.find(
      (item) => item.work_id === run.work_id,
    );
    return {
      forgeReview: pr?.my_review ?? null,
      kind: "review",
      pr,
      run,
      stateDirectory,
    };
  }
  return {
    kind: run.kind,
    pr: snapshot.ticketPullRequests.get(run.work_id),
    run,
    stateDirectory,
  };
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
  return active;
}

async function reconcileLockedRuns(
  snapshot: Snapshot,
  paths: Readonly<{ stateDirectory: string; registry: string }>,
  io: Io,
): Promise<{
  readonly arbitrations: readonly ArbitrationNote[];
  readonly runs: Snapshot["runs"];
}> {
  const database = openRegistry(paths.registry);
  const arbitrations: ArbitrationNote[] = [];
  try {
    const currentActive = database
      .query<Snapshot["runs"][number], []>(
        "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs WHERE state = 'active' AND terminal_id IS NOT NULL ORDER BY updated_at DESC, attempt DESC",
      )
      .all();
    for (const run of currentActive) {
      const evidence = evidenceFor(run, snapshot, paths.stateDirectory);
      if (evidence !== null) {
        const decision = await reconcileRun(evidence, database, io);
        if (decision.action === "arbitrate") {
          arbitrations.push({
            reason: decision.reason,
            run,
            ...(decision.terminal === undefined
              ? {}
              : { terminal: decision.terminal }),
          });
        }
      }
    }
    const runs = database
      .query<Snapshot["runs"][number], []>(
        "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs ORDER BY updated_at DESC, attempt DESC LIMIT 100",
      )
      .all();
    return { arbitrations, runs };
  } finally {
    database.close();
  }
}

async function reconcileOpenRuns(
  snapshot: Snapshot,
  paths: Readonly<{ stateDirectory: string; registry: string; lock: string }>,
  options: Readonly<{ io: Io; readOnly?: boolean }>,
): Promise<ReconcileOutcome> {
  const readOnly = options.readOnly ?? false;
  const pruneFailures = await reconcilePruneFailures(snapshot, paths, {
    io: options.io,
    readOnly,
  });
  if (readOnly || !snapshot.agents.status.ok) {
    return { arbitrations: [], pruneFailures, runs: snapshot.runs };
  }
  const active = snapshot.runs.filter(
    (run) => run.state === "active" && run.terminal_id !== null,
  );
  if (active.length === 0) {
    return { arbitrations: [], pruneFailures, runs: snapshot.runs };
  }
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, async () => {
    const { arbitrations, runs } = await reconcileLockedRuns(
      snapshot,
      paths,
      options.io,
    );
    return { arbitrations, pruneFailures, runs };
  });
}

export type { ReconcileOutcome };
export { readRegistry } from "./runs.ts";
export { reconcileOpenRuns };

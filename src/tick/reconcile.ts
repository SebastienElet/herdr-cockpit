import type { Io } from "../tool.ts";
import type { Snapshot } from "./collect.ts";
import { openRegistry } from "../registry.ts";
import { readRegistry } from "./runs.ts";
import { reconcileRun } from "./lifecycle.ts";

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

async function reconcileOpenRuns(
  snapshot: Snapshot,
  paths: Readonly<{ stateDirectory: string; registry: string }>,
  io: Io,
): Promise<Snapshot["runs"]> {
  const active = snapshot.runs.filter(
    (run) => run.state === "active" && run.terminal_id !== null,
  );
  if (active.length === 0) {
    return snapshot.runs;
  }
  const database = openRegistry(paths.registry);
  try {
    for (const run of active) {
      const evidence = evidenceFor(run, snapshot, paths.stateDirectory);
      if (evidence !== null) {
        await reconcileRun(evidence, database, io);
      }
    }
  } finally {
    database.close();
  }
  return readRegistry(paths.registry).runs;
}

export { readRegistry } from "./runs.ts";
export { reconcileOpenRuns };

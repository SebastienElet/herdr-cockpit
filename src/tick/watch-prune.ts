import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { loadConfig } from "../config.ts";
import { resolvePaths } from "../paths.ts";
import { runPruneForTargets } from "../wt/prune-runner.ts";

interface PruneScheduler {
  readonly trigger: () => void;
  readonly drain: () => Promise<void>;
}

async function runAutoPrune(sources: Sources, io: Io): Promise<void> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick watch prune: ${loaded.error}\n`);
    return;
  }
  const targets = [...loaded.config.repos];
  if (targets.length === 0) {
    return;
  }
  try {
    const { errors } = await runPruneForTargets(targets, {
      dryRun: false,
      getPullRequest: (target, targetIo) =>
        sources.getPullRequest(
          { ...target, config: { ...target.config, overridden: [] } },
          targetIo,
        ),
      io,
      lockPath: paths.lock,
      registryPath: paths.registry,
      stateDirectory: paths.stateDirectory,
    });
    for (const error of errors) {
      io.err(`cockpit-tick watch prune (${error.source}): ${error.message}\n`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`cockpit-tick watch prune: ${message}\n`);
  }
}

function createPruneScheduler(
  pruneIntervalMs: number,
  sources: Sources,
  io: Io,
): PruneScheduler {
  let inFlight: Promise<void> | null = null;
  let lastCompletedAtMs: number | null = null;
  async function executePrune(): Promise<void> {
    try {
      await runAutoPrune(sources, io);
    } finally {
      lastCompletedAtMs = io.now().getTime();
      inFlight = null;
    }
  }
  return {
    drain: async (): Promise<void> => {
      if (inFlight !== null) {
        await inFlight;
      }
    },
    trigger: (): void => {
      if (inFlight !== null) {
        return;
      }
      const nowMs = io.now().getTime();
      if (lastCompletedAtMs !== null && nowMs < lastCompletedAtMs) {
        lastCompletedAtMs = nowMs;
      }
      if (
        lastCompletedAtMs !== null &&
        nowMs - lastCompletedAtMs < pruneIntervalMs
      ) {
        return;
      }
      inFlight = executePrune();
    },
  };
}

export type { PruneScheduler };
export { createPruneScheduler, runAutoPrune };

import { type PruneScheduler, createPruneScheduler } from "./watch-prune.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { autoDispatch } from "./auto-dispatch.ts";
import { autoFeedback } from "./auto-feedback.ts";
import { autoMerge } from "./auto-merge.ts";
import { autoSyncInstalledLayout } from "../install/auto-sync.ts";
import { corePidAlive } from "./core-socket.ts";
import { runOnce } from "./once.ts";

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_PRUNE_INTERVAL_MS = 600_000;
const MIN_INTERVAL_MS = 1000;

interface WatchOptions {
  readonly intervalMs: number;
  readonly pruneIntervalMs?: number | undefined;
  readonly maxCycles?: number | undefined;
  readonly stopped?: (() => boolean) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly checkCore?: ((env: Io["env"]) => boolean) | undefined;
  readonly execPath?: string | undefined;
  readonly syncLayout?: ((io: Io) => void) | undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runWatchCycle(
  input: Readonly<{
    isCoreUp: (env: Io["env"]) => boolean;
    prune: PruneScheduler;
    sources: Sources;
    syncLayout: (io: Io) => void;
    io: Io;
  }>,
): Promise<void> {
  const { io, isCoreUp, prune, sources, syncLayout } = input;
  try {
    syncLayout(io);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.err(`cockpit-tick watch layout: ${message}\n`);
  }
  if (!isCoreUp(io.env)) {
    return;
  }
  await runOnce({ json: false, readOnly: false }, sources, io);
  await autoDispatch(sources, io);
  const merged = await autoMerge(sources, io);
  await autoFeedback(io);
  if (merged > 0) {
    await runOnce({ json: false, readOnly: false }, sources, io);
  }
  if (isCoreUp(io.env)) {
    prune.trigger();
  }
}

async function runWatch(
  options: WatchOptions,
  sources: Sources,
  io: Io,
): Promise<number> {
  const intervalMs = Math.max(options.intervalMs, MIN_INTERVAL_MS);
  const pruneIntervalMs = Math.max(
    options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS,
    MIN_INTERVAL_MS,
  );
  const sleep = options.sleep ?? defaultSleep;
  const isCoreUp = options.checkCore ?? corePidAlive;
  const stopped = options.stopped ?? ((): boolean => false);
  const syncLayout =
    options.syncLayout ??
    ((watchIo: Io): void => {
      autoSyncInstalledLayout(
        watchIo,
        options.execPath === undefined
          ? undefined
          : { execPath: options.execPath },
      );
    });
  const prune = createPruneScheduler(pruneIntervalMs, sources, io);
  let cycles = 0;
  try {
    while (!stopped()) {
      await runWatchCycle({ io, isCoreUp, prune, sources, syncLayout });
      cycles += 1;
      if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
        break;
      }
      await sleep(intervalMs);
    }
  } finally {
    await prune.drain();
  }
  return EXIT.ok;
}

function parsePositiveSeconds(raw: string | undefined): number | null {
  const value = Number(raw ?? "");
  return Number.isFinite(value) && value >= 1
    ? Math.round(value * MIN_INTERVAL_MS)
    : null;
}

function parseWatchFlags(flags: readonly string[]): WatchOptions | null {
  let intervalMs = DEFAULT_INTERVAL_MS;
  let pruneIntervalMs: number | null = null;
  let index = 0;
  while (index < flags.length) {
    const token = flags[index] ?? "";
    if (token === "--interval-seconds") {
      const parsed = parsePositiveSeconds(flags[index + 1]);
      if (parsed === null) {
        return null;
      }
      intervalMs = parsed;
      index += 1;
    } else if (token === "--prune-interval-seconds") {
      const parsed = parsePositiveSeconds(flags[index + 1]);
      if (parsed === null) {
        return null;
      }
      pruneIntervalMs = parsed;
      index += 1;
    } else {
      return null;
    }
    index += 1;
  }
  return pruneIntervalMs === null
    ? { intervalMs }
    : { intervalMs, pruneIntervalMs };
}

export type { WatchOptions };
export { autoDispatch } from "./auto-dispatch.ts";
export { runAutoPrune } from "./watch-prune.ts";
export {
  DEFAULT_INTERVAL_MS,
  DEFAULT_PRUNE_INTERVAL_MS,
  parseWatchFlags,
  runWatch,
};

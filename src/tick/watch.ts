import type { QueueEntry, Sources, State } from "./types.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { corePidAlive } from "./core-socket.ts";
import { loadConfig } from "../config.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";
import { runLaunch } from "./launch.ts";
import { runOnce } from "./once.ts";

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 1000;

interface WatchOptions {
  readonly intervalMs: number;
  readonly maxCycles?: number | undefined;
  readonly stopped?: (() => boolean) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly checkCore?: ((env: Io["env"]) => boolean) | undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function autoEligible(entry: QueueEntry, state: State): boolean {
  if (!entry.launchable || state.paused) {
    return false;
  }
  const repo = state.capacity.repos[entry.repo];
  if (repo === undefined) {
    return false;
  }
  if (entry.kind === "review") {
    return repo.auto_review && !repo.public;
  }
  return entry.kind === "ticket" ? repo.auto_tickets : false;
}

function launchCommandFor(
  entry: QueueEntry,
  state: State,
): Parameters<typeof runLaunch>[0] | null {
  if (entry.kind === "review") {
    const rev = state.reviews.find((item) => item.work_id === entry.work_id);
    if (rev === undefined) {
      return null;
    }
    return { ifSha: rev.head_sha, kind: "review", workId: entry.work_id };
  }
  if (entry.kind === "ticket") {
    const ticket = state.tickets.find((item) => item.work_id === entry.work_id);
    if (ticket === undefined) {
      return null;
    }
    return {
      ifUpdatedAt: ticket.updated_at,
      kind: "ticket",
      workId: entry.work_id,
    };
  }
  return null;
}

async function autoDispatch(sources: Sources, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  const state = readPreviousState(paths.state);
  if (!loaded.ok || state === null || state.paused) {
    return 0;
  }
  const budget = loaded.config.max_launches_per_tick;
  let launched = 0;
  for (const entry of state.queue) {
    if (launched >= budget) {
      break;
    }
    if (autoEligible(entry, state)) {
      const repoConfig = loaded.config.repos.get(entry.repo);
      const allowedReview =
        entry.kind !== "review" ||
        (repoConfig !== undefined && !repoConfig.public && repoConfig.trusted);
      const command = allowedReview ? launchCommandFor(entry, state) : null;
      if (command !== null) {
        const code = await runLaunch(command, sources, io);
        if (code === EXIT.ok || code === EXIT.uncertain) {
          launched += 1;
        }
      }
    }
  }
  return launched;
}

async function runWatch(
  options: WatchOptions,
  sources: Sources,
  io: Io,
): Promise<number> {
  const intervalMs = Math.max(options.intervalMs, MIN_INTERVAL_MS);
  const sleep = options.sleep ?? defaultSleep;
  const isCoreUp = options.checkCore ?? corePidAlive;
  const stopped = options.stopped ?? ((): boolean => false);
  let cycles = 0;
  while (!stopped()) {
    if (isCoreUp(io.env)) {
      await runOnce({ json: false, readOnly: false }, sources, io);
      await autoDispatch(sources, io);
    }
    cycles += 1;
    if (options.maxCycles !== undefined && cycles >= options.maxCycles) {
      return EXIT.ok;
    }
    await sleep(intervalMs);
  }
  return EXIT.ok;
}

function parseWatchFlags(flags: readonly string[]): WatchOptions | null {
  let intervalMs = DEFAULT_INTERVAL_MS;
  let index = 0;
  while (index < flags.length) {
    const token = flags[index] ?? "";
    if (token === "--interval-seconds") {
      const next = Number(flags[index + 1] ?? "");
      if (!Number.isFinite(next) || next < 1) {
        return null;
      }
      intervalMs = Math.round(next * MIN_INTERVAL_MS);
      index += 1;
    } else {
      return null;
    }
    index += 1;
  }
  return { intervalMs };
}

export type { WatchOptions };
export { DEFAULT_INTERVAL_MS, autoDispatch, parseWatchFlags, runWatch };

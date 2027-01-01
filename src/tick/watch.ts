import type { QueueEntry, Sources, State } from "./types.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Sha } from "../contracts.ts";
import { corePidAlive } from "./core-socket.ts";
import { loadConfig } from "../config.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";
import { runLaunch } from "./launch.ts";
import { runOnce } from "./once.ts";
import { runPruneForTargets } from "../wt/prune-runner.ts";

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_PRUNE_INTERVAL_MS = 600_000;
const MIN_INTERVAL_MS = 1000;
const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

interface WatchOptions {
  readonly intervalMs: number;
  readonly pruneIntervalMs?: number | undefined;
  readonly maxCycles?: number | undefined;
  readonly stopped?: (() => boolean) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly checkCore?: ((env: Io["env"]) => boolean) | undefined;
}

interface PruneScheduler {
  readonly trigger: () => void;
  readonly drain: () => Promise<void>;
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
  if (entry.kind === "fix") {
    return repo.auto_rebase === true;
  }
  return entry.kind === "ticket" ? repo.auto_tickets : false;
}

function fixHeadShaFor(entry: QueueEntry, state: State): Sha | null {
  const mine = state.my_pull_requests?.find(
    (item) => item.work_id === entry.work_id,
  );
  if (mine !== undefined) {
    return mine.head_sha;
  }
  const prNumber = Number(PR_NUMBER_RE.exec(entry.work_id)?.groups?.num ?? "0");
  if (!Number.isInteger(prNumber) || prNumber < 1) {
    return null;
  }
  return (
    state.tickets.find(
      (ticket) => ticket.repo === entry.repo && ticket.pr?.number === prNumber,
    )?.pr?.head_sha ?? null
  );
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
  if (entry.kind === "fix") {
    const sha = fixHeadShaFor(entry, state);
    if (sha === null) {
      return null;
    }
    return { ifSha: sha, kind: "fix", workId: entry.work_id };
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
      const allowedFix =
        entry.kind !== "fix" ||
        (repoConfig !== undefined && repoConfig.trusted);
      const command =
        allowedReview && allowedFix ? launchCommandFor(entry, state) : null;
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
  const prune = createPruneScheduler(pruneIntervalMs, sources, io);
  let cycles = 0;
  try {
    while (!stopped()) {
      if (isCoreUp(io.env)) {
        await runOnce({ json: false, readOnly: false }, sources, io);
        await autoDispatch(sources, io);
        if (isCoreUp(io.env)) {
          prune.trigger();
        }
      }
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
export {
  DEFAULT_INTERVAL_MS,
  DEFAULT_PRUNE_INTERVAL_MS,
  autoDispatch,
  parseWatchFlags,
  runAutoPrune,
  runWatch,
};

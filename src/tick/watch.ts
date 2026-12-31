import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { corePidAlive } from "./core-socket.ts";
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
export { DEFAULT_INTERVAL_MS, parseWatchFlags, runWatch };

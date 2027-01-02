import { realpathSync, watch } from "node:fs";
import type { ModSyncReport } from "../install/sync.ts";
import { resolve } from "node:path";
import { syncModDirectory } from "../install/sync.ts";

const DEFAULT_DEBOUNCE_MS = 50;
const DEFAULT_POLL_MS = 400;

interface ModWatcherOptions {
  readonly sourceDir: string;
  readonly destinationDir: string;
  readonly debounceMs?: number;
  readonly pollMs?: number;
  readonly onSync?: (report: ModSyncReport) => void;
  readonly onError?: (error: string) => void;
}

interface WatchHandle {
  readonly close: () => void;
}

function canonicalWatchDir(directory: string): string {
  try {
    return realpathSync(directory);
  } catch {
    return resolve(directory);
  }
}

function runModSyncOnce(watchRoot: string, options: ModWatcherOptions): void {
  const synced = syncModDirectory(watchRoot, options.destinationDir, false);
  if (!synced.ok) {
    options.onError?.(synced.error);
    return;
  }
  const changed =
    synced.report.created.length +
    synced.report.updated.length +
    synced.report.removed.length;
  if (changed > 0) {
    options.onSync?.(synced.report);
  }
}

function startModWatcher(options: ModWatcherOptions): WatchHandle {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const watchRoot = canonicalWatchDir(options.sourceDir);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const flush = (): void => {
    timer = null;
    if (!closed) {
      runModSyncOnce(watchRoot, options);
    }
  };
  const schedule = (): void => {
    if (closed) {
      return;
    }
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, debounceMs);
  };

  const watcher = watch(watchRoot, { recursive: true }, schedule);
  watcher.on("error", (error) => {
    if (!closed) {
      options.onError?.(error instanceof Error ? error.message : String(error));
    }
  });
  const pollTimer = setInterval(flush, pollMs);

  return {
    close: (): void => {
      closed = true;
      clearInterval(pollTimer);
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      watcher.close();
    },
  };
}

export type { ModWatcherOptions, WatchHandle };
export { startModWatcher };

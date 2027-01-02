import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import type { CancelSignal } from "./signals.ts";
import type { Environment } from "../paths.ts";
import { homedir } from "node:os";

const VERSION_TIMEOUT_MS = 3000;
const QUIT_TIMEOUT_MS = 2000;
const TERM_WAIT_MS = 1500;
const KILL_WAIT_MS = 1000;
const PNG_MAGIC_BYTES = 4;
const PNG_BYTE_0 = 0x89;
const PNG_BYTE_1 = 0x50;
const PNG_BYTE_2 = 0x4e;
const PNG_BYTE_3 = 0x47;
const VERSION_RE = /\b(?<version>\d+\.\d+\.\d+(?:[-+][^\s]+)?)\b/u;
const MACOS_HERDR_BIN = "/Applications/Herdr.app/Contents/MacOS/Herdr";

interface SubprocessOutput {
  readonly aborted: boolean;
  readonly code: number;
  readonly stderr: string;
  readonly stdout: string;
  readonly timedOut: boolean;
}

interface ProcessHandle {
  readonly getExitCode: () => number | null;
  readonly kill: (signal: "SIGTERM" | "SIGKILL") => void;
  readonly waitForExit: (timeoutMs: number) => Promise<boolean>;
  readonly waitUntilExited: () => Promise<number>;
}

async function raceExitWithTimeout(
  exited: Readonly<Promise<number>>,
  timeoutMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      (async (): Promise<boolean> => {
        await exited;
        return true;
      })(),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          resolve(false);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function spawnIsolatedProcess(
  herdrAppBin: string,
  env: Readonly<Record<string, string>>,
): ProcessHandle {
  const proc = Bun.spawn([herdrAppBin], {
    env: { ...env },
    stderr: "pipe",
    stdin: "ignore",
    stdout: "ignore",
  });
  return {
    getExitCode: (): number | null => proc.exitCode,
    kill: (signal): void => {
      try {
        proc.kill(signal);
      } catch {
        // Process already exited.
      }
    },
    waitForExit: (timeoutMs): Promise<boolean> =>
      proc.exitCode === null
        ? raceExitWithTimeout(proc.exited, timeoutMs)
        : Promise.resolve(true),
    waitUntilExited: (): Promise<number> => proc.exited,
  };
}

function resolveHerdrAppExecutable(
  explicit: string | undefined,
  env: Environment,
): string | null {
  if (explicit !== undefined && explicit.length > 0) {
    return existsSync(explicit) ? resolvePath(explicit) : null;
  }
  const envBin = env.HERDR_APP_BIN;
  if (envBin !== undefined && envBin.length > 0 && existsSync(envBin)) {
    return resolvePath(envBin);
  }
  if (existsSync(MACOS_HERDR_BIN)) {
    return MACOS_HERDR_BIN;
  }
  const localBin = join(env.HOME ?? homedir(), ".local", "bin", "herdr-app");
  if (existsSync(localBin)) {
    return localBin;
  }
  return Bun.which("herdr-app");
}

function resolveRunnerCommand(): readonly string[] {
  if (Bun.main.startsWith("/$bunfs/")) {
    return [process.execPath];
  }
  return [process.execPath, resolvePath(Bun.main)];
}

interface BoundedSubprocessOptions {
  readonly signal?: CancelSignal | undefined;
  readonly timeoutMs: number;
}

async function runBoundedSubprocess(
  command: readonly string[],
  env: Readonly<Record<string, string>>,
  options: BoundedSubprocessOptions,
): Promise<SubprocessOutput> {
  if (options.signal?.isAborted() === true) {
    return { aborted: true, code: -1, stderr: "", stdout: "", timedOut: false };
  }
  const proc = Bun.spawn([...command], {
    env: { ...env },
    stderr: "pipe",
    stdin: "ignore",
    stdout: "pipe",
  });
  let timedOut = false;
  let aborted = false;
  const forceKill = (): void => {
    try {
      proc.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  };
  const unsubscribe = options.signal?.onAbort(() => {
    aborted = true;
    forceKill();
  });
  const timer = setTimeout(() => {
    timedOut = true;
    forceKill();
  }, options.timeoutMs);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { aborted, code, stderr, stdout, timedOut };
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
  }
}

async function detectHerdrAppVersion(
  herdrAppBin: string,
  env: Environment,
): Promise<string | null> {
  const cleanEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      cleanEnv[key] = value;
    }
  }
  const res = await runBoundedSubprocess([herdrAppBin, "--version"], cleanEnv, {
    timeoutMs: VERSION_TIMEOUT_MS,
  });
  if (res.timedOut || res.code !== 0) {
    return null;
  }
  return VERSION_RE.exec(res.stdout)?.groups?.version ?? null;
}

function isValidPngFile(path: string): boolean {
  if (!existsSync(path)) {
    return false;
  }
  const stat = statSync(path);
  if (!stat.isFile() || stat.size < PNG_MAGIC_BYTES) {
    return false;
  }
  const fd = openSync(path, "r");
  try {
    const header = new Uint8Array(PNG_MAGIC_BYTES);
    const bytesRead = readSync(fd, header, 0, PNG_MAGIC_BYTES, 0);
    return (
      bytesRead === PNG_MAGIC_BYTES &&
      header[0] === PNG_BYTE_0 &&
      header[1] === PNG_BYTE_1 &&
      header[2] === PNG_BYTE_2 &&
      header[3] === PNG_BYTE_3
    );
  } finally {
    closeSync(fd);
  }
}

async function stopIsolatedApp(
  target: Readonly<{
    env: Readonly<Record<string, string>>;
    herdrAppBin: string;
    proc: ProcessHandle;
    socketPath: string;
  }>,
  escalateSignal?: CancelSignal,
): Promise<void> {
  if (target.proc.getExitCode() !== null) {
    return;
  }
  if (escalateSignal?.isAborted() !== true && existsSync(target.socketPath)) {
    await runBoundedSubprocess(
      [target.herdrAppBin, "do", "app.quit"],
      target.env,
      {
        signal: escalateSignal,
        timeoutMs: QUIT_TIMEOUT_MS,
      },
    ).catch(() => null);
    if (await target.proc.waitForExit(QUIT_TIMEOUT_MS)) {
      return;
    }
  }
  if (escalateSignal?.isAborted() !== true) {
    target.proc.kill("SIGTERM");
    if (await target.proc.waitForExit(TERM_WAIT_MS)) {
      return;
    }
  }
  target.proc.kill("SIGKILL");
  await target.proc.waitForExit(KILL_WAIT_MS);
}

export type { ProcessHandle, SubprocessOutput };
export {
  detectHerdrAppVersion,
  isValidPngFile,
  resolveHerdrAppExecutable,
  resolveRunnerCommand,
  runBoundedSubprocess,
  spawnIsolatedProcess,
  stopIsolatedApp,
};

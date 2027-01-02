import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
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
    waitForExit: async (timeoutMs): Promise<boolean> => {
      let exited = false;
      await Promise.race([
        proc.exited.then(() => {
          exited = true;
          return true;
        }),
        Bun.sleep(timeoutMs),
      ]);
      return exited;
    },
    waitUntilExited: (): Promise<number> => proc.exited,
  };
}

function resolveHerdrAppExecutable(
  explicit: string | undefined,
  env: Environment,
): string | null {
  if (explicit !== undefined && explicit.length > 0) {
    return existsSync(explicit) ? resolve(explicit) : null;
  }
  const envBin = env.HERDR_APP_BIN;
  if (envBin !== undefined && envBin.length > 0 && existsSync(envBin)) {
    return resolve(envBin);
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
  return [process.execPath, resolve(Bun.main)];
}

async function runBoundedSubprocess(
  command: readonly string[],
  env: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<SubprocessOutput> {
  const proc = Bun.spawn([...command], {
    env: { ...env },
    stderr: "pipe",
    stdin: "ignore",
    stdout: "pipe",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      proc.kill("SIGKILL");
    } catch {
      // Process already exited.
    }
  }, timeoutMs);
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stderr, stdout, timedOut };
  } finally {
    clearTimeout(timer);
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
  const res = await runBoundedSubprocess(
    [herdrAppBin, "--version"],
    cleanEnv,
    VERSION_TIMEOUT_MS,
  );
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
): Promise<void> {
  if (target.proc.getExitCode() !== null) {
    return;
  }
  if (existsSync(target.socketPath)) {
    await runBoundedSubprocess(
      [target.herdrAppBin, "do", "app.quit"],
      target.env,
      QUIT_TIMEOUT_MS,
    ).catch(() => null);
    if (await target.proc.waitForExit(QUIT_TIMEOUT_MS)) {
      return;
    }
  }
  target.proc.kill("SIGTERM");
  if (await target.proc.waitForExit(TERM_WAIT_MS)) {
    return;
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

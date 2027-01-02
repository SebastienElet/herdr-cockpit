import { dirname, resolve } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import {
  isValidPngFile,
  runBoundedSubprocess,
  spawnIsolatedProcess,
  stopIsolatedApp,
} from "./process-control.ts";
import type { DevProfile } from "./profile.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { LAYOUT_NAME } from "./layout.ts";
import type { ProcessHandle } from "./process-control.ts";
import { buildIsolatedEnv } from "./profile.ts";
import { startModWatcher } from "./watch.ts";
import { z } from "zod";

const READY_TIMEOUT_MS = 7000;
const READY_POLL_MS = 100;
const SETTLE_BEFORE_SHOT_MS = 450;
const STATUS_TIMEOUT_MS = 2000;
const SHOT_TIMEOUT_MS = 5000;

interface RunDevSessionInput {
  readonly herdrAppBin: string;
  readonly io: Io;
  readonly modSourceDir: string;
  readonly profile: DevProfile;
  readonly scenarioName: string;
  readonly screenshotPath: string | undefined;
}

const statusPayloadSchema = z
  .object({
    error: z.string().optional(),
    errors: z.array(z.string()).optional(),
    layout: z.string().optional(),
  })
  .readonly();

interface StatusProbeResult {
  readonly layout: string | null;
  readonly errors: readonly string[];
}

function parseStatusJson(raw: string): StatusProbeResult | null {
  try {
    const parsed = statusPayloadSchema.safeParse(JSON.parse(raw) as unknown);
    if (!parsed.success || parsed.data.error !== undefined) {
      return null;
    }
    return {
      errors: parsed.data.errors ?? [],
      layout: parsed.data.layout ?? null,
    };
  } catch {
    return null;
  }
}

async function waitForWindowReady(
  target: Readonly<{
    env: Readonly<Record<string, string>>;
    herdrAppBin: string;
    proc: ProcessHandle;
    socketPath: string;
  }>,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: string }
> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const exitCode = target.proc.getExitCode();
    if (exitCode !== null) {
      return {
        error: `Herdr App exited early with code ${String(exitCode)}`,
        ok: false,
      };
    }
    if (existsSync(target.socketPath)) {
      const probe = await runBoundedSubprocess(
        [target.herdrAppBin, "status"],
        target.env,
        STATUS_TIMEOUT_MS,
      );
      const status =
        !probe.timedOut && probe.code === 0
          ? parseStatusJson(probe.stdout)
          : null;
      if (status !== null && status.layout === LAYOUT_NAME) {
        return status.errors.length > 0
          ? {
              error: `Herdr App reported mod/layout errors: ${status.errors.join("; ")}`,
              ok: false,
            }
          : { ok: true };
      }
    }
    await Bun.sleep(READY_POLL_MS);
  }
  return {
    error: `timed out after ${String(READY_TIMEOUT_MS)}ms waiting for isolated Herdr App window`,
    ok: false,
  };
}

async function captureScreenshot(
  herdrAppBin: string,
  env: Readonly<Record<string, string>>,
  screenshotPath: string,
): Promise<
  | { readonly ok: true; readonly outputPath: string }
  | { readonly ok: false; readonly error: string }
> {
  const resolvedOut = resolve(screenshotPath);
  mkdirSync(dirname(resolvedOut), { recursive: true });
  await Bun.sleep(SETTLE_BEFORE_SHOT_MS);
  const res = await runBoundedSubprocess(
    [herdrAppBin, "shot", resolvedOut],
    env,
    SHOT_TIMEOUT_MS,
  );
  if (res.timedOut || res.code !== 0) {
    const detail = res.timedOut
      ? "timed out"
      : res.stderr.trim() || res.stdout.trim() || `exit ${String(res.code)}`;
    return { error: `herdr-app shot failed: ${detail}`, ok: false };
  }
  if (!isValidPngFile(resolvedOut)) {
    return {
      error: `herdr-app shot did not produce a valid PNG at ${resolvedOut}`,
      ok: false,
    };
  }
  return { ok: true, outputPath: resolvedOut };
}

function startInteractiveWatcher(input: RunDevSessionInput): () => void {
  const watcher = startModWatcher({
    destinationDir: input.profile.modDestDir,
    onError: (error) => {
      input.io.err(`herdr-cockpit dev: mod sync error: ${error}\n`);
    },
    onSync: (report) => {
      const count =
        report.created.length + report.updated.length + report.removed.length;
      const suffix = count === 1 ? "" : "s";
      input.io.out(
        `herdr-cockpit dev: reloaded cockpit mod (${String(count)} file${suffix})\n`,
      );
    },
    sourceDir: input.modSourceDir,
  });
  return (): void => {
    watcher.close();
  };
}

async function runInteractiveWait(
  proc: ProcessHandle,
  input: RunDevSessionInput,
): Promise<number> {
  const closeWatcher = startInteractiveWatcher(input);
  input.io.out(
    `herdr-cockpit dev: running scenario "${input.scenarioName}" (watching ${input.modSourceDir}; press Ctrl+C or close window to stop)\n`,
  );

  let stopping = false;
  const handleSignal = (): void => {
    if (stopping) {
      return;
    }
    stopping = true;
    proc.kill("SIGTERM");
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);
  try {
    await proc.waitUntilExited();
    return EXIT.ok;
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    closeWatcher();
  }
}

async function runDevSession(input: RunDevSessionInput): Promise<number> {
  const isolatedEnv = buildIsolatedEnv(input.io.env, input.profile);
  const proc = spawnIsolatedProcess(input.herdrAppBin, isolatedEnv);
  const target = {
    env: isolatedEnv,
    herdrAppBin: input.herdrAppBin,
    proc,
    socketPath: input.profile.socketPath,
  };

  try {
    const ready = await waitForWindowReady(target);
    if (!ready.ok) {
      input.io.err(`herdr-cockpit dev: ${ready.error}\n`);
      return EXIT.source;
    }
    if (input.screenshotPath !== undefined) {
      const shot = await captureScreenshot(
        input.herdrAppBin,
        isolatedEnv,
        input.screenshotPath,
      );
      if (!shot.ok) {
        input.io.err(`herdr-cockpit dev: ${shot.error}\n`);
        return EXIT.source;
      }
      input.io.out(`${shot.outputPath}\n`);
      return EXIT.ok;
    }
    return await runInteractiveWait(proc, input);
  } finally {
    await stopIsolatedApp(target);
    input.profile.cleanup();
  }
}

export type { RunDevSessionInput };
export {
  detectHerdrAppVersion,
  resolveHerdrAppExecutable,
  resolveRunnerCommand,
} from "./process-control.ts";
export { runDevSession };

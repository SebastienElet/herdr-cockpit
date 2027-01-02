import type { CancelSignal, SessionSignals } from "./signals.ts";
import {
  SIGNAL_EXIT_CODE,
  installSessionSignalHandlers,
  raceWithAbort,
  sleepOrAbort,
} from "./signals.ts";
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

interface IsolatedAppTarget {
  readonly env: Readonly<Record<string, string>>;
  readonly herdrAppBin: string;
  readonly proc: ProcessHandle;
  readonly socketPath: string;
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

async function probeWindowStatus(
  target: IsolatedAppTarget,
  signal: CancelSignal,
): Promise<StatusProbeResult | null> {
  const probe = await runBoundedSubprocess(
    [target.herdrAppBin, "status"],
    target.env,
    { signal, timeoutMs: STATUS_TIMEOUT_MS },
  );
  return !probe.timedOut && !probe.aborted && probe.code === 0
    ? parseStatusJson(probe.stdout)
    : null;
}

async function waitForWindowReady(
  target: IsolatedAppTarget,
  signal: CancelSignal,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: string }
> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline && !signal.isAborted()) {
    const exitCode = target.proc.getExitCode();
    if (exitCode !== null) {
      return {
        error: `Herdr App exited early with code ${String(exitCode)}`,
        ok: false,
      };
    }
    if (existsSync(target.socketPath)) {
      const status = await probeWindowStatus(target, signal);
      if (status !== null && status.layout === LAYOUT_NAME) {
        return status.errors.length > 0
          ? {
              error: `Herdr App reported mod/layout errors: ${status.errors.join("; ")}`,
              ok: false,
            }
          : { ok: true };
      }
    }
    await sleepOrAbort(READY_POLL_MS, signal);
  }
  return {
    error: signal.isAborted()
      ? "interrupted"
      : `timed out after ${String(READY_TIMEOUT_MS)}ms waiting for isolated Herdr App window`,
    ok: false,
  };
}

async function captureScreenshot(
  target: IsolatedAppTarget,
  screenshotPath: string,
  signal: CancelSignal,
): Promise<
  | { readonly ok: true; readonly outputPath: string }
  | { readonly ok: false; readonly error: string }
> {
  if (signal.isAborted()) {
    return { error: "interrupted", ok: false };
  }
  const resolvedOut = resolve(screenshotPath);
  mkdirSync(dirname(resolvedOut), { recursive: true });
  await sleepOrAbort(SETTLE_BEFORE_SHOT_MS, signal);
  if (signal.isAborted()) {
    return { error: "interrupted", ok: false };
  }
  const res = await runBoundedSubprocess(
    [target.herdrAppBin, "shot", resolvedOut],
    target.env,
    { signal, timeoutMs: SHOT_TIMEOUT_MS },
  );
  if (signal.isAborted() || res.aborted) {
    return { error: "interrupted", ok: false };
  }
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
  signal: CancelSignal,
): Promise<void> {
  if (signal.isAborted()) {
    return;
  }
  const closeWatcher = startInteractiveWatcher(input);
  input.io.out(
    `herdr-cockpit dev: running scenario "${input.scenarioName}" (watching ${input.modSourceDir}; press Ctrl+C or close window to stop)\n`,
  );
  try {
    if (proc.getExitCode() === null) {
      await raceWithAbort(proc.waitUntilExited(), signal);
    }
  } finally {
    closeWatcher();
  }
}

function interruptedCode(io: Io, signals: SessionSignals): number | null {
  const signal = signals.getSignal();
  if (signal === null) {
    return null;
  }
  io.err(`herdr-cockpit dev: interrupted by ${signal}\n`);
  return SIGNAL_EXIT_CODE[signal];
}

async function runScreenshotStep(
  input: RunDevSessionInput,
  target: IsolatedAppTarget,
  signals: SessionSignals,
): Promise<number> {
  const shot = await captureScreenshot(
    target,
    input.screenshotPath ?? "",
    signals.sessionSignal,
  );
  const interrupted = interruptedCode(input.io, signals);
  if (interrupted !== null) {
    return interrupted;
  }
  if (!shot.ok) {
    input.io.err(`herdr-cockpit dev: ${shot.error}\n`);
    return EXIT.source;
  }
  input.io.out(`${shot.outputPath}\n`);
  return EXIT.ok;
}

async function executeSessionBody(
  input: RunDevSessionInput,
  target: IsolatedAppTarget,
  signals: SessionSignals,
): Promise<number> {
  const ready = await waitForWindowReady(target, signals.sessionSignal);
  const interrupted = interruptedCode(input.io, signals);
  if (interrupted !== null) {
    return interrupted;
  }
  if (!ready.ok) {
    input.io.err(`herdr-cockpit dev: ${ready.error}\n`);
    return EXIT.source;
  }
  if (input.screenshotPath !== undefined) {
    return runScreenshotStep(input, target, signals);
  }
  await runInteractiveWait(target.proc, input, signals.sessionSignal);
  return signals.getSignal() === "SIGTERM" ? SIGNAL_EXIT_CODE.SIGTERM : EXIT.ok;
}

async function runDevSession(input: RunDevSessionInput): Promise<number> {
  const isolatedEnv = buildIsolatedEnv(input.io.env, input.profile);
  const signals = installSessionSignalHandlers();
  let target: IsolatedAppTarget | null = null;

  try {
    const earlySignal = signals.getSignal();
    if (earlySignal !== null) {
      return SIGNAL_EXIT_CODE[earlySignal];
    }
    const proc = spawnIsolatedProcess(input.herdrAppBin, isolatedEnv);
    signals.setEscalateAction(() => {
      proc.kill("SIGKILL");
    });
    target = {
      env: isolatedEnv,
      herdrAppBin: input.herdrAppBin,
      proc,
      socketPath: input.profile.socketPath,
    };
    return await executeSessionBody(input, target, signals);
  } finally {
    try {
      if (target !== null) {
        await stopIsolatedApp(target, signals.escalateSignal);
      }
    } finally {
      input.profile.cleanup();
      signals.detach();
    }
  }
}

export type { RunDevSessionInput };
export {
  detectHerdrAppVersion,
  resolveHerdrAppExecutable,
  resolveRunnerCommand,
} from "./process-control.ts";
export { runDevSession };

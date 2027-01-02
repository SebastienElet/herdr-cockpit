import { USAGE, parseDevArgs } from "../../src/dev/args.ts";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { captureIo } from "../support.ts";
import { run } from "../../src/cli.ts";
import { tmpdir } from "node:os";

interface MockHerdrAppOptions {
  readonly hangBeforeSocket?: boolean;
  readonly hangOnShot?: boolean;
  readonly ignoreSigterm?: boolean;
  readonly pidFilePath?: string;
  readonly shotPidFilePath?: string;
}

async function waitForFileExists(
  path: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      return true;
    }
    await Bun.sleep(20);
  }
  return existsSync(path);
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killIfAlive(pid: number): boolean {
  if (pid <= 0 || !isPidAlive(pid)) {
    return false;
  }
  try {
    process.kill(pid, "SIGKILL");
    return true;
  } catch {
    return false;
  }
}

function readObservedAppHome(envDumpPath: string): string {
  const observed = JSON.parse(readFileSync(envDumpPath, "utf8")) as Record<
    string,
    string | undefined
  >;
  return observed.HERDR_APP_HOME ?? "";
}

function spawnDevCli(
  mockApp: string,
  extraArgs: readonly string[] = [],
): ReturnType<typeof Bun.spawn> {
  return Bun.spawn(
    [
      process.execPath,
      resolve(process.cwd(), "src", "main.ts"),
      "dev",
      "--scenario",
      "nominal",
      ...extraArgs,
      "--herdr-app",
      mockApp,
      "--source",
      process.cwd(),
    ],
    {
      stderr: "pipe",
      stdin: "ignore",
      stdout: "pipe",
    },
  );
}

interface SignaledRunResult {
  readonly appHome: string;
  readonly appPid: number;
  readonly exitCode: number;
  readonly outPng: string;
  readonly shotPid: number;
  readonly stdout: string;
}

function readPidOrZero(path: string): number {
  return existsSync(path) ? Number(readFileSync(path, "utf8").trim()) : 0;
}

async function terminateCliAndCollect(
  cli: Readonly<{
    readonly exited: Readonly<Promise<number>>;
    readonly kill: (signal: "SIGTERM") => void;
    readonly stdout: Readonly<ReadableStream<Uint8Array>> | number | undefined;
  }>,
  secondSigtermDelayMs: number | undefined,
): Promise<{ readonly exitCode: number; readonly stdout: string }> {
  cli.kill("SIGTERM");
  if (secondSigtermDelayMs !== undefined) {
    await Bun.sleep(secondSigtermDelayMs);
    cli.kill("SIGTERM");
  }
  const stdoutText =
    cli.stdout !== undefined && typeof cli.stdout !== "number"
      ? new Response(cli.stdout as ReadableStream<Uint8Array>).text()
      : Promise.resolve("");
  const [stdout, exitCode] = await Promise.all([stdoutText, cli.exited]);
  return { exitCode, stdout };
}

async function runSignaledDevCli(
  options: Readonly<{
    extraArgs?: readonly string[];
    mockOptions: MockHerdrAppOptions;
    secondSigtermDelayMs?: number;
    waitPathKey: "pidFilePath" | "shotPidFilePath";
  }>,
): Promise<SignaledRunResult> {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-dev-sigterm-"));
  const paths = {
    envDumpPath: join(dir, "observed-env.json"),
    mockApp: join(dir, "mock-herdr-app"),
    outPng: join(dir, "out.png"),
    pidFilePath: join(dir, "app.pid"),
    shotPidFilePath: join(dir, "shot.pid"),
  };
  let appPid = 0;
  let shotPid = 0;
  try {
    writeMockHerdrApp(paths.mockApp, paths.envDumpPath, {
      ...options.mockOptions,
      pidFilePath: paths.pidFilePath,
      shotPidFilePath: paths.shotPidFilePath,
    });
    const args = (options.extraArgs ?? []).map((arg) =>
      arg === "__OUT_PNG__" ? paths.outPng : arg,
    );
    const cli = spawnDevCli(paths.mockApp, args);
    expect(await waitForFileExists(paths[options.waitPathKey], 5000)).toBe(
      true,
    );
    appPid = readPidOrZero(paths.pidFilePath);
    shotPid = readPidOrZero(paths.shotPidFilePath);
    const appHome = readObservedAppHome(paths.envDumpPath);
    expect(existsSync(appHome)).toBe(true);
    const collected = await terminateCliAndCollect(
      cli,
      options.secondSigtermDelayMs,
    );
    return {
      appHome,
      appPid,
      exitCode: collected.exitCode,
      outPng: paths.outPng,
      shotPid,
      stdout: collected.stdout,
    };
  } finally {
    killIfAlive(appPid);
    killIfAlive(shotPid);
    rmSync(dir, { force: true, recursive: true });
  }
}

function writeMockHerdrApp(
  mockPath: string,
  envDumpPath: string,
  options: MockHerdrAppOptions = {},
): void {
  const mockScript = `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const args = process.argv.slice(2);
const appHome = process.env.HERDR_APP_HOME ?? "";
const hangBeforeSocket = ${JSON.stringify(Boolean(options.hangBeforeSocket))};
const hangOnShot = ${JSON.stringify(Boolean(options.hangOnShot))};
const ignoreSigterm = ${JSON.stringify(Boolean(options.ignoreSigterm))};
const pidFilePath = ${JSON.stringify(options.pidFilePath ?? "")};
const shotPidFilePath = ${JSON.stringify(options.shotPidFilePath ?? "")};

if (args[0] === "--version") {
  process.stdout.write("herdr-app 0.1.21\\n");
  process.exit(0);
}
if (args[0] === "status") {
  process.stdout.write(JSON.stringify({ errors: [], layout: "cockpit-dev" }) + "\\n");
  process.exit(0);
}
if (args[0] === "shot") {
  if (shotPidFilePath) {
    writeFileSync(shotPidFilePath, String(process.pid));
  }
  if (hangOnShot) {
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  writeFileSync(args[1], pngHeader);
  process.stdout.write(args[1] + "\\n");
  process.exit(0);
}
if (args[0] === "do" && args[1] === "app.quit") {
  if (ignoreSigterm) {
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
  process.exit(0);
}
writeFileSync(${JSON.stringify(envDumpPath)}, JSON.stringify({
  DO_NOT_TRACK: process.env.DO_NOT_TRACK,
  HC_SESSION: process.env.HC_SESSION,
  HC_TERMINAL_ID: process.env.HC_TERMINAL_ID,
  HERDR_APP_HOME: appHome,
  HERDR_APP_NO_SOUND: process.env.HERDR_APP_NO_SOUND,
  HERDR_APP_NO_UPDATE: process.env.HERDR_APP_NO_UPDATE,
  HERDR_TELEMETRY: process.env.HERDR_TELEMETRY,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
  XDG_STATE_HOME: process.env.XDG_STATE_HOME,
}));
if (pidFilePath) {
  writeFileSync(pidFilePath, String(process.pid));
}
if (!hangBeforeSocket) {
  const server = createServer();
  server.listen(join(appHome, "herdr-app.sock"));
  process.on("SIGTERM", () => {
    if (ignoreSigterm) return;
    server.close();
    process.exit(0);
  });
} else {
  process.on("SIGTERM", () => {
    if (ignoreSigterm) return;
    process.exit(0);
  });
}
setInterval(() => {}, 1000);
`;
  writeFileSync(mockPath, mockScript, "utf8");
  chmodSync(mockPath, 0o755);
}

describe("herdr-cockpit dev CLI", () => {
  test("parses defaults, flags, equals syntax, and internal fake-core invocation", () => {
    expect(parseDevArgs([])).toEqual({
      help: false,
      herdrApp: undefined,
      kind: "run",
      layout: undefined,
      listScenarios: false,
      locale: "fr",
      scenario: "nominal",
      screenshot: undefined,
      source: undefined,
      tab: undefined,
    });

    expect(
      parseDevArgs([
        "--scenario",
        "saturation",
        "--screenshot=out.png",
        "--tab",
        "launch",
        "--locale",
        "en",
        "--source",
        "/tmp/repo",
      ]),
    ).toEqual({
      help: false,
      herdrApp: undefined,
      kind: "run",
      layout: undefined,
      listScenarios: false,
      locale: "en",
      scenario: "saturation",
      screenshot: "out.png",
      source: "/tmp/repo",
      tab: "launch",
    });

    expect(
      parseDevArgs([
        "--fake-core",
        "/tmp/core.json",
        "--",
        "machine",
        "ls",
        "--json",
      ]),
    ).toEqual({
      fixturePath: "/tmp/core.json",
      hcArgs: ["machine", "ls", "--json"],
      kind: "fake-core",
    });

    expect(parseDevArgs(["--unknown"])).toBeNull();
    expect(parseDevArgs(["--scenario"])).toBeNull();
    expect(parseDevArgs(["--tab", "invalid"])).toBeNull();
    expect(parseDevArgs(["--locale", "de"])).toBeNull();
    expect(parseDevArgs(["--screenshot", ""])).toBeNull();
  });

  test("dispatches --help and --list-scenarios through top-level CLI", async () => {
    const helpIo = captureIo();
    expect(await run("herdr-cockpit", ["dev", "--help"], helpIo)).toBe(0);
    expect(helpIo.stdout()).toBe(USAGE);

    const listIo = captureIo();
    expect(
      await run("herdr-cockpit", ["dev", "--list-scenarios"], listIo),
    ).toBe(0);
    for (const name of [
      "nominal",
      "saturation",
      "big-project",
      "feedback",
      "empty",
    ]) {
      expect(listIo.stdout()).toContain(name);
    }

    const badIo = captureIo();
    expect(await run("herdr-cockpit", ["dev", "--bogus"], badIo)).toBe(2);
    expect(badIo.stderr()).toContain("Usage: herdr-cockpit dev");
  });

  test("fails cleanly with exit 2 for unknown scenario or missing mod source", async () => {
    const unknownScenarioIo = captureIo();
    expect(
      await run(
        "herdr-cockpit",
        ["dev", "--scenario", "does-not-exist-xyz"],
        unknownScenarioIo,
      ),
    ).toBe(2);
    expect(unknownScenarioIo.stderr()).toContain("cannot read scenario");

    const badSourceIo = captureIo();
    expect(
      await run(
        "herdr-cockpit",
        ["dev", "--source", "/nonexistent/herdr-cockpit-source"],
        badSourceIo,
      ),
    ).toBe(2);
    expect(badSourceIo.stderr()).toContain("invalid cockpit mod source");
  });

  test("captures a PNG screenshot and cleans up the isolated profile using a mock herdr-app binary", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cockpit-dev-runner-"));
    try {
      const mockApp = join(dir, "mock-herdr-app");
      const outPng = join(dir, "nested", "capture.png");
      const envDumpPath = join(dir, "observed-env.json");
      writeMockHerdrApp(mockApp, envDumpPath);

      const io = captureIo({
        env: {
          ...process.env,
          HC_SESSION: "caller-session",
          HC_TERMINAL_ID: "t-caller",
        },
      });
      const code = await run(
        "herdr-cockpit",
        [
          "dev",
          "--scenario",
          "nominal",
          "--screenshot",
          outPng,
          "--herdr-app",
          mockApp,
          "--source",
          process.cwd(),
        ],
        io,
      );
      expect(code, io.stderr()).toBe(0);
      expect(io.stdout().trim()).toBe(outPng);
      expect(existsSync(outPng)).toBe(true);

      const observed = JSON.parse(readFileSync(envDumpPath, "utf8")) as Record<
        string,
        string | undefined
      >;
      expect(observed.HERDR_APP_HOME).not.toContain(".config/herdr-app");
      expect(observed.HERDR_APP_NO_UPDATE).toBe("1");
      expect(observed.HERDR_TELEMETRY).toBe("0");
      expect(observed.DO_NOT_TRACK).toBe("1");
      expect(observed.HC_TERMINAL_ID).toBeUndefined();
      expect(observed.HC_SESSION).toBeUndefined();
      expect(existsSync(observed.HERDR_APP_HOME ?? "")).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("stops spawned app and cleans temporary profile on SIGTERM during window startup", async () => {
    const res = await runSignaledDevCli({
      mockOptions: { hangBeforeSocket: true },
      waitPathKey: "pidFilePath",
    });
    expect(res.exitCode).toBe(143);
    expect(res.stdout).toBe("");
    expect(isPidAlive(res.appPid)).toBe(false);
    expect(existsSync(res.appHome)).toBe(false);
  });

  test("stops spawned app, shot helper, and cleans profile on SIGTERM during screenshot capture", async () => {
    const res = await runSignaledDevCli({
      extraArgs: ["--screenshot", "__OUT_PNG__"],
      mockOptions: { hangOnShot: true },
      waitPathKey: "shotPidFilePath",
    });
    expect(res.exitCode).toBe(143);
    expect(res.stdout).toBe("");
    expect(existsSync(res.outPng)).toBe(false);
    expect(isPidAlive(res.appPid)).toBe(false);
    expect(isPidAlive(res.shotPid)).toBe(false);
    expect(existsSync(res.appHome)).toBe(false);
  });

  test("escalates to SIGKILL and still cleans profile when a second SIGTERM hits a resistant child", async () => {
    const res = await runSignaledDevCli({
      mockOptions: { hangBeforeSocket: true, ignoreSigterm: true },
      secondSigtermDelayMs: 100,
      waitPathKey: "pidFilePath",
    });
    expect(res.exitCode).toBe(143);
    expect(isPidAlive(res.appPid)).toBe(false);
    expect(existsSync(res.appHome)).toBe(false);
  });
});

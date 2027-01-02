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
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { run } from "../../src/cli.ts";
import { tmpdir } from "node:os";

function writeMockHerdrApp(mockPath: string, envDumpPath: string): void {
  const mockScript = `#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const args = process.argv.slice(2);
const appHome = process.env.HERDR_APP_HOME ?? "";
if (args[0] === "--version") {
  process.stdout.write("herdr-app 0.1.21\\n");
  process.exit(0);
}
if (args[0] === "status") {
  process.stdout.write(JSON.stringify({ errors: [], layout: "cockpit-dev" }) + "\\n");
  process.exit(0);
}
if (args[0] === "shot") {
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  writeFileSync(args[1], pngHeader);
  process.stdout.write(args[1] + "\\n");
  process.exit(0);
}
if (args[0] === "do" && args[1] === "app.quit") {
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
const server = createServer();
server.listen(join(appHome, "herdr-app.sock"));
process.on("SIGTERM", () => {
  server.close();
  process.exit(0);
});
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
});

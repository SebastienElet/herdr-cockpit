import {
  buildIsolatedEnv,
  createDevProfile,
  shellQuote,
} from "../../src/dev/profile.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { loadScenario, materializeScenario } from "../../src/dev/scenarios.ts";
import type { DevProfile } from "../../src/dev/profile.ts";
import { buildDevLayout } from "../../src/dev/layout.ts";
import { join } from "node:path";
import { startModWatcher } from "../../src/dev/watch.ts";
import { tmpdir } from "node:os";

function stageNominalProfile(now: Date): DevProfile {
  const loaded = loadScenario("nominal", process.cwd());
  if (!loaded.ok) {
    throw new Error(loaded.error);
  }
  return createDevProfile({
    appVersion: "0.1.21",
    baseEnv: {
      HC_SESSION: "real-session",
      HC_TERMINAL_ID: "t99",
      HOME: "/Users/fixture",
      PATH: "/usr/bin:/bin",
    },
    locale: "fr",
    modSourceDir: join(process.cwd(), "mods", "cockpit"),
    runnerCommand: ["/opt/homebrew/bin/herdr-cockpit"],
    scenario: materializeScenario(loaded.scenario, now),
    tab: "yours",
  });
}

async function waitForFileContent(
  path: string,
  expected: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path) && readFileSync(path, "utf8").includes(expected)) {
      return;
    }
    await Bun.sleep(20);
  }
}

describe("dev layout and isolated profile", () => {
  test("buildDevLayout injects isolated stateDir, locale, and tab into cockpit blocks", () => {
    const layout = buildDevLayout({
      locale: "fr",
      stateDir: "/tmp/isolated/state/herdr-cockpit",
      tab: "launch",
    });
    const raw = JSON.stringify(layout);
    expect(raw).toContain('"/tmp/isolated/state/herdr-cockpit"');
    expect(raw).toContain('"tab":"launch"');
    expect(raw).toContain('"locale":"fr"');
    expect(raw).not.toContain("sheet-side-clean");
    expect(raw).not.toContain("ai-usage-monitor");
  });

  test("createDevProfile isolates Herdr App home, cockpit state, fake core, and mod copy", () => {
    const now = new Date("2027-01-02T18:00:00.000Z");
    const profile = stageNominalProfile(now);
    try {
      expect(profile.appHome).not.toContain(".config/herdr-app");
      expect(profile.stateDir).not.toContain(".local/state/herdr-cockpit");
      expect(Buffer.byteLength(profile.socketPath)).toBeLessThan(104);

      const modStat = lstatSync(profile.modDestDir);
      expect(modStat.isDirectory()).toBe(true);
      expect(modStat.isSymbolicLink()).toBe(false);
      expect(existsSync(join(profile.modDestDir, "main.js"))).toBe(true);

      const settings = JSON.parse(
        readFileSync(join(profile.appHome, "settings.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(settings.core).toBe(profile.fakeCoreBin);
      expect(settings.updates).toBe("off");
      expect(settings.telemetry).toBe(false);

      const shared = JSON.parse(
        readFileSync(join(profile.appHome, "shared.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(shared["cockpit.stateDir"]).toBe(profile.stateDir);

      const publishedState = JSON.parse(
        readFileSync(join(profile.stateDir, "state.json"), "utf8"),
      ) as { generated_at: string };
      expect(publishedState.generated_at).toBe(now.toISOString());
    } finally {
      profile.cleanup();
    }
    expect(existsSync(profile.rootDir)).toBe(false);
  });

  test("createDevProfile stages executable stub binaries and buildIsolatedEnv strips caller hc vars", () => {
    const profile = stageNominalProfile(new Date("2027-01-02T18:00:00.000Z"));
    try {
      for (const binName of [
        "fake-core",
        "hc",
        "cockpit-tick",
        "cockpit-config",
        "gh",
        "bkt",
        "linear",
        "claude",
        "codex",
        "agy",
      ]) {
        const binPath = join(profile.binDir, binName);
        expect(existsSync(binPath)).toBe(true);
        expect((statSync(binPath).mode & 0o111) !== 0).toBe(true);
      }

      const env = buildIsolatedEnv(
        {
          HC_SCOPE: "real",
          HC_SESSION: "real-session",
          HC_TERMINAL_ID: "t99",
          HOME: "/Users/fixture",
          PATH: "/usr/bin:/bin",
        },
        profile,
      );
      expect(env.HERDR_APP_HOME).toBe(profile.appHome);
      expect(env.XDG_CONFIG_HOME).toBe(profile.configHome);
      expect(env.XDG_STATE_HOME).toBe(profile.stateHome);
      expect(env.HERDR_APP_NO_UPDATE).toBe("1");
      expect(env.HERDR_TELEMETRY).toBe("0");
      expect(env.DO_NOT_TRACK).toBe("1");
      expect(env.HERDR_APP_NO_SOUND).toBe("1");
      expect(env.PATH?.startsWith(`${profile.binDir}:`)).toBe(true);
      expect(env.HC_TERMINAL_ID).toBeUndefined();
      expect(env.HC_SESSION).toBeUndefined();
      expect(env.HC_SCOPE).toBeUndefined();
    } finally {
      profile.cleanup();
    }
  });

  test("shellQuote safely quotes paths containing spaces and single quotes", () => {
    expect(shellQuote("/tmp/my 'dev' path/bin")).toBe(
      String.raw`'/tmp/my '\''dev'\'' path/bin'`,
    );
  });

  test("startModWatcher propagates working-copy edits to the isolated mod directory within 2 seconds", async () => {
    const temp = mkdtempSync(join(tmpdir(), "cockpit-dev-watch-"));
    const sourceDir = join(temp, "src-mod");
    const destDir = join(temp, "dest-mod");
    mkdirSync(sourceDir, { recursive: true });
    mkdirSync(destDir, { recursive: true });
    writeFileSync(join(sourceDir, "mod.json"), '{"name":"cockpit"}\n');
    writeFileSync(join(sourceDir, "main.js"), "export const version = 1;\n");

    let syncCount = 0;
    const watcher = startModWatcher({
      debounceMs: 25,
      destinationDir: destDir,
      onSync: () => {
        syncCount += 1;
      },
      sourceDir,
    });
    try {
      writeFileSync(join(sourceDir, "main.js"), "export const version = 2;\n");
      await waitForFileContent(join(destDir, "main.js"), "version = 2", 1500);
      expect(readFileSync(join(destDir, "main.js"), "utf8")).toBe(
        "export const version = 2;\n",
      );
      expect(syncCount).toBeGreaterThanOrEqual(1);
    } finally {
      watcher.close();
      rmSync(temp, { force: true, recursive: true });
    }
  });
});

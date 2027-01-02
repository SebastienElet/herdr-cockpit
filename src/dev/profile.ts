import { LAYOUT_NAME, buildDevLayout, loadCustomDevLayout } from "./layout.ts";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { DevLayoutOptions } from "./layout.ts";
import type { DevScenario } from "./scenarios.ts";
import type { Environment } from "../paths.ts";
import { join } from "node:path";
import { syncModDirectory } from "../install/sync.ts";
import { tmpdir } from "node:os";

const EXECUTABLE_MODE = 0o755;
const JSON_INDENT = 2;
const WINDOW_X = 40;
const WINDOW_Y = 40;
const WINDOW_WIDTH = 1440;
const WINDOW_HEIGHT = 900;

const BLOCKED_ENV_KEYS = new Set(["HC_SCOPE", "HC_SESSION", "HC_TERMINAL_ID"]);

const NOOP_STUB_NAMES = [
  "cockpit-tick",
  "cockpit-config",
  "herdr-cockpit",
  "gh",
  "bkt",
  "linear",
  "claude",
  "codex",
  "agy",
  "open",
] as const;

interface DevProfile {
  readonly rootDir: string;
  readonly appHome: string;
  readonly configHome: string;
  readonly stateHome: string;
  readonly stateDir: string;
  readonly binDir: string;
  readonly fakeCoreBin: string;
  readonly coreFixturePath: string;
  readonly modDestDir: string;
  readonly socketPath: string;
  readonly cleanup: () => void;
}

interface CreateDevProfileInput {
  readonly appVersion: string | null;
  readonly baseEnv: Environment;
  readonly customLayoutPath?: string | undefined;
  readonly locale: "fr" | "en";
  readonly modSourceDir: string;
  readonly runnerCommand: readonly string[];
  readonly scenario: DevScenario;
  readonly tab: "yours" | "launch";
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

function writeExecutableScript(path: string, content: string): void {
  writeFileSync(path, content, "utf8");
  chmodSync(path, EXECUTABLE_MODE);
}

function writeJsonFile(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, JSON_INDENT)}\n`, "utf8");
}

function writeStubBinaries(
  binDir: string,
  runnerCommand: readonly string[],
  coreFixturePath: string,
): string {
  const quotedRunner = runnerCommand
    .map((segment) => shellQuote(segment))
    .join(" ");
  const fakeCoreScript = `#!/bin/sh\nexec ${quotedRunner} dev --fake-core ${shellQuote(coreFixturePath)} -- "$@"\n`;
  const fakeCoreBin = join(binDir, "fake-core");
  writeExecutableScript(fakeCoreBin, fakeCoreScript);
  writeExecutableScript(join(binDir, "hc"), fakeCoreScript);

  const noopScript =
    '#!/bin/sh\nprintf "herdr-cockpit dev: external command disabled (%s)\\n" "$(basename "$0")" >&2\nexit 0\n';
  for (const name of NOOP_STUB_NAMES) {
    writeExecutableScript(join(binDir, name), noopScript);
  }
  return fakeCoreBin;
}

function writeProfileConfigFiles(
  config: Readonly<{
    appHome: string;
    appVersion: string | null;
    fakeCoreBin: string;
    layout: Readonly<Record<string, unknown>>;
    stateDir: string;
  }>,
): void {
  writeJsonFile(join(config.appHome, "settings.json"), {
    core: config.fakeCoreBin,
    sounds: { enabled: false },
    telemetry: false,
    updates: "off",
  });
  writeJsonFile(join(config.appHome, "shared.json"), {
    "cockpit.stateDir": config.stateDir,
    "frame.welcomed": true,
    layout: LAYOUT_NAME,
  });
  writeJsonFile(join(config.appHome, "window.json"), {
    bounds: [WINDOW_X, WINDOW_Y, WINDOW_WIDTH, WINDOW_HEIGHT],
    state: "windowed",
  });
  if (config.appVersion !== null && config.appVersion.length > 0) {
    writeJsonFile(join(config.appHome, "update-notes.json"), {
      last_run: config.appVersion,
      presented: [],
    });
  }
  writeJsonFile(
    join(config.appHome, "layouts", `${LAYOUT_NAME}.json`),
    config.layout,
  );
}

function shortTempBase(): string {
  // On macOS sockaddr_un.sun_path is capped at 104 bytes; $TMPDIR under /private/var/folders can exceed it.
  return existsSync("/tmp") ? "/tmp" : tmpdir();
}

function resolveProfileLayout(
  customLayoutPath: string | undefined,
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  if (customLayoutPath === undefined) {
    return buildDevLayout(options);
  }
  const loadedLayout = loadCustomDevLayout(customLayoutPath, options);
  if (!loadedLayout.ok) {
    throw new Error(loadedLayout.error);
  }
  return loadedLayout.layout;
}

function createProfileDirectories(): Readonly<{
  rootDir: string;
  appHome: string;
  configHome: string;
  stateHome: string;
  stateDir: string;
  binDir: string;
  modDestDir: string;
  coreFixturePath: string;
}> {
  const rootDir = realpathSync(mkdtempSync(join(shortTempBase(), "hc-dev-")));
  const appHome = join(rootDir, "app");
  const configHome = join(rootDir, "config");
  const stateHome = join(rootDir, "state");
  const stateDir = join(stateHome, "herdr-cockpit");
  const binDir = join(rootDir, "bin");
  mkdirSync(join(appHome, "layouts"), { recursive: true });
  mkdirSync(configHome, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  return {
    appHome,
    binDir,
    configHome,
    coreFixturePath: join(rootDir, "core-fixture.json"),
    modDestDir: join(appHome, "mods", "cockpit"),
    rootDir,
    stateDir,
    stateHome,
  };
}

function createDevProfile(input: CreateDevProfileInput): DevProfile {
  const dirs = createProfileDirectories();
  try {
    writeJsonFile(join(dirs.stateDir, "state.json"), input.scenario.state);
    writeJsonFile(dirs.coreFixturePath, input.scenario.herdr);

    const synced = syncModDirectory(input.modSourceDir, dirs.modDestDir, false);
    if (!synced.ok) {
      throw new Error(`failed to stage cockpit mod: ${synced.error}`);
    }

    const fakeCoreBin = writeStubBinaries(
      dirs.binDir,
      input.runnerCommand,
      dirs.coreFixturePath,
    );
    const layout = resolveProfileLayout(input.customLayoutPath, {
      locale: input.locale,
      stateDir: dirs.stateDir,
      tab: input.tab,
    });
    writeProfileConfigFiles({
      appHome: dirs.appHome,
      appVersion: input.appVersion,
      fakeCoreBin,
      layout,
      stateDir: dirs.stateDir,
    });

    return {
      ...dirs,
      cleanup: (): void => {
        rmSync(dirs.rootDir, { force: true, recursive: true });
      },
      fakeCoreBin,
      socketPath: join(dirs.appHome, "herdr-app.sock"),
    };
  } catch (error) {
    rmSync(dirs.rootDir, { force: true, recursive: true });
    throw error;
  }
}

function buildIsolatedEnv(
  baseEnv: Environment,
  profile: DevProfile,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && !BLOCKED_ENV_KEYS.has(key)) {
      result[key] = value;
    }
  }
  const existingPath = baseEnv.PATH ?? "/usr/bin:/bin";
  result.DO_NOT_TRACK = "1";
  result.HERDR_APP_HOME = profile.appHome;
  result.HERDR_APP_NO_SOUND = "1";
  result.HERDR_APP_NO_UPDATE = "1";
  result.HERDR_TELEMETRY = "0";
  result.PATH = `${profile.binDir}:${existingPath}`;
  result.XDG_CONFIG_HOME = profile.configHome;
  result.XDG_STATE_HOME = profile.stateHome;
  return result;
}

export type { CreateDevProfileInput, DevProfile };
export { buildIsolatedEnv, createDevProfile, shellQuote };

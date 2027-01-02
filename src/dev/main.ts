import type { Io, Tool } from "../tool.ts";
import { USAGE, parseDevArgs } from "./args.ts";
import {
  detectHerdrAppVersion,
  resolveHerdrAppExecutable,
  resolveRunnerCommand,
  runDevSession,
} from "./runner.ts";
import { dirname, resolve } from "node:path";
import {
  listScenarioSummaries,
  loadScenario,
  materializeScenario,
} from "./scenarios.ts";
import type { DevProfile } from "./profile.ts";
import type { DevScenario } from "./scenarios.ts";
import { EXIT } from "../contracts.ts";
import type { ParsedDevRun } from "./args.ts";
import { createDevProfile } from "./profile.ts";
import { resolveAssets } from "../install/assets.ts";
import { runFakeCoreCli } from "./fake-core.ts";

function inferSourceRoot(modSourceDir: string): string {
  return resolve(dirname(modSourceDir), "..");
}

function formatScenarioList(sourceRoot?: string): string {
  return `${listScenarioSummaries(sourceRoot)
    .map((entry) => `${entry.name}\t${entry.description}`)
    .join("\n")}\n`;
}

interface ResolvedDevInputs {
  readonly herdrAppBin: string;
  readonly modSourceDir: string;
  readonly scenario: DevScenario;
}

function resolveDevInputs(
  parsed: ParsedDevRun,
  io: Io,
):
  | { readonly ok: true; readonly inputs: ResolvedDevInputs }
  | { readonly ok: false; readonly code: number; readonly error: string } {
  const assets = resolveAssets({
    environment: io.env,
    includeLaunchAgent: false,
    includeLayout: false,
    includeMod: true,
    source: parsed.source,
  });
  if (!assets.ok || assets.assets.modSource === null) {
    const error = assets.ok ? "cockpit mod directory not found" : assets.error;
    return { code: EXIT.usage, error, ok: false };
  }
  const { modSource } = assets.assets;
  const sourceRoot = parsed.source ?? inferSourceRoot(modSource);
  const loaded = loadScenario(parsed.scenario, sourceRoot);
  if (!loaded.ok) {
    return { code: EXIT.usage, error: loaded.error, ok: false };
  }
  const herdrAppBin = resolveHerdrAppExecutable(parsed.herdrApp, io.env);
  if (herdrAppBin === null) {
    return {
      code: EXIT.source,
      error:
        "Herdr App executable not found (install Herdr.app or pass --herdr-app <path>)",
      ok: false,
    };
  }
  return {
    inputs: {
      herdrAppBin,
      modSourceDir: modSource,
      scenario: materializeScenario(loaded.scenario, io.now()),
    },
    ok: true,
  };
}

function buildProfileSafe(
  input: Readonly<{
    appVersion: string | null;
    inputs: ResolvedDevInputs;
    io: Io;
    parsed: ParsedDevRun;
  }>,
):
  | { readonly ok: true; readonly profile: DevProfile }
  | { readonly ok: false; readonly error: string } {
  try {
    const profile = createDevProfile({
      appVersion: input.appVersion,
      baseEnv: input.io.env,
      customLayoutPath:
        input.parsed.layout === undefined
          ? undefined
          : resolve(input.parsed.layout),
      locale: input.parsed.locale,
      modSourceDir: input.inputs.modSourceDir,
      runnerCommand: resolveRunnerCommand(),
      scenario: input.inputs.scenario,
      tab: input.parsed.tab ?? input.inputs.scenario.default_tab,
    });
    return { ok: true, profile };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
    };
  }
}

async function executeDevRun(parsed: ParsedDevRun, io: Io): Promise<number> {
  if (parsed.help) {
    io.out(USAGE);
    return EXIT.ok;
  }
  if (parsed.listScenarios) {
    io.out(formatScenarioList(parsed.source ?? process.cwd()));
    return EXIT.ok;
  }
  const resolved = resolveDevInputs(parsed, io);
  if (!resolved.ok) {
    io.err(`herdr-cockpit dev: ${resolved.error}\n`);
    return resolved.code;
  }
  const appVersion = await detectHerdrAppVersion(
    resolved.inputs.herdrAppBin,
    io.env,
  );
  const staged = buildProfileSafe({
    appVersion,
    inputs: resolved.inputs,
    io,
    parsed,
  });
  if (!staged.ok) {
    io.err(`herdr-cockpit dev: ${staged.error}\n`);
    return EXIT.usage;
  }
  return runDevSession({
    herdrAppBin: resolved.inputs.herdrAppBin,
    io,
    modSourceDir: resolved.inputs.modSourceDir,
    profile: staged.profile,
    scenarioName: resolved.inputs.scenario.name,
    screenshotPath: parsed.screenshot,
  });
}

const main: Tool = (argv, io) => {
  const parsed = parseDevArgs(argv);
  if (parsed === null) {
    io.err(USAGE);
    return Promise.resolve(EXIT.usage);
  }
  if (parsed.kind === "fake-core") {
    return runFakeCoreCli(parsed.fixturePath, parsed.hcArgs);
  }
  return executeDevRun(parsed, io);
};

export { USAGE } from "./args.ts";
export { main };

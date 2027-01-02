const USAGE = `Usage: herdr-cockpit dev [options]
       herdr-cockpit dev --list-scenarios

Launch Herdr App in an isolated profile with mock scenario data and live mod hot-reload.

Options:
  --scenario <name|path>  Scenario name or JSON file path (default: nominal)
  --screenshot <file.png> Capture a PNG screenshot of the cockpit and exit
  --tab <yours|launch>    Initial cockpit tab (defaults to scenario default)
  --locale <fr|en>        UI locale (default: fr)
  --layout <path>         Custom Herdr App layout JSON file
  --source <path>         Repository root or mods/cockpit directory
  --herdr-app <path>      Override Herdr App executable path
  --list-scenarios        List built-in scenarios and exit
  --help, -h              Show this help
`;

const FAKE_CORE_ARGS_OFFSET = 2;
const FAKE_CORE_SEPARATOR_OFFSET = 3;

type DevLocale = "fr" | "en";
type DevTab = "yours" | "launch";

interface ParsedDevRun {
  readonly kind: "run";
  readonly help: boolean;
  readonly listScenarios: boolean;
  readonly scenario: string;
  readonly screenshot: string | undefined;
  readonly tab: DevTab | undefined;
  readonly locale: DevLocale;
  readonly layout: string | undefined;
  readonly source: string | undefined;
  readonly herdrApp: string | undefined;
}

interface ParsedFakeCore {
  readonly kind: "fake-core";
  readonly fixturePath: string;
  readonly hcArgs: readonly string[];
}

type ParsedDevArgs = ParsedDevRun | ParsedFakeCore;

function readOptionValue(
  argv: readonly string[],
  index: number,
  flag: string,
): { readonly nextIndex: number; readonly value: string } | null {
  const arg = argv[index] ?? "";
  if (arg === flag) {
    const next = argv[index + 1];
    return next === undefined || next.length === 0
      ? null
      : { nextIndex: index + 1, value: next };
  }
  if (arg.startsWith(`${flag}=`)) {
    const value = arg.slice(flag.length + 1);
    return value.length === 0 ? null : { nextIndex: index, value };
  }
  return null;
}

function parseFakeCoreArgs(argv: readonly string[]): ParsedFakeCore | null {
  const [first, fixturePath, maybeSep] = argv;
  if (
    first !== "--fake-core" ||
    fixturePath === undefined ||
    fixturePath.length === 0
  ) {
    return null;
  }
  const startIndex =
    maybeSep === "--" ? FAKE_CORE_SEPARATOR_OFFSET : FAKE_CORE_ARGS_OFFSET;
  return {
    fixturePath,
    hcArgs: argv.slice(startIndex),
    kind: "fake-core",
  };
}

type PartialRunPatch = Partial<Omit<ParsedDevRun, "kind">>;
type PatchBuilder = (value: string) => PartialRunPatch | null;

const VALUE_OPTION_HANDLERS: readonly (readonly [string, PatchBuilder])[] = [
  ["--scenario", (value: string): PartialRunPatch => ({ scenario: value })],
  ["--screenshot", (value: string): PartialRunPatch => ({ screenshot: value })],
  [
    "--tab",
    (value: string): PartialRunPatch | null =>
      value === "yours" || value === "launch" ? { tab: value } : null,
  ],
  [
    "--locale",
    (value: string): PartialRunPatch | null =>
      value === "fr" || value === "en" ? { locale: value } : null,
  ],
  ["--layout", (value: string): PartialRunPatch => ({ layout: value })],
  ["--source", (value: string): PartialRunPatch => ({ source: value })],
  ["--herdr-app", (value: string): PartialRunPatch => ({ herdrApp: value })],
];

function matchValueOption(
  argv: readonly string[],
  index: number,
): { readonly nextIndex: number; readonly patch: PartialRunPatch } | null {
  for (const [flag, buildPatch] of VALUE_OPTION_HANDLERS) {
    const matched = readOptionValue(argv, index, flag);
    if (matched !== null) {
      const patch = buildPatch(matched.value);
      return patch === null ? null : { nextIndex: matched.nextIndex, patch };
    }
  }
  return null;
}

function parseDevArgs(argv: readonly string[]): ParsedDevArgs | null {
  if (argv[0] === "--fake-core") {
    return parseFakeCoreArgs(argv);
  }
  const state = {
    help: false,
    herdrApp: undefined as string | undefined,
    kind: "run" as const,
    layout: undefined as string | undefined,
    listScenarios: false,
    locale: "fr" as DevLocale,
    scenario: "nominal",
    screenshot: undefined as string | undefined,
    source: undefined as string | undefined,
    tab: undefined as DevTab | undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      state.help = true;
    } else if (arg === "--list-scenarios") {
      state.listScenarios = true;
    } else {
      const matched = matchValueOption(argv, index);
      if (matched === null) {
        return null;
      }
      Object.assign(state, matched.patch);
      index = matched.nextIndex;
    }
  }
  return state;
}

export type { DevLocale, DevTab, ParsedDevArgs, ParsedDevRun, ParsedFakeCore };
export { USAGE, parseDevArgs };

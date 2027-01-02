import { LAUNCHAGENT_LABEL } from "./assets.ts";
import { LAYOUT_FILENAME } from "./layout.ts";

const USAGE = `Usage: herdr-cockpit install [options]

Installs or updates the Herdr App cockpit mod (~/.config/herdr-app/mods/cockpit),
layout (~/.config/herdr-app/layouts/${LAYOUT_FILENAME}), and macOS LaunchAgent
(~/Library/LaunchAgents/${LAUNCHAGENT_LABEL}.plist) as real files (never symlinks)
without modifying ~/.config/herdr-cockpit/config.toml, personal prompt overrides
under ~/.config/herdr-cockpit/prompts/, ~/.config/herdr-app/settings.json,
~/.config/herdr-app/keys.json, or other layouts.

Options:
  --source <path>      Local checkout, worktree, or packaged assets directory
                       (or a mod directory with --mod-only, or layout dir/file
                       with --layout-only)
  --mod-only           Install or update only the Herdr App cockpit mod
  --layout-only        Install or update only the Herdr App cockpit layout
  --launchagent-only   Install or update only the macOS LaunchAgent plist
  --reload             Reload the LaunchAgent via launchctl after updating it
  --dry-run            Report planned changes without modifying files or launchctl
  --json               Output a structured JSON report
  --help, -h           Show this help message

Environment:
  HERDR_APP_HOME            Override Herdr App home directory
  HERDR_COCKPIT_ASSETS_DIR  Override packaged assets directory when --source is omitted
`;

interface ParsedInstall {
  readonly help: boolean;
  readonly source: string | undefined;
  readonly includeMod: boolean;
  readonly includeLayout: boolean;
  readonly includeLaunchAgent: boolean;
  readonly reload: boolean;
  readonly dryRun: boolean;
  readonly json: boolean;
}

const BOOL_FLAGS = new Set([
  "--mod-only",
  "--layout-only",
  "--launchagent-only",
  "--reload",
  "--dry-run",
  "--json",
  "--help",
  "-h",
]);

function parseFlags(
  argv: readonly string[],
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (values.has(token)) {
      return null;
    }
    if (token === "--source") {
      const next = argv[index + 1];
      if (next === undefined || next === "" || next.startsWith("-")) {
        return null;
      }
      values.set(token, next);
      index += 1;
    } else if (BOOL_FLAGS.has(token)) {
      values.set(token, "true");
    } else {
      return null;
    }
    index += 1;
  }
  return values;
}

function parseInstallArgs(argv: readonly string[]): ParsedInstall | null {
  const values = parseFlags(argv);
  if (values === null) {
    return null;
  }
  if (values.has("--help") || values.has("-h")) {
    return {
      dryRun: false,
      help: true,
      includeLaunchAgent: false,
      includeLayout: false,
      includeMod: false,
      json: false,
      reload: false,
      source: undefined,
    };
  }
  const modOnly = values.has("--mod-only");
  const layoutOnly = values.has("--layout-only");
  const launchOnly = values.has("--launchagent-only");
  const onlyCount = [modOnly, layoutOnly, launchOnly].filter(Boolean).length;
  const reload = values.has("--reload");
  const includeLaunchAgent = onlyCount === 0 || launchOnly;
  if (onlyCount > 1 || (reload && !includeLaunchAgent)) {
    return null;
  }
  return {
    dryRun: values.has("--dry-run"),
    help: false,
    includeLaunchAgent,
    includeLayout: onlyCount === 0 || layoutOnly,
    includeMod: onlyCount === 0 || modOnly,
    json: values.has("--json"),
    reload,
    source: values.get("--source"),
  };
}

export type { ParsedInstall };
export { USAGE, parseInstallArgs };

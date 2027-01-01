import type { Io, Tool } from "../tool.ts";
import {
  LAUNCHAGENT_LABEL,
  herdrAppHome,
  launchAgentPaths,
  resolveAssets,
} from "./assets.ts";
import { EXIT } from "../contracts.ts";
import type { LaunchAgentReport } from "./launchagent.ts";
import type { ModSyncReport } from "./sync.ts";
import type { ToolResult } from "../process.ts";
import { join } from "node:path";
import { syncLaunchAgent } from "./launchagent.ts";
import { syncModDirectory } from "./sync.ts";

const LAUNCHCTL_TIMEOUT_MS = 10_000;

const USAGE = `Usage: herdr-cockpit install [options]

Installs or updates the Herdr App cockpit mod (~/.config/herdr-app/mods/cockpit)
and macOS LaunchAgent (~/Library/LaunchAgents/${LAUNCHAGENT_LABEL}.plist)
as real files (never symlinks) without modifying ~/.config/herdr-cockpit/config.toml
or personal prompt overrides under ~/.config/herdr-cockpit/prompts/.

Options:
  --source <path>      Local checkout, worktree, or packaged assets directory
                       (or a mod directory containing mod.json with --mod-only)
  --mod-only           Install or update only the Herdr App cockpit mod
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
  readonly includeLaunchAgent: boolean;
  readonly reload: boolean;
  readonly dryRun: boolean;
  readonly json: boolean;
}

const BOOL_FLAGS = new Set([
  "--mod-only",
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
      includeMod: false,
      json: false,
      reload: false,
      source: undefined,
    };
  }
  const modOnly = values.has("--mod-only");
  const launchOnly = values.has("--launchagent-only");
  const reload = values.has("--reload");
  if ((modOnly && launchOnly) || (modOnly && reload)) {
    return null;
  }
  return {
    dryRun: values.has("--dry-run"),
    help: false,
    includeLaunchAgent: !modOnly,
    includeMod: !launchOnly,
    json: values.has("--json"),
    reload,
    source: values.get("--source"),
  };
}

function formatToolError(result: Exclude<ToolResult, { kind: "ok" }>): string {
  if (result.kind === "failed") {
    return result.stderr.trim() || `exit ${result.code}`;
  }
  return result.kind === "missing" ? result.message : "timed out";
}

async function reloadLaunchAgent(
  plistPath: string,
  io: Io,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: string }
> {
  const uid = process.getuid?.();
  if (uid === undefined) {
    return {
      error: "launchctl reload requires a POSIX user id",
      ok: false,
    };
  }
  const domain = `gui/${uid}`;
  await io.runTool(["launchctl", "bootout", `${domain}/${LAUNCHAGENT_LABEL}`], {
    timeoutMs: LAUNCHCTL_TIMEOUT_MS,
  });
  const boot = await io.runTool(["launchctl", "bootstrap", domain, plistPath], {
    timeoutMs: LAUNCHCTL_TIMEOUT_MS,
  });
  if (boot.kind !== "ok") {
    return {
      error: `launchctl bootstrap failed: ${formatToolError(boot)}`,
      ok: false,
    };
  }
  return { ok: true };
}

function formatModLine(mod: ModSyncReport): string {
  const parts = [
    `${mod.created.length} created`,
    `${mod.updated.length} updated`,
    `${mod.removed.length} removed`,
    `${mod.unchanged.length} unchanged`,
  ];
  const suffix = mod.replaced_symlink ? " (replaced symlink)" : "";
  return `mod: ${mod.destination} [${parts.join(", ")}]${suffix}`;
}

function formatReloadNote(reloaded: boolean, dryRun: boolean): string {
  if (reloaded) {
    return " (reloaded)";
  }
  return dryRun ? "" : " (run with --reload to load/restart via launchctl)";
}

function emitOutput(
  io: Io,
  payload: Readonly<{
    dry_run: boolean;
    mod: ModSyncReport | null;
    launchagent: LaunchAgentReport | null;
  }>,
  json: boolean,
): void {
  if (json) {
    io.out(`${JSON.stringify({ v: 1, ...payload })}\n`);
    return;
  }
  const lines: string[] = [];
  if (payload.mod !== null) {
    lines.push(formatModLine(payload.mod));
  }
  if (payload.launchagent !== null) {
    const note = formatReloadNote(
      payload.launchagent.reloaded,
      payload.dry_run,
    );
    lines.push(
      `launchagent: ${payload.launchagent.destination} [${payload.launchagent.status}]${note}`,
    );
  }
  io.out(`${lines.join("\n")}\n`);
}

function runModSync(
  modSource: string | null,
  parsed: ParsedInstall,
  io: Io,
):
  | { readonly ok: true; readonly report: ModSyncReport | null }
  | { readonly ok: false; readonly error: string } {
  if (!parsed.includeMod || modSource === null) {
    return { ok: true, report: null };
  }
  const destination = join(herdrAppHome(io.env), "mods", "cockpit");
  return syncModDirectory(modSource, destination, parsed.dryRun);
}

async function runLaunchAgentSync(
  assets: Readonly<{
    launchAgentContent: string | null;
    launchAgentSource: string | null;
  }>,
  parsed: ParsedInstall,
  io: Io,
): Promise<
  | { readonly ok: true; readonly report: LaunchAgentReport | null }
  | { readonly ok: false; readonly code: number; readonly error: string }
> {
  if (!parsed.includeLaunchAgent || assets.launchAgentContent === null) {
    return { ok: true, report: null };
  }
  const { logsDirectory, plistPath } = launchAgentPaths(io.env);
  const synced = syncLaunchAgent({
    destinationPath: plistPath,
    dryRun: parsed.dryRun,
    logsDirectory,
    plistContent: assets.launchAgentContent,
    source: assets.launchAgentSource ?? "builtin",
  });
  if (!synced.ok) {
    return { code: EXIT.usage, error: synced.error, ok: false };
  }
  if (!parsed.reload || parsed.dryRun) {
    return synced;
  }
  const reloaded = await reloadLaunchAgent(plistPath, io);
  if (!reloaded.ok) {
    return { code: EXIT.source, error: reloaded.error, ok: false };
  }
  return { ok: true, report: { ...synced.report, reloaded: true } };
}

async function executeInstall(parsed: ParsedInstall, io: Io): Promise<number> {
  const lookup = resolveAssets({
    environment: io.env,
    includeLaunchAgent: parsed.includeLaunchAgent,
    includeMod: parsed.includeMod,
    source: parsed.source,
  });
  if (!lookup.ok) {
    io.err(`herdr-cockpit install: ${lookup.error}\n`);
    return EXIT.usage;
  }
  const modResult = runModSync(lookup.assets.modSource, parsed, io);
  if (!modResult.ok) {
    io.err(`herdr-cockpit install: ${modResult.error}\n`);
    return EXIT.usage;
  }
  const agentResult = await runLaunchAgentSync(lookup.assets, parsed, io);
  if (!agentResult.ok) {
    io.err(`herdr-cockpit install: ${agentResult.error}\n`);
    return agentResult.code;
  }
  emitOutput(
    io,
    {
      dry_run: parsed.dryRun,
      launchagent: agentResult.report,
      mod: modResult.report,
    },
    parsed.json,
  );
  return EXIT.ok;
}

const main: Tool = (argv, io) => {
  const parsed = parseInstallArgs(argv);
  if (parsed === null) {
    io.err(USAGE);
    return Promise.resolve(EXIT.usage);
  }
  if (parsed.help) {
    io.out(USAGE);
    return Promise.resolve(EXIT.ok);
  }
  return executeInstall(parsed, io);
};

export { USAGE, main };

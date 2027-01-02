import type { Io, Tool } from "../tool.ts";
import {
  LAUNCHAGENT_LABEL,
  herdrAppHome,
  launchAgentPaths,
  resolveAssets,
} from "./assets.ts";
import { LAYOUT_FILENAME, syncLayoutFile } from "./layout.ts";
import { USAGE, parseInstallArgs } from "./args.ts";
import { EXIT } from "../contracts.ts";
import type { LaunchAgentReport } from "./launchagent.ts";
import type { LayoutSyncReport } from "./layout.ts";
import type { ModSyncReport } from "./sync.ts";
import type { ParsedInstall } from "./args.ts";
import type { ToolResult } from "../process.ts";
import { join } from "node:path";
import { syncLaunchAgent } from "./launchagent.ts";
import { syncModDirectory } from "./sync.ts";

const LAUNCHCTL_TIMEOUT_MS = 10_000;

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
    layout: LayoutSyncReport | null;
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
  if (payload.layout !== null) {
    lines.push(
      `layout: ${payload.layout.destination} [${payload.layout.status}]`,
    );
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

function runLayoutSync(
  assets: Readonly<{
    layoutContent: string | null;
    layoutSource: string | null;
  }>,
  parsed: ParsedInstall,
  io: Io,
):
  | { readonly ok: true; readonly report: LayoutSyncReport | null }
  | { readonly ok: false; readonly error: string } {
  if (!parsed.includeLayout || assets.layoutContent === null) {
    return { ok: true, report: null };
  }
  const appHome = herdrAppHome(io.env);
  const destinationPath = join(appHome, "layouts", LAYOUT_FILENAME);
  return syncLayoutFile({
    appHome,
    destinationPath,
    dryRun: parsed.dryRun,
    layoutContent: assets.layoutContent,
    source: assets.layoutSource ?? "builtin",
  });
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
    includeLayout: parsed.includeLayout,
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
  const layoutResult = runLayoutSync(lookup.assets, parsed, io);
  if (!layoutResult.ok) {
    io.err(`herdr-cockpit install: ${layoutResult.error}\n`);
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
      layout: layoutResult.report,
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

export { USAGE } from "./args.ts";
export { main };

import {
  LAYOUT_FILENAME,
  homebrewOptShareRoot,
  syncLayoutFile,
} from "./layout.ts";
import {
  defaultCandidateRoots,
  herdrAppHome,
  resolveAssets,
} from "./assets.ts";
import type { Environment } from "../paths.ts";
import type { Io } from "../tool.ts";
import type { LayoutSyncResult } from "./layout.ts";
import { join } from "node:path";
import { safeLstat } from "./launchagent.ts";

function hasExplicitHome(environment: Environment): boolean {
  return (
    (environment.HERDR_APP_HOME !== undefined &&
      environment.HERDR_APP_HOME !== "") ||
    (environment.XDG_CONFIG_HOME !== undefined &&
      environment.XDG_CONFIG_HOME !== "") ||
    (environment.HOME !== undefined && environment.HOME !== "")
  );
}

function watchLayoutCandidates(
  options?: Readonly<{
    execPath?: string | undefined;
    candidates?: readonly string[] | undefined;
  }>,
): readonly string[] {
  if (options?.candidates !== undefined) {
    return options.candidates;
  }
  const execPath = options?.execPath ?? process.execPath;
  const optShare = homebrewOptShareRoot(execPath);
  const defaults = defaultCandidateRoots(execPath);
  return optShare === null ? defaults : [...new Set([optShare, ...defaults])];
}

function autoSyncInstalledLayout(
  io: Io,
  options?: Readonly<{
    execPath?: string | undefined;
    candidates?: readonly string[] | undefined;
  }>,
): LayoutSyncResult | null {
  if (!hasExplicitHome(io.env)) {
    return null;
  }
  const appHome = herdrAppHome(io.env);
  const layoutDest = join(appHome, "layouts", LAYOUT_FILENAME);
  const modDest = join(appHome, "mods", "cockpit");
  if (safeLstat(layoutDest) === null && safeLstat(modDest) === null) {
    return null;
  }
  const lookup = resolveAssets({
    candidates: watchLayoutCandidates(options),
    environment: io.env,
    includeLaunchAgent: false,
    includeLayout: true,
    includeMod: false,
    source: undefined,
  });
  if (!lookup.ok) {
    io.err(`cockpit-tick watch layout: ${lookup.error}\n`);
    return lookup;
  }
  if (lookup.assets.layoutContent === null) {
    return null;
  }
  const synced = syncLayoutFile({
    appHome,
    destinationPath: layoutDest,
    dryRun: false,
    layoutContent: lookup.assets.layoutContent,
    source: lookup.assets.layoutSource ?? "builtin",
  });
  if (!synced.ok) {
    io.err(`cockpit-tick watch layout: ${synced.error}\n`);
    return synced;
  }
  if (synced.report.status !== "unchanged") {
    io.out(
      `cockpit-tick watch layout: ${synced.report.destination} [${synced.report.status}] (${synced.report.source})\n`,
    );
  }
  return synced;
}

export { autoSyncInstalledLayout };

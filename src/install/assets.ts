import { dirname, join, resolve } from "node:path";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolveExplicitLayout, resolvePackagedLayout } from "./layout.ts";
import type { Environment } from "../paths.ts";
import builtinPlist from "../../launchagent/com.sebastienelet.herdr-cockpit.plist" with { type: "text" };
import { expandHome } from "../paths.ts";
import { homedir } from "node:os";

const LAUNCHAGENT_LABEL = "com.sebastienelet.herdr-cockpit";
const LAUNCHAGENT_FILENAME = `${LAUNCHAGENT_LABEL}.plist`;

interface ResolvedAssets {
  readonly modSource: string | null;
  readonly layoutSource: string | null;
  readonly layoutContent: string | null;
  readonly launchAgentSource: string | null;
  readonly launchAgentContent: string | null;
}

type AssetLookup =
  | { readonly ok: true; readonly assets: ResolvedAssets }
  | { readonly ok: false; readonly error: string };

function herdrAppHome(environment: Environment): string {
  const explicit = environment.HERDR_APP_HOME;
  if (explicit !== undefined && explicit !== "") {
    return expandHome(explicit, environment);
  }
  const configHome =
    environment.XDG_CONFIG_HOME ??
    join(environment.HOME ?? homedir(), ".config");
  return join(configHome, "herdr-app");
}

function launchAgentPaths(environment: Environment): {
  readonly plistPath: string;
  readonly logsDirectory: string;
} {
  const home = environment.HOME ?? homedir();
  return {
    logsDirectory: join(home, "Library", "Logs"),
    plistPath: join(home, "Library", "LaunchAgents", LAUNCHAGENT_FILENAME),
  };
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isValidModDirectory(directory: string): boolean {
  if (!isDirectory(directory)) {
    return false;
  }
  try {
    const manifest = readFileSync(join(directory, "mod.json"), "utf8");
    const parsed: unknown = JSON.parse(manifest);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return false;
    }
    return statSync(join(directory, "main.js")).isFile();
  } catch {
    return false;
  }
}

function readOptionalText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function defaultCandidateRoots(
  execPath: string = process.execPath,
): readonly string[] {
  const candidates: string[] = [];
  const execDir = dirname(canonicalPath(execPath));
  candidates.push(
    resolve(execDir, "..", "share", "herdr-cockpit"),
    execDir,
    resolve(execDir, ".."),
  );
  if (!Bun.main.startsWith("/$bunfs/")) {
    candidates.push(resolve(dirname(Bun.main), ".."));
  }
  candidates.push(process.cwd());
  return [...new Set(candidates)];
}

function resolveModFromRoot(
  root: string,
  allowDirectModDir: boolean,
): string | null {
  const nested = join(root, "mods", "cockpit");
  if (isValidModDirectory(nested)) {
    return nested;
  }
  if (allowDirectModDir && isValidModDirectory(root)) {
    return root;
  }
  return null;
}

function resolveExplicitLaunchAgent(
  resolvedRoot: string,
  includeLaunchAgent: boolean,
):
  | {
      readonly ok: true;
      readonly content: string | null;
      readonly source: string | null;
    }
  | { readonly ok: false; readonly error: string } {
  if (!includeLaunchAgent) {
    return { content: null, ok: true, source: null };
  }
  const plistPath = join(resolvedRoot, "launchagent", LAUNCHAGENT_FILENAME);
  const plistContent = readOptionalText(plistPath);
  if (plistContent === null) {
    return {
      error: `LaunchAgent template not found: ${plistPath}`,
      ok: false,
    };
  }
  return { content: plistContent, ok: true, source: plistPath };
}

function resolvePackagedLaunchAgent(
  roots: readonly string[],
  includeLaunchAgent: boolean,
): { readonly content: string | null; readonly source: string | null } {
  if (!includeLaunchAgent) {
    return { content: null, source: null };
  }
  for (const root of roots) {
    const plistPath = join(root, "launchagent", LAUNCHAGENT_FILENAME);
    const content = readOptionalText(plistPath);
    if (content !== null) {
      return { content, source: plistPath };
    }
  }
  return { content: builtinPlist, source: "builtin" };
}

function resolveExplicitAssets(
  options: Readonly<{
    source: string;
    includeMod: boolean;
    includeLayout: boolean;
    includeLaunchAgent: boolean;
    environment: Environment;
  }>,
): AssetLookup {
  const resolvedRoot = resolve(expandHome(options.source, options.environment));
  const modSource = options.includeMod
    ? resolveModFromRoot(
        resolvedRoot,
        !options.includeLaunchAgent && !options.includeLayout,
      )
    : null;
  if (options.includeMod && modSource === null) {
    return {
      error: `invalid cockpit mod source: ${resolvedRoot} (expected mods/cockpit/mod.json and main.js)`,
      ok: false,
    };
  }
  const layout = resolveExplicitLayout(
    resolvedRoot,
    options.includeLayout,
    !options.includeMod && !options.includeLaunchAgent,
  );
  if (!layout.ok) {
    return layout;
  }
  const launchAgent = resolveExplicitLaunchAgent(
    resolvedRoot,
    options.includeLaunchAgent,
  );
  if (!launchAgent.ok) {
    return launchAgent;
  }
  return {
    assets: {
      launchAgentContent: launchAgent.content,
      launchAgentSource: launchAgent.source,
      layoutContent: layout.content,
      layoutSource: layout.source,
      modSource,
    },
    ok: true,
  };
}

function resolvePackagedAssets(
  options: Readonly<{
    includeMod: boolean;
    includeLayout: boolean;
    includeLaunchAgent: boolean;
    candidates?: readonly string[] | undefined;
  }>,
): AssetLookup {
  const roots = options.candidates ?? defaultCandidateRoots();
  const modSource = options.includeMod
    ? (roots
        .map((root) => resolveModFromRoot(root, false))
        .find((found) => found !== null) ?? null)
    : null;
  if (options.includeMod && modSource === null) {
    return {
      error:
        "packaged cockpit mod assets not found; pass --source <path> or set HERDR_COCKPIT_ASSETS_DIR",
      ok: false,
    };
  }
  const layout = resolvePackagedLayout(roots, options.includeLayout);
  if (!layout.ok) {
    return layout;
  }
  const launchAgent = resolvePackagedLaunchAgent(
    roots,
    options.includeLaunchAgent,
  );
  return {
    assets: {
      launchAgentContent: launchAgent.content,
      launchAgentSource: launchAgent.source,
      layoutContent: layout.content,
      layoutSource: layout.source,
      modSource,
    },
    ok: true,
  };
}

function resolveAssets(
  options: Readonly<{
    source: string | undefined;
    includeMod: boolean;
    includeLayout: boolean;
    includeLaunchAgent: boolean;
    environment: Environment;
    candidates?: readonly string[] | undefined;
  }>,
): AssetLookup {
  const explicit =
    options.source ??
    (options.environment.HERDR_COCKPIT_ASSETS_DIR === ""
      ? undefined
      : options.environment.HERDR_COCKPIT_ASSETS_DIR);
  if (explicit !== undefined) {
    return resolveExplicitAssets({
      environment: options.environment,
      includeLaunchAgent: options.includeLaunchAgent,
      includeLayout: options.includeLayout,
      includeMod: options.includeMod,
      source: explicit,
    });
  }
  return resolvePackagedAssets({
    candidates: options.candidates,
    includeLaunchAgent: options.includeLaunchAgent,
    includeLayout: options.includeLayout,
    includeMod: options.includeMod,
  });
}

export type { AssetLookup, ResolvedAssets };
export {
  LAUNCHAGENT_FILENAME,
  LAUNCHAGENT_LABEL,
  canonicalPath,
  defaultCandidateRoots,
  herdrAppHome,
  launchAgentPaths,
  resolveAssets,
};

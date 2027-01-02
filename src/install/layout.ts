import { basename, dirname, join, resolve } from "node:path";
import { mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { safeLstat, writeTextAtomic } from "./launchagent.ts";
import builtinLayout from "../../layouts/cockpit-usage.json" with { type: "text" };

const LAYOUT_FILENAME = "cockpit-usage.json";

type LayoutStatus = "created" | "updated" | "replaced_symlink" | "unchanged";

interface LayoutSyncReport {
  readonly destination: string;
  readonly source: string;
  readonly status: LayoutStatus;
}

type LayoutSyncResult =
  | { readonly ok: true; readonly report: LayoutSyncReport }
  | { readonly ok: false; readonly error: string };

type LayoutAssetResult =
  | {
      readonly ok: true;
      readonly content: string | null;
      readonly source: string | null;
    }
  | { readonly ok: false; readonly error: string };

function canonicalFilePath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function readOptionalLayout(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function isValidLayoutJson(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return false;
    }
    return (
      "id" in parsed &&
      typeof parsed.id === "string" &&
      "type" in parsed &&
      typeof parsed.type === "string"
    );
  } catch {
    return false;
  }
}

function homebrewOptShareRoot(
  execPath: string = process.execPath,
): string | null {
  const execDir = dirname(canonicalFilePath(execPath));
  if (basename(execDir) !== "bin") {
    return null;
  }
  const formulaDir = resolve(execDir, "..", "..");
  const cellarDir = resolve(formulaDir, "..");
  if (
    basename(formulaDir) !== "herdr-cockpit" ||
    basename(cellarDir) !== "Cellar"
  ) {
    return null;
  }
  return resolve(
    cellarDir,
    "..",
    "opt",
    "herdr-cockpit",
    "share",
    "herdr-cockpit",
  );
}

function findExplicitLayoutPath(
  root: string,
  allowDirectLayout: boolean,
): string | null {
  const nested = join(root, "layouts", LAYOUT_FILENAME);
  if (isRegularFile(nested)) {
    return nested;
  }
  if (!allowDirectLayout) {
    return null;
  }
  const directInDir = join(root, LAYOUT_FILENAME);
  if (isRegularFile(directInDir)) {
    return directInDir;
  }
  return isRegularFile(root) ? root : null;
}

function resolveExplicitLayout(
  resolvedRoot: string,
  includeLayout: boolean,
  allowDirectLayout: boolean,
): LayoutAssetResult {
  if (!includeLayout) {
    return { content: null, ok: true, source: null };
  }
  const layoutPath = findExplicitLayoutPath(resolvedRoot, allowDirectLayout);
  if (layoutPath === null) {
    return {
      error: `cockpit layout not found: ${join(resolvedRoot, "layouts", LAYOUT_FILENAME)}`,
      ok: false,
    };
  }
  const content = readOptionalLayout(layoutPath);
  if (content === null || !isValidLayoutJson(content)) {
    return {
      error: `invalid cockpit layout JSON: ${layoutPath}`,
      ok: false,
    };
  }
  return { content, ok: true, source: layoutPath };
}

function resolvePackagedLayout(
  roots: readonly string[],
  includeLayout: boolean,
): LayoutAssetResult {
  if (!includeLayout) {
    return { content: null, ok: true, source: null };
  }
  for (const root of roots) {
    const layoutPath = join(root, "layouts", LAYOUT_FILENAME);
    const content = readOptionalLayout(layoutPath);
    if (content !== null) {
      if (!isValidLayoutJson(content)) {
        return {
          error: `invalid packaged cockpit layout JSON: ${layoutPath}`,
          ok: false,
        };
      }
      return { content, ok: true, source: layoutPath };
    }
  }
  return { content: builtinLayout, ok: true, source: "builtin" };
}

type LayoutClassification =
  | { readonly ok: true; readonly status: LayoutStatus }
  | { readonly ok: false; readonly error: string };

function validateLayoutParents(
  destinationPath: string,
  appHome: string | undefined,
): string | null {
  const directories =
    appHome === undefined
      ? [resolve(dirname(destinationPath))]
      : [...new Set([resolve(appHome), resolve(dirname(destinationPath))])];
  for (const directory of directories) {
    const stat = safeLstat(directory);
    if (stat !== null && stat.isSymbolicLink()) {
      return `refusing to write layout through symlinked directory: ${directory}`;
    }
    if (stat !== null && !stat.isDirectory()) {
      return `layout directory is not a directory: ${directory}`;
    }
  }
  return null;
}

function classifyLayout(
  destinationPath: string,
  layoutContent: string,
  source: string,
): LayoutClassification {
  const stat = safeLstat(destinationPath);
  if (stat === null) {
    return { ok: true, status: "created" };
  }
  if (stat.isSymbolicLink()) {
    return { ok: true, status: "replaced_symlink" };
  }
  if (!stat.isFile()) {
    return {
      error: `layout destination is not a file: ${destinationPath}`,
      ok: false,
    };
  }
  if (
    source !== "builtin" &&
    canonicalFilePath(source) === canonicalFilePath(destinationPath)
  ) {
    return {
      error: `layout source and destination resolve to the same file: ${destinationPath}`,
      ok: false,
    };
  }
  const status =
    readFileSync(destinationPath, "utf8") === layoutContent
      ? "unchanged"
      : "updated";
  return { ok: true, status };
}

function syncLayoutFile(
  input: Readonly<{
    appHome?: string | undefined;
    layoutContent: string;
    source: string;
    destinationPath: string;
    dryRun: boolean;
  }>,
): LayoutSyncResult {
  if (!isValidLayoutJson(input.layoutContent)) {
    return {
      error: `invalid cockpit layout JSON: ${input.source}`,
      ok: false,
    };
  }
  const parentError = validateLayoutParents(
    input.destinationPath,
    input.appHome,
  );
  if (parentError !== null) {
    return { error: parentError, ok: false };
  }
  const classified = classifyLayout(
    input.destinationPath,
    input.layoutContent,
    input.source,
  );
  if (!classified.ok) {
    return classified;
  }
  if (!input.dryRun) {
    mkdirSync(dirname(input.destinationPath), { recursive: true });
    if (classified.status !== "unchanged") {
      writeTextAtomic(input.destinationPath, input.layoutContent);
    }
  }
  return {
    ok: true,
    report: {
      destination: input.destinationPath,
      source: input.source,
      status: classified.status,
    },
  };
}

export type {
  LayoutAssetResult,
  LayoutStatus,
  LayoutSyncReport,
  LayoutSyncResult,
};
export {
  LAYOUT_FILENAME,
  homebrewOptShareRoot,
  isValidLayoutJson,
  resolveExplicitLayout,
  resolvePackagedLayout,
  syncLayoutFile,
};

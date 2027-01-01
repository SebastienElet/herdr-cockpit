import { copyFileAtomic, safeLstat } from "./launchagent.ts";
import { dirname, join, relative } from "node:path";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { canonicalPath } from "./assets.ts";

const IGNORED_ENTRIES = new Set([".DS_Store", "node_modules"]);

interface ModSyncReport {
  readonly destination: string;
  readonly source: string;
  readonly replaced_symlink: boolean;
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly removed: readonly string[];
  readonly unchanged: readonly string[];
}

type ModSyncResult =
  | { readonly ok: true; readonly report: ModSyncReport }
  | { readonly ok: false; readonly error: string };

function collectFiles(root: string, current: string): readonly string[] {
  const entries = readdirSync(current, { withFileTypes: true })
    .filter((entry) => !IGNORED_ENTRIES.has(entry.name))
    .toSorted((left, right) => left.name.localeCompare(right.name));
  const collected: string[] = [];
  for (const entry of entries) {
    const full = join(current, entry.name);
    if (entry.isDirectory()) {
      collected.push(...collectFiles(root, full));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      collected.push(relative(root, full).replaceAll("\\", "/"));
    }
  }
  return collected;
}

function ensureRealDirectory(directory: string, dryRun: boolean): boolean {
  const stat = safeLstat(directory);
  if (stat === null) {
    if (!dryRun) {
      mkdirSync(directory, { recursive: true });
    }
    return false;
  }
  if (stat.isSymbolicLink()) {
    if (!dryRun) {
      unlinkSync(directory);
      mkdirSync(directory, { recursive: true });
    }
    return true;
  }
  return false;
}

function pruneStaleEntries(
  input: Readonly<{
    destinationRoot: string;
    current: string;
    expectedFiles: ReadonlySet<string>;
    dryRun: boolean;
  }>,
): { readonly hasChildren: boolean; readonly removed: readonly string[] } {
  let remaining = 0;
  const removed: string[] = [];
  for (const entry of readdirSync(input.current, { withFileTypes: true })) {
    const full = join(input.current, entry.name);
    const rel = relative(input.destinationRoot, full).replaceAll("\\", "/");
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const nested = pruneStaleEntries({ ...input, current: full });
      removed.push(...nested.removed);
      if (!nested.hasChildren && !input.dryRun) {
        rmSync(full, { force: true, recursive: true });
      }
      if (nested.hasChildren) {
        remaining += 1;
      }
    } else if (input.expectedFiles.has(rel)) {
      remaining += 1;
    } else {
      removed.push(rel);
      if (!input.dryRun) {
        rmSync(full, { force: true });
      }
    }
  }
  return { hasChildren: remaining > 0, removed };
}

function syncSingleFile(
  input: Readonly<{
    sourceFile: string;
    destinationFile: string;
    destinationWasSymlink: boolean;
    dryRun: boolean;
  }>,
): "created" | "updated" | "unchanged" {
  const destStat = input.destinationWasSymlink
    ? null
    : safeLstat(input.destinationFile);
  let outcome: "created" | "updated" | "unchanged" = "created";
  if (destStat !== null && destStat.isFile() && !destStat.isSymbolicLink()) {
    const sourceBuffer = readFileSync(input.sourceFile);
    const existingBuffer = readFileSync(input.destinationFile);
    if (sourceBuffer.equals(existingBuffer)) {
      return "unchanged";
    }
    outcome = "updated";
  } else if (destStat !== null && destStat.isSymbolicLink()) {
    outcome = "updated";
  }
  if (!input.dryRun) {
    ensureRealDirectory(dirname(input.destinationFile), false);
    copyFileAtomic(input.sourceFile, input.destinationFile);
  }
  return outcome;
}

function syncModFiles(
  input: Readonly<{
    sourceDir: string;
    destinationDir: string;
    files: readonly string[];
    replacedSymlink: boolean;
    dryRun: boolean;
  }>,
): {
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly unchanged: readonly string[];
} {
  const created: string[] = [];
  const updated: string[] = [];
  const unchanged: string[] = [];
  for (const rel of input.files) {
    const outcome = syncSingleFile({
      destinationFile: join(input.destinationDir, rel),
      destinationWasSymlink: input.replacedSymlink,
      dryRun: input.dryRun,
      sourceFile: join(input.sourceDir, rel),
    });
    if (outcome === "created") {
      created.push(rel);
    } else if (outcome === "updated") {
      updated.push(rel);
    } else {
      unchanged.push(rel);
    }
  }
  return { created, unchanged, updated };
}

function validateModSyncPaths(
  sourceDir: string,
  destinationDir: string,
): string | null {
  if (canonicalPath(sourceDir) === canonicalPath(destinationDir)) {
    return `source and destination resolve to the same directory: ${destinationDir}`;
  }
  const destStat = safeLstat(destinationDir);
  if (
    destStat !== null &&
    !destStat.isDirectory() &&
    !destStat.isSymbolicLink()
  ) {
    return `destination is not a directory: ${destinationDir}`;
  }
  return null;
}

function syncModDirectory(
  sourceDir: string,
  destinationDir: string,
  dryRun: boolean,
): ModSyncResult {
  const pathError = validateModSyncPaths(sourceDir, destinationDir);
  if (pathError !== null) {
    return { error: pathError, ok: false };
  }
  const existedAsDir = safeLstat(destinationDir)?.isDirectory() ?? false;
  const files = collectFiles(sourceDir, sourceDir);
  const replacedSymlink = ensureRealDirectory(destinationDir, dryRun);
  const synced = syncModFiles({
    destinationDir,
    dryRun,
    files,
    replacedSymlink,
    sourceDir,
  });
  const removed =
    !replacedSymlink && existedAsDir
      ? pruneStaleEntries({
          current: destinationDir,
          destinationRoot: destinationDir,
          dryRun,
          expectedFiles: new Set(files),
        }).removed.toSorted()
      : [];
  return {
    ok: true,
    report: {
      ...synced,
      destination: destinationDir,
      removed,
      replaced_symlink: replacedSymlink,
      source: sourceDir,
    },
  };
}

export type { ModSyncReport, ModSyncResult };
export { syncModDirectory };

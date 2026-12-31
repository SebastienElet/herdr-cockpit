import type { Environment } from "../paths.ts";
import { expandHome } from "../paths.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const FNV_OFFSET = 2_166_136_261;
const FNV_PRIME = 16_777_619;
const HEX_RADIX = 16;
const HASH_WIDTH = 8;
const SHORT_SHA = 8;
const PARENT_OFFSET = 2;
const DEFAULT_ROOT = "~/.herdr/worktrees";
const NON_SLUG = /[^\p{L}\p{M}\p{N}._-]+/gu;
const EDGE_DASH = /^-+|-+$/gu;
const TRAILING_SLASH = /\/+$/u;
const GIT_SUFFIX = "/.git";

interface RepoInfo {
  readonly main: string;
  readonly name: string;
}

interface Checkout {
  readonly path: string;
  readonly branch: string | null;
  readonly head: string;
  readonly main: boolean;
  readonly locked: boolean;
}

function slug(branch: string): string {
  const normalized = branch.normalize("NFC");
  const cleaned = normalized
    .replaceAll(NON_SLUG, "-")
    .replaceAll(EDGE_DASH, "");
  if (cleaned !== "") {
    return cleaned;
  }
  let hash = FNV_OFFSET;
  for (const char of normalized) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), FNV_PRIME);
  }
  const hex = (hash >>> 0).toString(HEX_RADIX).padStart(HASH_WIDTH, "0");
  return `branch-${hex}`;
}

function repoFromCommonDir(commonDir: string): RepoInfo {
  const trimmed = commonDir.replace(TRAILING_SLASH, "");
  const main = trimmed.endsWith(GIT_SUFFIX)
    ? trimmed.slice(0, -GIT_SUFFIX.length)
    : trimmed;
  const parts = main.split("/").filter((part) => part !== "");
  const last = parts.at(-1) ?? "";
  const name = last === ".bare" ? (parts.at(-PARENT_OFFSET) ?? last) : last;
  return { main, name };
}

function appHome(environment: Environment): string {
  if (
    environment.HERDR_APP_HOME !== undefined &&
    environment.HERDR_APP_HOME !== ""
  ) {
    return expandHome(environment.HERDR_APP_HOME, environment);
  }
  const configHome =
    environment.XDG_CONFIG_HOME ?? expandHome("~/.config", environment);
  return join(configHome, "herdr-app");
}

function configuredRoot(environment: Environment): string | null {
  try {
    const raw = readFileSync(
      join(appHome(environment), "settings.json"),
      "utf8",
    );
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("worktrees" in parsed)
    ) {
      return null;
    }
    const { worktrees } = parsed as Readonly<{ worktrees?: unknown }>;
    if (
      typeof worktrees !== "object" ||
      worktrees === null ||
      !("directory" in worktrees)
    ) {
      return null;
    }
    const { directory } = worktrees as Readonly<{ directory?: unknown }>;
    return typeof directory === "string" && directory.trim() !== ""
      ? directory.trim()
      : null;
  } catch {
    return null;
  }
}

function worktreeRoot(environment: Environment): string {
  const directory = configuredRoot(environment) ?? DEFAULT_ROOT;
  return expandHome(directory, environment).replace(TRAILING_SLASH, "");
}

function parseBlock(block: string, isFirst: boolean): Checkout | null {
  const lines = block.split("\n");
  const path = lines
    .find((line) => line.startsWith("worktree "))
    ?.slice("worktree ".length);
  if (
    path === undefined ||
    lines.some((line) => line === "bare" || line.startsWith("prunable"))
  ) {
    return null;
  }
  const head =
    lines.find((line) => line.startsWith("HEAD "))?.slice("HEAD ".length) ?? "";
  const branchRef = lines
    .find((line) => line.startsWith("branch "))
    ?.slice("branch ".length);
  return {
    branch:
      branchRef === undefined ? null : branchRef.replace(/^refs\/heads\//u, ""),
    head,
    locked: lines.some(
      (line) => line === "locked" || line.startsWith("locked "),
    ),
    main: isFirst,
    path,
  };
}

function parseWorktreeList(porcelain: string): Checkout[] {
  const checkouts: Checkout[] = [];
  for (const block of porcelain.trim().split(/\n\n+/u)) {
    const entry = parseBlock(block, checkouts.length === 0);
    if (entry !== null) {
      checkouts.push(entry);
    }
  }
  return checkouts;
}

function reviewSlug(number: number, sha: string): string {
  return slug(`pr-${number}-${sha.slice(0, SHORT_SHA)}`);
}

export type { Checkout, RepoInfo };
export { parseWorktreeList, repoFromCommonDir, reviewSlug, slug, worktreeRoot };

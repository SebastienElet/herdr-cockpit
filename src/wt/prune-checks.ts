import type { Checkout, RepoInfo } from "./convention.ts";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import { corePidAlive } from "../tick/core-socket.ts";
import { git } from "./git.ts";
import { join } from "node:path";
import { z } from "zod";

const HC_TIMEOUT_MS = 5000;

const SAFE_CACHES = new Set([
  "node_modules",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vite",
  "target",
  "dist",
  "build",
  "__pycache__",
  ".pytest_cache",
]);

interface WorktreeRow {
  readonly canonical_path: string;
  readonly repo: Repo;
  readonly work_key: string;
  readonly branch_or_sha: string;
  readonly created_at: string;
  readonly finished_at: string | null;
}

interface TerminalPaths {
  readonly ok: boolean;
  readonly paths: readonly string[];
  readonly error?: string | undefined;
}

interface SafetyInput {
  readonly row: WorktreeRow;
  readonly checkout: Checkout;
  readonly repoInfo: RepoInfo;
  readonly defaultBranch: string | null;
  readonly preserveIgnored: readonly string[];
  readonly confirmedPrSha: string | null;
  readonly terminals: TerminalPaths;
}

const lsSchema = z.object({
  terminals: z.array(
    z.object({
      address: z.string(),
      cwd: z.string().optional(),
      state: z.string(),
    }),
  ),
});

const getSchema = z.object({
  foreground: z
    .object({ cwd: z.string().nullable().optional() })
    .nullable()
    .optional(),
});

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function inside(child: string, dir: string): boolean {
  const normChild = canonical(child);
  const normDir = canonical(dir);
  return normChild === normDir || normChild.startsWith(`${normDir}/`);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function collectLivePaths(
  live: readonly {
    readonly address: string;
    readonly cwd?: string | undefined;
  }[],
  details: readonly Awaited<ReturnType<Io["runTool"]>>[],
): TerminalPaths {
  const paths: string[] = [];
  for (const [index, term] of live.entries()) {
    const detail = details[index];
    if (detail?.kind !== "ok") {
      return { error: `hc get ${term.address} failed`, ok: false, paths: [] };
    }
    const got = getSchema.safeParse(parseJson(detail.stdout));
    if (!got.success) {
      return {
        error: `hc get ${term.address} invalid JSON`,
        ok: false,
        paths: [],
      };
    }
    if (term.cwd !== undefined && term.cwd !== "") {
      paths.push(term.cwd);
    }
    const fg = got.data.foreground?.cwd;
    if (typeof fg === "string" && fg !== "") {
      paths.push(fg);
    }
  }
  return { ok: true, paths };
}

async function liveTerminalPaths(io: Io): Promise<TerminalPaths> {
  if (!corePidAlive(io.env)) {
    return { error: "herdr-core is not running", ok: false, paths: [] };
  }
  const listed = await io.runTool(["hc", "ls", "--json"], {
    timeoutMs: HC_TIMEOUT_MS,
  });
  if (listed.kind !== "ok") {
    return { error: "hc ls failed", ok: false, paths: [] };
  }
  const parsed = lsSchema.safeParse(parseJson(listed.stdout));
  if (!parsed.success) {
    return { error: "hc ls invalid JSON", ok: false, paths: [] };
  }
  const live = parsed.data.terminals.filter((term) => term.state === "live");
  const details = await Promise.all(
    live.map((term) =>
      io.runTool(["hc", "get", term.address, "--json"], {
        timeoutMs: HC_TIMEOUT_MS,
      }),
    ),
  );
  return collectLivePaths(live, details);
}

async function isCommitPublished(
  spec: Readonly<{
    repo: RepoInfo;
    headSha: string;
    confirmedPrSha: string | null;
  }>,
  io: Io,
): Promise<boolean> {
  const { confirmedPrSha, headSha, repo } = spec;
  if (confirmedPrSha !== null && headSha !== "") {
    if (headSha === confirmedPrSha) {
      return true;
    }
    const anc = await git(
      {
        args: ["merge-base", "--is-ancestor", headSha, confirmedPrSha],
        cwd: repo.main,
      },
      io,
    );
    if (anc.ok) {
      return true;
    }
  }
  const remote = await git(
    { args: ["branch", "-r", "--contains", headSha], cwd: repo.main },
    io,
  );
  return remote.ok && remote.out.trim() !== "";
}

async function isGitOpInProgress(
  worktreePath: string,
  io: Io,
): Promise<boolean> {
  const gitDir = await git(
    { args: ["rev-parse", "--absolute-git-dir"], cwd: worktreePath },
    io,
  );
  if (!gitDir.ok) {
    return true;
  }
  const markers = [
    "rebase-merge",
    "rebase-apply",
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "BISECT_LOG",
  ];
  return markers.some((marker) => existsSync(join(gitDir.out, marker)));
}

async function listSafeCaches(
  worktreePath: string,
  preserveIgnored: readonly string[],
  io: Io,
): Promise<string[]> {
  const preserved = new Set(
    preserveIgnored.map((item) => item.replace(/\/+$/u, "")),
  );
  let names: string[] = [];
  try {
    names = readdirSync(worktreePath).filter(
      (name) => SAFE_CACHES.has(name) && !preserved.has(name),
    );
  } catch {
    return [];
  }
  const ignored: string[] = [];
  for (const name of names) {
    const checked = await git(
      { args: ["check-ignore", "--quiet", "--", name], cwd: worktreePath },
      io,
    );
    if (checked.ok) {
      ignored.push(name);
    }
  }
  return ignored;
}

function checkStaticGuards(input: SafetyInput): string | null {
  const { checkout, defaultBranch, preserveIgnored, row, terminals } = input;
  if (checkout.main) {
    return "main checkout is protected";
  }
  if (defaultBranch !== null && checkout.branch === defaultBranch) {
    return `default branch ${defaultBranch} is protected`;
  }
  if (checkout.locked) {
    return "worktree is locked";
  }
  if (!terminals.ok) {
    return `hc unavailable: ${terminals.error ?? "unknown"}`;
  }
  if (terminals.paths.some((dir) => inside(dir, row.canonical_path))) {
    return "live hc terminal is inside worktree";
  }
  const kept = preserveIgnored.find((rel) =>
    existsSync(join(row.canonical_path, rel)),
  );
  if (kept !== undefined) {
    return `preserve_ignored file present: ${kept}`;
  }
  if (existsSync(join(row.canonical_path, ".gitmodules"))) {
    return "worktree contains submodules";
  }
  return null;
}

async function checkSafety(input: SafetyInput, io: Io): Promise<string | null> {
  const staticFailure = checkStaticGuards(input);
  if (staticFailure !== null) {
    return staticFailure;
  }
  const { checkout, confirmedPrSha, repoInfo, row } = input;
  if (await isGitOpInProgress(row.canonical_path, io)) {
    return "git operation in progress";
  }
  const status = await git(
    {
      args: [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "status",
        "--porcelain",
      ],
      cwd: row.canonical_path,
    },
    io,
  );
  if (!status.ok || status.out !== "") {
    return "worktree has uncommitted changes";
  }
  const published = await isCommitPublished(
    { confirmedPrSha, headSha: checkout.head, repo: repoInfo },
    io,
  );
  return published
    ? null
    : "unpushed commits (not reachable from remote or merged PR)";
}

export type { SafetyInput, TerminalPaths, WorktreeRow };
export {
  SAFE_CACHES,
  canonical,
  checkSafety,
  inside,
  listSafeCaches,
  liveTerminalPaths,
};

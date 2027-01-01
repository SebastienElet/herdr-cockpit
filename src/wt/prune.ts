import type { Checkout, RepoInfo } from "./convention.ts";
import {
  canonical,
  checkSafety,
  inside,
  listSafeCaches,
  liveTerminalPaths,
} from "./prune-checks.ts";
import {
  deletePruneFailure,
  purgeMissingRepoPruneFailures,
  recordPruneFailure,
} from "./prune-store.ts";
import { git, listCheckouts, resolveRepo } from "./git.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import type { WorktreeRow } from "./prune-checks.ts";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { timestamp } from "../contracts.ts";
import { withLock } from "../lock.ts";

const GRACE_MS = 1_800_000;
const GIT_REMOVE_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_SECONDS = 10;

interface PruneContext {
  readonly database: Database;
  readonly repo: Repo;
  readonly checkout: string;
  readonly preserveIgnored: readonly string[];
  readonly dryRun: boolean;
  readonly graceMs?: number | undefined;
  readonly lockPath?: string | undefined;
  readonly io: Io;
}

interface PruneEntry {
  readonly path: string;
  readonly repo: Repo;
  readonly work_key: string;
  readonly action: "removed" | "would_remove" | "kept" | "failed";
  readonly reason: string;
  readonly caches_cleaned: readonly string[];
}

interface PruneCandidate {
  readonly row: WorktreeRow;
  readonly checkout: Checkout;
  readonly confirmedPrSha: string | null;
}

interface RepoPruneEnv {
  readonly context: PruneContext;
  readonly repoInfo: RepoInfo;
  readonly defaultBranch: string | null;
}

async function defaultBranchName(
  repo: RepoInfo,
  io: Io,
): Promise<string | null> {
  const ref = await git(
    {
      args: ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
      cwd: repo.main,
    },
    io,
  );
  if (ref.ok && ref.out.startsWith("refs/remotes/origin/")) {
    return ref.out.slice("refs/remotes/origin/".length);
  }
  return null;
}

function makeEntry(
  row: WorktreeRow,
  action: PruneEntry["action"],
  detail: Readonly<{ reason: string; caches?: readonly string[] }>,
): PruneEntry {
  return {
    action,
    caches_cleaned: detail.caches ?? [],
    path: row.canonical_path,
    reason: detail.reason,
    repo: row.repo,
    work_key: row.work_key,
  };
}

function failRemoval(
  context: PruneContext,
  row: WorktreeRow,
  detail: Readonly<{ reason: string; caches?: readonly string[] }>,
): PruneEntry {
  recordPruneFailure(context.database, {
    canonicalPath: row.canonical_path,
    failedAt: timestamp(context.io.now()),
    reason: detail.reason,
    repo: row.repo,
    workKey: row.work_key,
  });
  return makeEntry(row, "failed", detail);
}

function cleanCaches(
  worktreePath: string,
  caches: readonly string[],
): string | null {
  try {
    for (const name of caches) {
      rmSync(join(worktreePath, name), { force: true, recursive: true });
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function deleteWorktreeRecords(
  database: Database,
  canonicalPath: string,
): void {
  database
    .transaction(() => {
      database
        .query("DELETE FROM worktrees WHERE canonical_path = ?")
        .run(canonicalPath);
      deletePruneFailure(database, canonicalPath);
    })
    .immediate();
}

async function performRemoval(
  row: WorktreeRow,
  caches: readonly string[],
  env: RepoPruneEnv,
): Promise<PruneEntry> {
  const { context, repoInfo } = env;
  const recheck = await liveTerminalPaths(context.io);
  if (
    !recheck.ok ||
    recheck.paths.some((dir) => inside(dir, row.canonical_path))
  ) {
    return makeEntry(row, "kept", {
      reason: "terminal appeared or hc unavailable before remove",
    });
  }
  const cacheError = cleanCaches(row.canonical_path, caches);
  if (cacheError !== null) {
    return failRemoval(context, row, { caches, reason: cacheError });
  }
  const removed = await git(
    {
      args: ["worktree", "remove", "--", row.canonical_path],
      cwd: repoInfo.main,
      timeoutMs: GIT_REMOVE_TIMEOUT_MS,
    },
    context.io,
  );
  if (!removed.ok) {
    return failRemoval(context, row, { caches, reason: removed.err });
  }
  deleteWorktreeRecords(context.database, row.canonical_path);
  return makeEntry(row, "removed", { caches, reason: "pruned" });
}

function removeWorktree(
  row: WorktreeRow,
  caches: readonly string[],
  env: RepoPruneEnv,
): Promise<PruneEntry> {
  const { lockPath } = env.context;
  return lockPath === undefined
    ? performRemoval(row, caches, env)
    : withLock(lockPath, LOCK_TIMEOUT_SECONDS, () =>
        performRemoval(row, caches, env),
      );
}

async function pruneOne(
  candidate: PruneCandidate,
  env: RepoPruneEnv,
): Promise<PruneEntry> {
  const { context, defaultBranch, repoInfo } = env;
  const { checkout, confirmedPrSha, row } = candidate;
  const terminals = await liveTerminalPaths(context.io);
  const unsafe = await checkSafety(
    {
      checkout,
      confirmedPrSha,
      defaultBranch,
      preserveIgnored: context.preserveIgnored,
      repoInfo,
      row,
      terminals,
    },
    context.io,
  );
  if (unsafe !== null) {
    return makeEntry(row, "kept", { reason: unsafe });
  }
  const caches = await listSafeCaches(
    row.canonical_path,
    context.preserveIgnored,
    context.io,
  );
  if (context.dryRun) {
    return makeEntry(row, "would_remove", {
      caches,
      reason: "eligible for automatic prune",
    });
  }
  return removeWorktree(row, caches, env);
}

function isGraceElapsed(
  finishedAt: string | null,
  nowMs: number,
  graceMs: number,
): boolean {
  if (finishedAt === null) {
    return false;
  }
  const parsed = Date.parse(finishedAt);
  return !Number.isNaN(parsed) && nowMs - parsed >= graceMs;
}

async function pruneEligibleRows(
  env: RepoPruneEnv,
  checkouts: readonly Checkout[],
  confirmedPrShas: ReadonlyMap<string, string>,
): Promise<PruneEntry[]> {
  const { context } = env;
  const rows = context.database
    .query<WorktreeRow, [string]>(
      "SELECT canonical_path, repo, work_key, branch_or_sha, created_at, finished_at FROM worktrees WHERE repo = ? ORDER BY created_at ASC",
    )
    .all(context.repo);
  const nowMs = context.io.now().getTime();
  const graceMs = context.graceMs ?? GRACE_MS;
  const results: PruneEntry[] = [];
  for (const row of rows.filter((item) =>
    isGraceElapsed(item.finished_at, nowMs, graceMs),
  )) {
    const checkout = checkouts.find(
      (item) => canonical(item.path) === canonical(row.canonical_path),
    );
    if (checkout === undefined) {
      if (!context.dryRun) {
        deleteWorktreeRecords(context.database, row.canonical_path);
      }
    } else {
      results.push(
        await pruneOne(
          {
            checkout,
            confirmedPrSha: confirmedPrShas.get(row.work_key) ?? null,
            row,
          },
          env,
        ),
      );
    }
  }
  return results;
}

async function pruneRepoWorktrees(
  context: PruneContext,
  confirmedPrShas: ReadonlyMap<string, string>,
): Promise<readonly PruneEntry[]> {
  const repoInfo = await resolveRepo(context.checkout, context.io);
  if (typeof repoInfo === "string") {
    return [];
  }
  const checkouts = await listCheckouts(repoInfo, context.io);
  if (typeof checkouts === "string") {
    return [];
  }
  if (!context.dryRun) {
    purgeMissingRepoPruneFailures(
      context.database,
      context.repo,
      new Set(checkouts.map((item) => canonical(item.path))),
    );
  }
  const defaultBranch = await defaultBranchName(repoInfo, context.io);
  return pruneEligibleRows(
    { context, defaultBranch, repoInfo },
    checkouts,
    confirmedPrShas,
  );
}

export type { PruneContext, PruneEntry };
export { GRACE_MS, pruneRepoWorktrees };

import type { Checkout, RepoInfo } from "./convention.ts";
import type { Repo, Timestamp } from "../contracts.ts";
import {
  canonical,
  checkSafety,
  inside,
  listSafeCaches,
  liveTerminalPaths,
} from "./prune-checks.ts";
import { defaultBranchName, git, listCheckouts, resolveRepo } from "./git.ts";
import {
  deleteWorktreeRecords,
  listRepoWorktrees,
  purgeMissingRepoPruneFailures,
  recordPruneFailure,
} from "./prune-store.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { WorktreeRow } from "./prune-checks.ts";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { timestamp } from "../contracts.ts";
import { withLock } from "../lock.ts";

const GRACE_MS = 1_800_000;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
const GIT_REMOVE_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_SECONDS = 10;

interface ConfirmedPr {
  readonly headSha: string;
  readonly finishedAt: Timestamp;
}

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
  readonly nowMs: number;
  readonly graceMs: number;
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

function formatRemaining(remainingMs: number): string {
  if (remainingMs >= MS_PER_MINUTE) {
    return `${Math.ceil(remainingMs / MS_PER_MINUTE)}m`;
  }
  return `${Math.max(1, Math.ceil(remainingMs / MS_PER_SECOND))}s`;
}

function gracePendingReason(
  finishedAt: string,
  nowMs: number,
  graceMs: number,
): string | null {
  const parsed = Date.parse(finishedAt);
  if (Number.isNaN(parsed)) {
    return "invalid finished_at timestamp";
  }
  const elapsed = nowMs - parsed;
  if (elapsed >= graceMs) {
    return null;
  }
  return `grace period not elapsed (${formatRemaining(graceMs - elapsed)} remaining)`;
}

function evaluateRow(
  input: Readonly<{
    row: WorktreeRow;
    confirmed: ConfirmedPr | undefined;
    checkouts: readonly Checkout[];
    env: RepoPruneEnv;
  }>,
): Promise<PruneEntry | null> {
  const { checkouts, confirmed, env, row } = input;
  const effectiveFinishedAt = row.finished_at ?? confirmed?.finishedAt ?? null;
  if (effectiveFinishedAt === null) {
    return Promise.resolve(null);
  }
  const gracePending = gracePendingReason(
    effectiveFinishedAt,
    env.nowMs,
    env.graceMs,
  );
  const checkout = checkouts.find(
    (item) => canonical(item.path) === canonical(row.canonical_path),
  );
  if (checkout === undefined) {
    if (!env.context.dryRun && gracePending === null) {
      deleteWorktreeRecords(env.context.database, row.canonical_path);
    }
    return Promise.resolve(null);
  }
  if (gracePending !== null) {
    return Promise.resolve(makeEntry(row, "kept", { reason: gracePending }));
  }
  return pruneOne(
    { checkout, confirmedPrSha: confirmed?.headSha ?? null, row },
    env,
  );
}

async function pruneRepoWorktrees(
  context: PruneContext,
  confirmedPrs: ReadonlyMap<string, ConfirmedPr>,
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
  const env: RepoPruneEnv = {
    context,
    defaultBranch: await defaultBranchName(repoInfo, context.io),
    graceMs: context.graceMs ?? GRACE_MS,
    nowMs: context.io.now().getTime(),
    repoInfo,
  };
  const results: PruneEntry[] = [];
  for (const row of listRepoWorktrees(context.database, context.repo)) {
    const entry = await evaluateRow({
      checkouts,
      confirmed:
        confirmedPrs.get(row.canonical_path) ?? confirmedPrs.get(row.work_key),
      env,
      row,
    });
    if (entry !== null) {
      results.push(entry);
    }
  }
  return results;
}

export type { ConfirmedPr, PruneContext, PruneEntry };
export { GRACE_MS, pruneRepoWorktrees };

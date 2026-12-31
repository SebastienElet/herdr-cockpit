import type { Checkout, RepoInfo } from "./convention.ts";
import {
  canonical,
  checkSafety,
  inside,
  listSafeCaches,
  liveTerminalPaths,
} from "./prune-checks.ts";
import { git, listCheckouts, resolveRepo } from "./git.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import type { WorktreeRow } from "./prune-checks.ts";
import { join } from "node:path";
import { openRegistry } from "../registry.ts";
import { rmSync } from "node:fs";

const GRACE_MS = 1_800_000;
const GIT_REMOVE_TIMEOUT_MS = 30_000;

interface PruneContext {
  readonly database: Database;
  readonly repo: Repo;
  readonly checkout: string;
  readonly preserveIgnored: readonly string[];
  readonly dryRun: boolean;
  readonly graceMs?: number | undefined;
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

async function removeWorktree(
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
  for (const name of caches) {
    rmSync(join(row.canonical_path, name), { force: true, recursive: true });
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
    return makeEntry(row, "failed", { caches, reason: removed.err });
  }
  context.database
    .query("DELETE FROM worktrees WHERE canonical_path = ?")
    .run(row.canonical_path);
  return makeEntry(row, "removed", { caches, reason: "pruned" });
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
  const caches = listSafeCaches(row.canonical_path, context.preserveIgnored);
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
  const defaultBranch = await defaultBranchName(repoInfo, context.io);
  const rows = context.database
    .query<WorktreeRow, [string]>(
      "SELECT canonical_path, repo, work_key, branch_or_sha, created_at, finished_at FROM worktrees WHERE repo = ? ORDER BY created_at ASC",
    )
    .all(context.repo);
  const nowMs = context.io.now().getTime();
  const graceMs = context.graceMs ?? GRACE_MS;
  const env: RepoPruneEnv = { context, defaultBranch, repoInfo };
  const results: PruneEntry[] = [];
  for (const row of rows.filter((item) =>
    isGraceElapsed(item.finished_at, nowMs, graceMs),
  )) {
    const checkout = checkouts.find(
      (item) => canonical(item.path) === canonical(row.canonical_path),
    );
    if (checkout === undefined) {
      if (!context.dryRun) {
        context.database
          .query("DELETE FROM worktrees WHERE canonical_path = ?")
          .run(row.canonical_path);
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

interface PruneTargetConfig {
  readonly checkout: string;
  readonly preserve_ignored: readonly string[];
}

interface PruneRunOptions {
  readonly registryPath: string;
  readonly dryRun: boolean;
  readonly io: Io;
}

async function runPruneForTargets(
  targets: readonly (readonly [Repo, PruneTargetConfig])[],
  options: PruneRunOptions,
): Promise<{
  readonly items: readonly PruneEntry[];
  readonly errors: readonly {
    readonly code: string;
    readonly message: string;
    readonly source: string;
  }[];
}> {
  const database = openRegistry(options.registryPath);
  const items: PruneEntry[] = [];
  const errors: { code: string; message: string; source: string }[] = [];
  try {
    for (const [repo, repoConfig] of targets) {
      const entries = await pruneRepoWorktrees(
        {
          checkout: repoConfig.checkout,
          database,
          dryRun: options.dryRun,
          io: options.io,
          preserveIgnored: repoConfig.preserve_ignored,
          repo,
        },
        new Map(),
      );
      items.push(...entries);
      for (const entry of entries) {
        if (entry.action === "failed") {
          errors.push({
            code: "source",
            message: `${entry.path}: ${entry.reason}`,
            source: `wt:${repo}`,
          });
        }
      }
    }
  } finally {
    database.close();
  }
  return { errors, items };
}

export type { PruneContext, PruneEntry };
export { GRACE_MS, pruneRepoWorktrees, runPruneForTargets };

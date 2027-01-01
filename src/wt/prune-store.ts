import type { Repo, Timestamp } from "../contracts.ts";
import { type WorktreeRow, canonical } from "./prune-checks.ts";
import { listCheckouts, resolveRepo } from "./git.ts";
import { parseRepo, parseTimestamp } from "../contracts.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import { openRegistry } from "../registry.ts";
import { withLock } from "../lock.ts";

const MAX_PRUNE_FAILURES = 100;
const MAX_STORED_REASON_LEN = 2000;
const LOCK_TIMEOUT_SECONDS = 10;

interface PruneFailureRow {
  readonly canonical_path: string;
  readonly repo: Repo;
  readonly work_key: string;
  readonly reason: string;
  readonly failed_at: Timestamp;
  readonly dismissed_fingerprint?: string | null | undefined;
}

interface RawPruneFailureRow {
  readonly canonical_path: string;
  readonly repo: string;
  readonly work_key: string;
  readonly reason: string;
  readonly failed_at: string;
  readonly dismissed_fingerprint: string | null;
}

interface RecordPruneFailureInput {
  readonly canonicalPath: string;
  readonly repo: Repo;
  readonly workKey: string;
  readonly reason: string;
  readonly failedAt: Timestamp;
}

interface CheckoutSource {
  readonly checkout: string;
}

function normalizeStoredReason(reason: string): string {
  const cleaned = reason.replaceAll(/\s+/gu, " ").trim();
  if (cleaned === "") {
    return "git worktree remove failed";
  }
  return cleaned.slice(0, MAX_STORED_REASON_LEN);
}

function recordPruneFailure(
  database: Database,
  entry: RecordPruneFailureInput,
): void {
  database
    .query(
      "INSERT INTO prune_failures (canonical_path, repo, work_key, reason, failed_at, dismissed_fingerprint) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (canonical_path) DO UPDATE SET repo = excluded.repo, work_key = excluded.work_key, reason = excluded.reason, failed_at = excluded.failed_at",
    )
    .run(
      canonical(entry.canonicalPath),
      entry.repo,
      entry.workKey,
      normalizeStoredReason(entry.reason),
      entry.failedAt,
    );
}

function deletePruneFailure(database: Database, canonicalPath: string): void {
  database
    .query("DELETE FROM prune_failures WHERE canonical_path = ?")
    .run(canonicalPath);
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

function listRepoWorktrees(database: Database, repo: Repo): WorktreeRow[] {
  return database
    .query<WorktreeRow, [string]>(
      "SELECT canonical_path, repo, work_key, branch_or_sha, created_at, finished_at FROM worktrees WHERE repo = ? ORDER BY created_at ASC",
    )
    .all(repo);
}

function parsePruneFailureRow(
  item: RawPruneFailureRow,
): PruneFailureRow | null {
  const repo = parseRepo(item.repo);
  const failedAt = parseTimestamp(item.failed_at);
  if (repo === null || failedAt === null) {
    return null;
  }
  return {
    canonical_path: item.canonical_path,
    dismissed_fingerprint: item.dismissed_fingerprint,
    failed_at: failedAt,
    reason: item.reason,
    repo,
    work_key: item.work_key,
  };
}

function listPruneFailures(
  database: Database,
  limit = MAX_PRUNE_FAILURES,
): PruneFailureRow[] {
  const raw = database
    .query<RawPruneFailureRow, [number]>(
      "SELECT canonical_path, repo, work_key, reason, failed_at, dismissed_fingerprint FROM prune_failures ORDER BY (dismissed_fingerprint IS NOT NULL) ASC, failed_at DESC LIMIT ?",
    )
    .all(limit);
  return raw
    .map((item) => parsePruneFailureRow(item))
    .filter((row): row is PruneFailureRow => row !== null);
}

function purgeMissingRepoPruneFailures(
  database: Database,
  repo: Repo,
  liveCheckoutPaths: ReadonlySet<string>,
): number {
  const stored = database
    .query<{ canonical_path: string }, [string]>(
      "SELECT canonical_path FROM prune_failures WHERE repo = ?",
    )
    .all(repo);
  let removed = 0;
  for (const row of stored) {
    if (!liveCheckoutPaths.has(canonical(row.canonical_path))) {
      deletePruneFailure(database, row.canonical_path);
      removed += 1;
    }
  }
  return removed;
}

function groupByRepo(
  failures: readonly PruneFailureRow[],
): Map<Repo, PruneFailureRow[]> {
  const grouped = new Map<Repo, PruneFailureRow[]>();
  for (const failure of failures) {
    const existing = grouped.get(failure.repo);
    if (existing === undefined) {
      grouped.set(failure.repo, [failure]);
    } else {
      existing.push(failure);
    }
  }
  return grouped;
}

async function livePathsForRepo(
  checkout: string,
  io: Io,
): Promise<ReadonlySet<string> | null> {
  const repoInfo = await resolveRepo(checkout, io);
  if (typeof repoInfo === "string") {
    return null;
  }
  const checkouts = await listCheckouts(repoInfo, io);
  if (typeof checkouts === "string") {
    return null;
  }
  return new Set(checkouts.map((item) => canonical(item.path)));
}

async function partitionLivePruneFailures(
  failures: readonly PruneFailureRow[],
  repos: ReadonlyMap<Repo, CheckoutSource>,
  io: Io,
): Promise<{
  readonly active: readonly PruneFailureRow[];
  readonly stale: readonly PruneFailureRow[];
}> {
  if (failures.length === 0) {
    return { active: [], stale: [] };
  }
  const active: PruneFailureRow[] = [];
  const stale: PruneFailureRow[] = [];
  for (const [repo, items] of groupByRepo(failures)) {
    const repoConfig = repos.get(repo);
    const livePaths =
      repoConfig === undefined
        ? null
        : await livePathsForRepo(repoConfig.checkout, io);
    for (const item of items) {
      if (livePaths === null || livePaths.has(canonical(item.canonical_path))) {
        active.push(item);
      } else {
        stale.push(item);
      }
    }
  }
  return { active, stale };
}

function purgeStalePruneFailures(
  paths: Readonly<{ registry: string; lock: string }>,
  stale: readonly PruneFailureRow[],
): Promise<number> {
  if (stale.length === 0) {
    return Promise.resolve(0);
  }
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      let deleted = 0;
      database
        .transaction(() => {
          const stmt = database.query(
            "DELETE FROM prune_failures WHERE canonical_path = ? AND failed_at = ?",
          );
          for (const item of stale) {
            deleted += stmt.run(item.canonical_path, item.failed_at).changes;
          }
        })
        .immediate();
      return deleted;
    } finally {
      database.close();
    }
  });
}

export type { PruneFailureRow, RecordPruneFailureInput };
export {
  MAX_PRUNE_FAILURES,
  deletePruneFailure,
  deleteWorktreeRecords,
  listPruneFailures,
  listRepoWorktrees,
  partitionLivePruneFailures,
  purgeMissingRepoPruneFailures,
  purgeStalePruneFailures,
  recordPruneFailure,
};

import type { ConfirmedPr, PruneEntry } from "./prune.ts";
import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import { appendActivity, parseActivityWorkId } from "../tick/activity.ts";
import { openRegistry, openRegistryReadOnly } from "../registry.ts";
import {
  parseSha,
  parseTimestamp,
  pullRequestFinishedAt,
} from "../contracts.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { PullRequestRef } from "../reviews/index.ts";
import type { RepoConfig } from "../config.ts";
import type { WorktreeRow } from "./prune-checks.ts";
import { getPullRequest } from "../reviews/index.ts";
import { pruneRepoWorktrees } from "./prune.ts";
import { readRunResult } from "../tick/runs.ts";

const PR_NUM_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

type PullRequestLookup = (
  target: PullRequestRef,
  io: Io,
) => Promise<Envelope<PullRequestItem>>;

interface PruneRunError {
  readonly code: string;
  readonly message: string;
  readonly source: string;
}

interface PruneRunOptions {
  readonly registryPath: string;
  readonly stateDirectory: string;
  readonly lockPath: string;
  readonly dryRun: boolean;
  readonly io: Io;
  readonly getPullRequest?: PullRequestLookup | undefined;
}

function prNumberFor(
  database: Database,
  row: WorktreeRow,
  options: Readonly<{ stateDirectory: string; singleWorktree: boolean }>,
): number | null {
  const direct = Number(PR_NUM_RE.exec(row.work_key)?.groups?.num ?? "0");
  if (Number.isInteger(direct) && direct >= 1) {
    return direct;
  }
  const runs = database
    .query<{ run_id: string }, [string]>(
      "SELECT run_id FROM runs WHERE work_key = ? ORDER BY attempt DESC LIMIT 5",
    )
    .all(row.work_key);
  let latestPrNumber: number | null = null;
  for (const [index, run] of runs.entries()) {
    const res = readRunResult(options.stateDirectory, run.run_id);
    if (res.kind === "valid" && res.value.pr !== null) {
      if (res.value.branch === row.branch_or_sha) {
        return res.value.pr.number;
      }
      if (index === 0) {
        latestPrNumber = res.value.pr.number;
      }
    }
  }
  return options.singleWorktree ? latestPrNumber : null;
}

function confirmWorktreePr(
  input: Readonly<{
    database: Database;
    dryRun: boolean;
    now: Date;
    pr: PullRequestItem;
    row: WorktreeRow;
  }>,
): ConfirmedPr | null {
  const { database, dryRun, now, pr, row } = input;
  const finishedAt = pullRequestFinishedAt(pr, now);
  if (finishedAt !== null) {
    if (row.finished_at === null && !dryRun) {
      database
        .query(
          "UPDATE worktrees SET finished_at = ? WHERE canonical_path = ? AND finished_at IS NULL",
        )
        .run(finishedAt, row.canonical_path);
    }
    return { finishedAt, headSha: pr.head_sha };
  }
  if (row.finished_at === null) {
    return null;
  }
  const stamped = parseTimestamp(row.finished_at);
  return stamped === null
    ? null
    : { finishedAt: stamped, headSha: pr.head_sha };
}

async function resolveConfirmedPrs(
  input: Readonly<{
    database: Database;
    repo: Repo;
    config: RepoConfig;
    stateDirectory: string;
    dryRun: boolean;
    getPullRequest?: PullRequestLookup | undefined;
  }>,
  io: Io,
): Promise<Map<string, ConfirmedPr>> {
  const { config, database, dryRun, repo, stateDirectory } = input;
  const lookupPullRequest = input.getPullRequest ?? getPullRequest;
  const rows = database
    .query<WorktreeRow, [string]>(
      "SELECT canonical_path, repo, work_key, branch_or_sha, created_at, finished_at FROM worktrees WHERE repo = ?",
    )
    .all(repo);
  const workKeyCounts = new Map<string, number>();
  for (const row of rows) {
    workKeyCounts.set(row.work_key, (workKeyCounts.get(row.work_key) ?? 0) + 1);
  }
  const confirmed = new Map<string, ConfirmedPr>();
  for (const row of rows) {
    const number = prNumberFor(database, row, {
      singleWorktree: (workKeyCounts.get(row.work_key) ?? 0) === 1,
      stateDirectory,
    });
    if (number !== null) {
      const env = await lookupPullRequest({ config, number, repo }, io);
      const [pr] = env.items;
      const entry =
        pr === undefined
          ? null
          : confirmWorktreePr({ database, dryRun, now: io.now(), pr, row });
      if (entry !== null) {
        confirmed.set(row.canonical_path, entry);
      }
    }
  }
  return confirmed;
}

function readWorktreeRefs(
  database: Database,
  repo: Repo,
): ReadonlyMap<string, string> {
  const rows = database
    .query<{ canonical_path: string; branch_or_sha: string }, [string]>(
      "SELECT canonical_path, branch_or_sha FROM worktrees WHERE repo = ?",
    )
    .all(repo);
  return new Map(rows.map((row) => [row.canonical_path, row.branch_or_sha]));
}

function recordPruneActivity(
  entries: readonly PruneEntry[],
  refs: ReadonlyMap<string, string>,
  options: PruneRunOptions,
): void {
  if (options.dryRun) {
    return;
  }
  const now = options.io.now();
  for (const entry of entries) {
    const workId =
      entry.action === "removed" || entry.action === "failed"
        ? parseActivityWorkId(entry.work_key)
        : null;
    if (workId !== null) {
      const ref = refs.get(entry.path);
      const sha = ref === undefined ? null : parseSha(ref);
      const branch = sha === null ? (ref ?? null) : null;
      appendActivity(
        options.stateDirectory,
        {
          branch,
          detail: entry.action === "failed" ? entry.reason : null,
          event: entry.action === "removed" ? "auto_pruned" : "prune_failed",
          reason:
            entry.action === "removed"
              ? "worktree_removed"
              : "worktree_prune_failed",
          repo: entry.repo,
          run_id: null,
          sha,
          work_id: workId,
        },
        now,
      );
    }
  }
}

async function pruneSingleRepo(
  repo: Repo,
  config: RepoConfig,
  context: Readonly<{ database: Database; options: PruneRunOptions }>,
): Promise<readonly PruneEntry[]> {
  const { database, options } = context;
  const refs = options.dryRun
    ? new Map<string, string>()
    : readWorktreeRefs(database, repo);
  const confirmed = await resolveConfirmedPrs(
    {
      config,
      database,
      dryRun: options.dryRun,
      getPullRequest: options.getPullRequest,
      repo,
      stateDirectory: options.stateDirectory,
    },
    options.io,
  );
  const entries = await pruneRepoWorktrees(
    {
      checkout: config.checkout,
      database,
      dryRun: options.dryRun,
      io: options.io,
      lockPath: options.lockPath,
      preserveIgnored: config.preserve_ignored,
      repo,
    },
    confirmed,
  );
  recordPruneActivity(entries, refs, options);
  return entries;
}

async function pruneTargetSafely(
  repo: Repo,
  config: RepoConfig,
  context: Readonly<{ database: Database; options: PruneRunOptions }>,
): Promise<{
  readonly items: readonly PruneEntry[];
  readonly errors: readonly PruneRunError[];
}> {
  try {
    const entries = await pruneSingleRepo(repo, config, context);
    const errors: PruneRunError[] = entries
      .filter((entry) => entry.action === "failed")
      .map((entry) => ({
        code: "source",
        message: `${entry.path}: ${entry.reason}`,
        source: `wt:${repo}`,
      }));
    return { errors, items: entries };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      errors: [{ code: "source", message, source: `wt:${repo}` }],
      items: [],
    };
  }
}

async function runPruneForTargets(
  targets: readonly (readonly [Repo, RepoConfig])[],
  options: PruneRunOptions,
): Promise<{
  readonly items: readonly PruneEntry[];
  readonly errors: readonly PruneRunError[];
}> {
  const database = options.dryRun
    ? openRegistryReadOnly(options.registryPath)
    : openRegistry(options.registryPath);
  if (database === null) {
    return { errors: [], items: [] };
  }
  const items: PruneEntry[] = [];
  const errors: PruneRunError[] = [];
  try {
    for (const [repo, config] of targets) {
      const result = await pruneTargetSafely(repo, config, {
        database,
        options,
      });
      items.push(...result.items);
      errors.push(...result.errors);
    }
  } finally {
    database.close();
  }
  return { errors, items };
}

export type { PruneRunError, PruneRunOptions, PullRequestLookup };
export { resolveConfirmedPrs, runPruneForTargets };

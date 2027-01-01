import type { ConfirmedPr, PruneEntry } from "./prune.ts";
import { openRegistry, openRegistryReadOnly } from "../registry.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import type { RepoConfig } from "../config.ts";
import type { WorktreeRow } from "./prune-checks.ts";
import { getPullRequest } from "../reviews/index.ts";
import { pruneRepoWorktrees } from "./prune.ts";
import { pullRequestFinishedAt } from "../contracts.ts";
import { readRunResult } from "../tick/runs.ts";

const PR_NUM_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

interface PruneRunOptions {
  readonly registryPath: string;
  readonly stateDirectory: string;
  readonly lockPath: string;
  readonly dryRun: boolean;
  readonly io: Io;
}

function prNumberFor(
  database: Database,
  workKey: string,
  stateDirectory: string,
): number | null {
  const direct = Number(PR_NUM_RE.exec(workKey)?.groups?.num ?? "0");
  if (Number.isInteger(direct) && direct >= 1) {
    return direct;
  }
  const runs = database
    .query<{ run_id: string }, [string]>(
      "SELECT run_id FROM runs WHERE work_key = ? ORDER BY attempt DESC LIMIT 5",
    )
    .all(workKey);
  for (const run of runs) {
    const res = readRunResult(stateDirectory, run.run_id);
    if (res.kind === "valid" && res.value.pr !== null) {
      return res.value.pr.number;
    }
  }
  return null;
}

async function resolveConfirmedPrs(
  input: Readonly<{
    database: Database;
    repo: Repo;
    config: RepoConfig;
    stateDirectory: string;
    dryRun: boolean;
  }>,
  io: Io,
): Promise<Map<string, ConfirmedPr>> {
  const { config, database, dryRun, repo, stateDirectory } = input;
  const rows = database
    .query<WorktreeRow, [string]>(
      "SELECT canonical_path, repo, work_key, branch_or_sha, created_at, finished_at FROM worktrees WHERE repo = ?",
    )
    .all(repo);
  const confirmed = new Map<string, ConfirmedPr>();
  for (const row of rows) {
    const number = prNumberFor(database, row.work_key, stateDirectory);
    if (number !== null) {
      const env = await getPullRequest({ config, number, repo }, io);
      const [pr] = env.items;
      const finishedAt =
        pr === undefined ? null : pullRequestFinishedAt(pr, io.now());
      if (pr !== undefined && finishedAt !== null) {
        confirmed.set(row.work_key, { finishedAt, headSha: pr.head_sha });
        if (row.finished_at === null && !dryRun) {
          database
            .query(
              "UPDATE worktrees SET finished_at = ? WHERE canonical_path = ? AND finished_at IS NULL",
            )
            .run(finishedAt, row.canonical_path);
        }
      }
    }
  }
  return confirmed;
}

async function pruneSingleRepo(
  repo: Repo,
  config: RepoConfig,
  context: Readonly<{ database: Database; options: PruneRunOptions }>,
): Promise<readonly PruneEntry[]> {
  const { database, options } = context;
  const confirmed = await resolveConfirmedPrs(
    {
      config,
      database,
      dryRun: options.dryRun,
      repo,
      stateDirectory: options.stateDirectory,
    },
    options.io,
  );
  return pruneRepoWorktrees(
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
}

async function runPruneForTargets(
  targets: readonly (readonly [Repo, RepoConfig])[],
  options: PruneRunOptions,
): Promise<{
  readonly items: readonly PruneEntry[];
  readonly errors: readonly {
    readonly code: string;
    readonly message: string;
    readonly source: string;
  }[];
}> {
  const database = options.dryRun
    ? openRegistryReadOnly(options.registryPath)
    : openRegistry(options.registryPath);
  if (database === null) {
    return { errors: [], items: [] };
  }
  const items: PruneEntry[] = [];
  const errors: { code: string; message: string; source: string }[] = [];
  try {
    for (const [repo, config] of targets) {
      const entries = await pruneSingleRepo(repo, config, {
        database,
        options,
      });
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

export { resolveConfirmedPrs, runPruneForTargets };

import type { Checkout, RepoInfo } from "./convention.ts";
import {
  GIT_TIMEOUT_MS,
  defaultBaseRef,
  git,
  listCheckouts,
  resolveRepo,
  syncLocalBranchWithOrigin,
} from "./git.ts";
import type { Repo, Sha, WorkId } from "../contracts.ts";
import { existsSync, realpathSync } from "node:fs";
import { reviewSlug, slug, worktreeRoot } from "./convention.ts";
import type { Database } from "bun:sqlite";
import type { GitResult } from "./git.ts";
import type { Io } from "../tool.ts";
import { deletePruneFailure } from "./prune-store.ts";
import { join } from "node:path";
import { timestamp } from "../contracts.ts";

interface EnsureBranchRequest {
  readonly kind: "branch";
  readonly repo?: Repo | undefined;
  readonly checkout: string;
  readonly branch: string;
  readonly workKey?: WorkId;
}

interface EnsureReviewRequest {
  readonly kind: "review";
  readonly repo: Repo;
  readonly checkout: string;
  readonly number: number;
  readonly sha: Sha;
  readonly workKey?: WorkId;
}

type EnsureRequest = EnsureBranchRequest | EnsureReviewRequest;

type EnsureResult =
  | { readonly ok: true; readonly path: string; readonly created: boolean }
  | {
      readonly ok: false;
      readonly code: "conflict" | "source";
      readonly message: string;
    };

interface AddContext {
  readonly repo: RepoInfo;
  readonly targetPath: string;
  readonly io: Io;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function recordWorktree(
  database: Database,
  entry: Readonly<{
    path: string;
    repo: Repo;
    workKey: string;
    branchOrSha: string;
  }>,
  io: Io,
): void {
  const resolved = canonical(entry.path);
  database
    .transaction(() => {
      database
        .query(
          "INSERT INTO worktrees (canonical_path, repo, work_key, branch_or_sha, created_at, finished_at) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (canonical_path) DO UPDATE SET work_key = excluded.work_key, branch_or_sha = excluded.branch_or_sha, finished_at = NULL",
        )
        .run(
          resolved,
          entry.repo,
          entry.workKey,
          entry.branchOrSha,
          timestamp(io.now()),
        );
      deletePruneFailure(database, resolved);
    })
    .immediate();
}

async function addReview(context: AddContext, sha: Sha): Promise<GitResult> {
  const { io, repo, targetPath } = context;
  const fetched = await git(
    {
      args: ["fetch", "--quiet", "origin", sha],
      cwd: repo.main,
      timeoutMs: GIT_TIMEOUT_MS,
    },
    io,
  );
  if (!fetched.ok) {
    const local = await git(
      { args: ["cat-file", "-e", `${sha}^{commit}`], cwd: repo.main },
      io,
    );
    if (!local.ok) {
      return fetched;
    }
  }
  return git(
    {
      args: ["worktree", "add", "--detach", targetPath, sha],
      cwd: repo.main,
      timeoutMs: GIT_TIMEOUT_MS,
    },
    io,
  );
}

async function branchBase(
  repo: RepoInfo,
  branch: string,
  io: Io,
): Promise<string> {
  const remoteRef = `refs/remotes/origin/${branch}`;
  const hasRemote = await git(
    { args: ["show-ref", "--verify", "--quiet", remoteRef], cwd: repo.main },
    io,
  );
  return hasRemote.ok ? remoteRef : defaultBaseRef(repo, io);
}

async function addBranch(
  context: AddContext,
  branch: string,
): Promise<GitResult> {
  const { io, repo, targetPath } = context;
  const hasBranch = await git(
    {
      args: ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
      cwd: repo.main,
    },
    io,
  );
  if (hasBranch.ok) {
    await syncLocalBranchWithOrigin(repo, branch, io);
    return git(
      {
        args: ["worktree", "add", targetPath, branch],
        cwd: repo.main,
        timeoutMs: GIT_TIMEOUT_MS,
      },
      io,
    );
  }
  await git(
    {
      args: ["fetch", "--quiet", "origin"],
      cwd: repo.main,
      timeoutMs: GIT_TIMEOUT_MS,
    },
    io,
  );
  const base = await branchBase(repo, branch, io);
  return git(
    {
      args: ["worktree", "add", "-b", branch, targetPath, base],
      cwd: repo.main,
      timeoutMs: GIT_TIMEOUT_MS,
    },
    io,
  );
}

function checkConflict(
  checkouts: readonly Checkout[],
  targetPath: string,
  request: EnsureRequest,
): EnsureResult | "reuse" | "create" {
  const targetCanonical = canonical(targetPath);
  const existing = checkouts.find(
    (item) => canonical(item.path) === targetCanonical,
  );
  if (existing !== undefined) {
    const matches =
      request.kind === "branch"
        ? existing.branch === request.branch
        : existing.branch === null && existing.head === request.sha;
    return matches
      ? "reuse"
      : {
          code: "conflict",
          message: `worktree path ${targetPath} already holds ${existing.branch ?? existing.head}`,
          ok: false,
        };
  }
  if (existsSync(targetPath)) {
    return {
      code: "conflict",
      message: `worktree path ${targetPath} exists and is not a registered checkout`,
      ok: false,
    };
  }
  if (request.kind === "branch") {
    const elsewhere = checkouts.find((item) => item.branch === request.branch);
    if (elsewhere !== undefined) {
      return {
        code: "conflict",
        message: `branch ${request.branch} is already checked out at ${elsewhere.path}`,
        ok: false,
      };
    }
  }
  return "create";
}

function completeEnsure(
  request: EnsureRequest,
  outcome: Readonly<{ path: string; created: boolean; io: Io }>,
  database?: Database,
): EnsureResult {
  const resolvedPath = canonical(outcome.path);
  if (
    database !== undefined &&
    request.workKey !== undefined &&
    request.repo !== undefined
  ) {
    const branchOrSha =
      request.kind === "branch" ? request.branch : request.sha;
    recordWorktree(
      database,
      {
        branchOrSha,
        path: resolvedPath,
        repo: request.repo,
        workKey: request.workKey,
      },
      outcome.io,
    );
  }
  return { created: outcome.created, ok: true, path: resolvedPath };
}

async function ensureWorktree(
  request: EnsureRequest,
  io: Io,
  database?: Database,
): Promise<EnsureResult> {
  const repoInfo = await resolveRepo(request.checkout, io);
  if (typeof repoInfo === "string") {
    return { code: "source", message: repoInfo, ok: false };
  }
  const checkouts = await listCheckouts(repoInfo, io);
  if (typeof checkouts === "string") {
    return { code: "source", message: checkouts, ok: false };
  }
  const folder =
    request.kind === "branch"
      ? slug(request.branch)
      : reviewSlug(request.number, request.sha);
  const targetPath = join(worktreeRoot(io.env), repoInfo.name, folder);
  const decision = checkConflict(checkouts, targetPath, request);
  if (typeof decision !== "string") {
    return decision;
  }
  if (decision === "reuse") {
    return completeEnsure(
      request,
      { created: false, io, path: targetPath },
      database,
    );
  }
  const context = { io, repo: repoInfo, targetPath };
  const added =
    request.kind === "branch"
      ? await addBranch(context, request.branch)
      : await addReview(context, request.sha);
  if (!added.ok) {
    return { code: "source", message: added.err, ok: false };
  }
  return completeEnsure(
    request,
    { created: true, io, path: targetPath },
    database,
  );
}

export type {
  EnsureBranchRequest,
  EnsureRequest,
  EnsureResult,
  EnsureReviewRequest,
};
export { ensureWorktree, recordWorktree };

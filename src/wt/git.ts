import type { Checkout, RepoInfo } from "./convention.ts";
import { parseWorktreeList, repoFromCommonDir } from "./convention.ts";
import type { Io } from "../tool.ts";
import type { ToolResult } from "../process.ts";
import { expandHome } from "../paths.ts";

const GIT_TIMEOUT_MS = 60_000;
const LOCAL_TIMEOUT_MS = 10_000;

type GitResult =
  | { readonly ok: true; readonly out: string }
  | { readonly ok: false; readonly err: string };

interface GitCall {
  readonly cwd: string;
  readonly args: readonly string[];
  readonly timeoutMs?: number;
}

function formatGitError(result: Exclude<ToolResult, { kind: "ok" }>): string {
  if (result.kind === "timeout") {
    return "git timed out";
  }
  if (result.kind === "missing") {
    return result.message;
  }
  return (result.stderr || result.stdout).trim() || `git exit ${result.code}`;
}

async function git(call: GitCall, io: Io): Promise<GitResult> {
  const result = await io.runTool(["git", ...call.args], {
    cwd: call.cwd,
    timeoutMs: call.timeoutMs ?? LOCAL_TIMEOUT_MS,
  });
  return result.kind === "ok"
    ? { ok: true, out: result.stdout.trim() }
    : { err: formatGitError(result), ok: false };
}

async function resolveRepo(
  checkout: string,
  io: Io,
): Promise<RepoInfo | string> {
  const args = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
  const common = await git({ args, cwd: expandHome(checkout, io.env) }, io);
  return common.ok ? repoFromCommonDir(common.out) : common.err;
}

async function listCheckouts(
  repo: RepoInfo,
  io: Io,
): Promise<Checkout[] | string> {
  const args = [
    "-c",
    "core.quotePath=false",
    "worktree",
    "list",
    "--porcelain",
  ];
  const listed = await git({ args, cwd: repo.main }, io);
  return listed.ok ? parseWorktreeList(listed.out) : listed.err;
}

async function defaultBaseRef(repo: RepoInfo, io: Io): Promise<string> {
  const headArgs = ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"];
  const remoteHead = await git({ args: headArgs, cwd: repo.main }, io);
  if (remoteHead.ok && remoteHead.out !== "") {
    return remoteHead.out;
  }
  for (const candidate of ["origin/main", "origin/master"]) {
    const args = ["rev-parse", "--verify", "--quiet", candidate];
    const found = await git({ args, cwd: repo.main }, io);
    if (found.ok) {
      return candidate;
    }
  }
  return "HEAD";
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

async function revParse(
  repo: RepoInfo,
  ref: string,
  io: Io,
): Promise<string | null> {
  const result = await git(
    { args: ["rev-parse", "--verify", "--quiet", ref], cwd: repo.main },
    io,
  );
  return result.ok && result.out !== "" ? result.out : null;
}

async function syncLocalBranchWithOrigin(
  repo: RepoInfo,
  branch: string,
  io: Io,
): Promise<void> {
  const localRef = `refs/heads/${branch}`;
  const remoteRef = `refs/remotes/origin/${branch}`;
  const localSha = await revParse(repo, localRef, io);
  if (localSha === null) {
    return;
  }
  const oldRemoteSha = await revParse(repo, remoteRef, io);
  const fetched = await git(
    {
      args: ["fetch", "--quiet", "origin"],
      cwd: repo.main,
      timeoutMs: GIT_TIMEOUT_MS,
    },
    io,
  );
  if (!fetched.ok) {
    return;
  }
  const newRemoteSha = await revParse(repo, remoteRef, io);
  if (newRemoteSha === null || newRemoteSha === localSha) {
    return;
  }
  const ancestor =
    localSha === oldRemoteSha
      ? { ok: true }
      : await git(
          {
            args: ["merge-base", "--is-ancestor", localSha, newRemoteSha],
            cwd: repo.main,
          },
          io,
        );
  if (ancestor.ok) {
    await git(
      {
        args: ["update-ref", localRef, newRemoteSha, localSha],
        cwd: repo.main,
      },
      io,
    );
  }
}

export type { GitCall, GitResult };
export {
  defaultBaseRef,
  defaultBranchName,
  git,
  GIT_TIMEOUT_MS,
  listCheckouts,
  resolveRepo,
  syncLocalBranchWithOrigin,
};

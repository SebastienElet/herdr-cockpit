import type { ActivityWorkKind, RunRow } from "./types.ts";
import { readRunResult, readVerdict } from "./runs.ts";
import type { Database } from "bun:sqlite";
import type { Sha } from "../contracts.ts";
import { appendActivity } from "./activity.ts";
import { parseSha } from "../contracts.ts";

type AutoCloseReason =
  | "pr_opened"
  | "verdict_observed"
  | "fix_pushed"
  | "no_change";

interface CloseActivityMeta {
  readonly reason: AutoCloseReason;
  readonly branch?: string | null | undefined;
  readonly sha?: Sha | null | undefined;
  readonly verdict?: string | null | undefined;
}

function closeMetaForReview(
  input: Readonly<{
    forgeReview: Readonly<{ sha: Sha }> | null | undefined;
    run: RunRow;
    stateDirectory: string;
    verdict: string | null;
  }>,
): CloseActivityMeta {
  const { forgeReview, run, stateDirectory, verdict } = input;
  const file = readVerdict(stateDirectory, run.run_id);
  const sha =
    file.kind === "valid" ? file.value.head_sha : (forgeReview?.sha ?? run.sha);
  return { reason: "verdict_observed", sha, verdict };
}

function closeMetaForRunResult(
  input: Readonly<{
    kind: "ticket" | "fix";
    pr: Readonly<{ head_sha: Sha }> | undefined;
    run: RunRow;
    stateDirectory: string;
  }>,
): CloseActivityMeta {
  const { kind, pr, run, stateDirectory } = input;
  const file = readRunResult(stateDirectory, run.run_id);
  const valid = file.kind === "valid" ? file.value : null;
  if (kind === "ticket") {
    if (pr !== undefined) {
      return { branch: valid?.branch, reason: "pr_opened", sha: pr.head_sha };
    }
    if (valid?.outcome === "no_change") {
      return { branch: valid.branch, reason: "no_change" };
    }
    return {
      branch: valid?.branch,
      reason: "pr_opened",
      sha: valid?.head_sha ?? run.sha,
    };
  }
  if (pr !== undefined && run.sha !== null && pr.head_sha !== run.sha) {
    return { branch: valid?.branch, reason: "fix_pushed", sha: pr.head_sha };
  }
  if (valid?.outcome === "no_change") {
    return { branch: valid.branch, reason: "no_change" };
  }
  return {
    branch: valid?.branch,
    reason: "fix_pushed",
    sha: valid?.head_sha ?? run.sha,
  };
}

function recordAutoClosedActivity(
  database: Database,
  input: Readonly<{
    forgeReview?: Readonly<{ sha: Sha }> | null | undefined;
    kind: ActivityWorkKind;
    nowDate: Readonly<Date>;
    pr?: Readonly<{ head_sha: Sha }> | undefined;
    run: RunRow;
    stateDirectory: string;
    verdict: string | null;
  }>,
): void {
  const { forgeReview, kind, nowDate, pr, run, stateDirectory, verdict } =
    input;
  const meta =
    kind === "review"
      ? closeMetaForReview({ forgeReview, run, stateDirectory, verdict })
      : closeMetaForRunResult({ kind, pr, run, stateDirectory });
  const row = database
    .query<{ branch_or_sha: string }, [string]>(
      "SELECT branch_or_sha FROM worktrees WHERE work_key = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(run.work_id);
  const fallbackBranch =
    row !== null && parseSha(row.branch_or_sha) === null
      ? row.branch_or_sha
      : null;
  appendActivity(
    stateDirectory,
    {
      branch: meta.branch ?? fallbackBranch,
      detail: meta.verdict ?? null,
      event: "auto_closed",
      kind,
      reason: meta.reason,
      repo: run.repo,
      run_id: run.run_id,
      sha: meta.sha ?? run.sha,
      work_id: run.work_id,
    },
    nowDate,
  );
}

export type { AutoCloseReason, CloseActivityMeta };
export { recordAutoClosedActivity };

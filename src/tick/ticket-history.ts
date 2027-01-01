import type { Repo, WorkId } from "../contracts.ts";
import type { Database } from "bun:sqlite";
import { EXIT } from "../contracts.ts";
import type { EffectiveRepo } from "../overrides/store.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { listRunsForWork } from "./run-store.ts";
import { readRunResult } from "./runs.ts";
import { slug } from "../wt/convention.ts";

interface PreviousMergedPr {
  readonly number: number;
  readonly url: string;
}

type TicketHistory =
  | {
      readonly ok: true;
      readonly nextAttempt: number;
      readonly previousMergedPr: PreviousMergedPr | null;
      readonly useAttemptBranch: boolean;
    }
  | { readonly ok: false; readonly code: number; readonly error: string };

interface HistoryLookupContext {
  readonly repo: Repo;
  readonly repoConfig: EffectiveRepo;
  readonly sources: Sources;
  readonly database?: Database | undefined;
  readonly stateDirectory?: string | undefined;
}

function defaultTicketBranch(
  tracker: "github" | "linear",
  key: string,
  attempt?: number,
): string {
  const keySlug = slug(key);
  const base = tracker === "github" ? `issue-${keySlug}` : keySlug;
  return attempt !== undefined && attempt > 1 ? `${base}-${attempt}` : base;
}

function findPreviousPrNumber(
  database: Database,
  workId: WorkId,
  stateDirectory: string,
): { readonly nextAttempt: number; readonly prNumber: number | null } {
  const runs = listRunsForWork(database, workId);
  const [latest] = runs;
  if (latest === undefined) {
    return { nextAttempt: 1, prNumber: null };
  }
  const nextAttempt = latest.attempt + 1;
  for (const run of runs) {
    const result = readRunResult(stateDirectory, run.run_id);
    if (result.kind === "valid" && result.value.pr !== null) {
      return { nextAttempt, prNumber: result.value.pr.number };
    }
  }
  return { nextAttempt, prNumber: null };
}

function cleanHistory(nextAttempt: number): TicketHistory {
  return {
    nextAttempt,
    ok: true,
    previousMergedPr: null,
    useAttemptBranch: false,
  };
}

async function inspectTicketHistory(
  workId: WorkId,
  context: HistoryLookupContext,
  io: Io,
): Promise<TicketHistory> {
  if (context.database === undefined || context.stateDirectory === undefined) {
    return cleanHistory(1);
  }
  const { nextAttempt, prNumber } = findPreviousPrNumber(
    context.database,
    workId,
    context.stateDirectory,
  );
  if (prNumber === null) {
    return cleanHistory(nextAttempt);
  }
  const envelope = await context.sources.getPullRequest(
    { config: context.repoConfig, number: prNumber, repo: context.repo },
    io,
  );
  const [item] = envelope.items;
  if (item === undefined) {
    return {
      code: EXIT.source,
      error:
        envelope.errors[0]?.message ??
        `previous PR #${prNumber} for ${workId} unavailable`,
      ok: false,
    };
  }
  return {
    nextAttempt,
    ok: true,
    previousMergedPr:
      item.state === "merged" ? { number: item.number, url: item.url } : null,
    useAttemptBranch: item.state === "merged" || item.state === "closed",
  };
}

export type { HistoryLookupContext, PreviousMergedPr, TicketHistory };
export { defaultTicketBranch, inspectTicketHistory };

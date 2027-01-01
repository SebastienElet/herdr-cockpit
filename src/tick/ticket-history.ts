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

type PreviousPrLookup =
  | {
      readonly ok: true;
      readonly nextAttempt: number;
      readonly prNumber: number | null;
    }
  | { readonly ok: false; readonly code: number; readonly error: string };

function findPreviousPrNumber(
  database: Database,
  workId: WorkId,
  stateDirectory: string,
): PreviousPrLookup {
  const runs = listRunsForWork(database, workId);
  const [latest] = runs;
  if (latest === undefined) {
    return { nextAttempt: 1, ok: true, prNumber: null };
  }
  const nextAttempt = latest.attempt + 1;
  for (const run of runs) {
    const result = readRunResult(stateDirectory, run.run_id);
    if (result.kind === "invalid") {
      return { code: EXIT.source, error: result.error.message, ok: false };
    }
    if (result.kind === "valid" && result.value.pr !== null) {
      return { nextAttempt, ok: true, prNumber: result.value.pr.number };
    }
  }
  return { nextAttempt, ok: true, prNumber: null };
}

function cleanHistory(nextAttempt: number): TicketHistory {
  return {
    nextAttempt,
    ok: true,
    previousMergedPr: null,
    useAttemptBranch: false,
  };
}

function classifyPreviousPr(
  workId: WorkId,
  item: Readonly<{
    readonly number: number;
    readonly state: "open" | "merged" | "closed";
    readonly url: string;
    readonly work_id: WorkId;
  }>,
  nextAttempt: number,
): TicketHistory {
  if (item.state === "open") {
    return {
      code: EXIT.conflict,
      error: `ticket ${workId} already has open PR #${item.number} (${item.url}); use cockpit-tick fix --id ${item.work_id}`,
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

async function inspectTicketHistory(
  workId: WorkId,
  context: HistoryLookupContext,
  io: Io,
): Promise<TicketHistory> {
  if (context.database === undefined || context.stateDirectory === undefined) {
    return cleanHistory(1);
  }
  const previous = findPreviousPrNumber(
    context.database,
    workId,
    context.stateDirectory,
  );
  if (!previous.ok) {
    return previous;
  }
  if (previous.prNumber === null) {
    return cleanHistory(previous.nextAttempt);
  }
  const envelope = await context.sources.getPullRequest(
    {
      config: context.repoConfig,
      number: previous.prNumber,
      repo: context.repo,
    },
    io,
  );
  const [item] = envelope.items;
  if (item === undefined) {
    return {
      code: EXIT.source,
      error:
        envelope.errors[0]?.message ??
        `previous PR #${previous.prNumber} for ${workId} unavailable`,
      ok: false,
    };
  }
  return classifyPreviousPr(workId, item, previous.nextAttempt);
}

export type { HistoryLookupContext, PreviousMergedPr, TicketHistory };
export { defaultTicketBranch, inspectTicketHistory };

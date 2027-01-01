import type {
  ClosedTicketPullRequest,
  RunRow,
  Sources,
  TicketPullRequest,
} from "./types.ts";
import type {
  Envelope,
  PullRequestItem,
  Repo,
  SourceError,
  Timestamp,
  WorkId,
} from "../contracts.ts";
import { parseTimestamp, pullRequestFinishedAt } from "../contracts.ts";
import { readRunResult, readVerdict } from "./runs.ts";
import type { EffectiveConfig } from "../overrides/store.ts";
import type { Io } from "../tool.ts";
import type { VerdictFile } from "./runs.ts";

interface TicketPrContext {
  readonly config: EffectiveConfig;
  readonly stateDirectory: string;
  readonly sources: Sources;
  readonly io: Io;
  readonly withBudget: <Item>(
    source: string,
    task: () => Promise<Envelope<Item>>,
    io: Io,
  ) => Promise<Envelope<Item>>;
}

interface TrackedPullRequest {
  readonly pr: TicketPullRequest | null;
  readonly closedPr: ClosedTicketPullRequest | null;
  readonly unverified: boolean;
  readonly finishedAt: Timestamp | null;
  readonly title: string | null;
  readonly errors: readonly SourceError[];
}

interface CollectedTicketPullRequests {
  readonly map: ReadonlyMap<WorkId, TicketPullRequest>;
  readonly closed: ReadonlyMap<WorkId, ClosedTicketPullRequest>;
  readonly unverified: ReadonlySet<WorkId>;
  readonly finished: ReadonlyMap<WorkId, Timestamp>;
  readonly titles: ReadonlyMap<WorkId, string>;
  readonly errors: readonly SourceError[];
}

const EMPTY_TRACKED: TrackedPullRequest = {
  closedPr: null,
  errors: [],
  finishedAt: null,
  pr: null,
  title: null,
  unverified: false,
};

const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

function pullRequestNumber(workId: WorkId): number | null {
  const num = Number(PR_NUMBER_RE.exec(workId)?.groups?.num ?? "0");
  return Number.isInteger(num) && num >= 1 ? num : null;
}

function trackedPrNumber(
  result: ReturnType<typeof readRunResult>,
  run: RunRow,
): number | null {
  if (result.kind === "valid" && result.value.pr !== null) {
    return result.value.pr.number;
  }
  return run.kind === "fix" ? pullRequestNumber(run.work_id) : null;
}

function maxTimestamp(left: Timestamp, right: Timestamp): Timestamp {
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  if (Number.isNaN(leftMs)) {
    return right;
  }
  if (Number.isNaN(rightMs)) {
    return left;
  }
  return leftMs >= rightMs ? left : right;
}

function closedCutoffAt(
  item: PullRequestItem,
  run: RunRow,
  result: ReturnType<typeof readRunResult>,
): Timestamp {
  const prEventAt =
    item.state === "merged"
      ? (item.merged_at ?? item.closed_at ?? item.updated_at)
      : (item.closed_at ?? item.updated_at);
  const runEndAt =
    (result.kind === "valid"
      ? parseTimestamp(result.value.finished_at)
      : null) ?? run.updated_at;
  return maxTimestamp(prEventAt, runEndAt);
}

function toTicketPr(item: PullRequestItem): TicketPullRequest {
  return {
    ci: item.ci,
    head_sha: item.head_sha,
    mergeable: item.mergeable,
    number: item.number,
    review: item.review_decision,
    state: item.state,
    unresolved_threads: item.unresolved_threads,
    url: item.url,
  };
}

function classifyTrackedItem(
  item: PullRequestItem,
  context: Readonly<{
    now: Readonly<Date>;
    result: ReturnType<typeof readRunResult>;
    run: RunRow;
    errors: readonly SourceError[];
  }>,
): TrackedPullRequest {
  const base = toTicketPr(item);
  if (item.state === "open") {
    return {
      closedPr: null,
      errors: context.errors,
      finishedAt: null,
      pr: base,
      title: item.title,
      unverified: false,
    };
  }
  return {
    closedPr: {
      ...base,
      cutoff_at: closedCutoffAt(item, context.run, context.result),
      state: item.state,
    },
    errors: context.errors,
    finishedAt: pullRequestFinishedAt(item, context.now),
    pr: null,
    title: item.title,
    unverified: false,
  };
}

async function trackPullRequest(
  context: TicketPrContext,
  run: RunRow,
): Promise<TrackedPullRequest> {
  const config = context.config.repos.get(run.repo);
  if (config === undefined) {
    return EMPTY_TRACKED;
  }
  const result = readRunResult(context.stateDirectory, run.run_id);
  if (result.kind === "invalid") {
    return {
      ...EMPTY_TRACKED,
      errors: [result.error],
      unverified: run.kind === "ticket",
    };
  }
  const number = trackedPrNumber(result, run);
  if (number === null) {
    return EMPTY_TRACKED;
  }
  const target: {
    readonly config: typeof config;
    readonly number: number;
    readonly repo: Repo;
  } = {
    config,
    number,
    repo: run.repo,
  };
  const envelope = await context.withBudget(
    `forge:${run.repo}`,
    () => context.sources.getPullRequest(target, context.io),
    context.io,
  );
  const [item] = envelope.items;
  if (item === undefined) {
    return {
      ...EMPTY_TRACKED,
      errors: envelope.errors,
      unverified: run.kind === "ticket",
    };
  }
  return classifyTrackedItem(item, {
    errors: envelope.errors,
    now: context.io.now(),
    result,
    run,
  });
}

async function collectTicketPullRequests(
  context: TicketPrContext,
  tracked: readonly RunRow[],
): Promise<CollectedTicketPullRequests> {
  const paired = await Promise.all(
    tracked.map(async (run) => ({
      result: await trackPullRequest(context, run),
      run,
    })),
  );
  return {
    closed: new Map(
      paired.flatMap((entry) =>
        entry.result.closedPr === null
          ? []
          : [[entry.run.work_id, entry.result.closedPr] as const],
      ),
    ),
    errors: paired.flatMap((entry) => entry.result.errors),
    finished: new Map(
      paired.flatMap((entry) =>
        entry.result.finishedAt === null
          ? []
          : [[entry.run.work_id, entry.result.finishedAt] as const],
      ),
    ),
    map: new Map(
      paired.flatMap((entry) =>
        entry.result.pr === null
          ? []
          : [[entry.run.work_id, entry.result.pr] as const],
      ),
    ),
    titles: new Map(
      paired.flatMap((entry) =>
        entry.run.kind === "fix" && entry.result.title !== null
          ? [[entry.run.work_id, entry.result.title] as const]
          : [],
      ),
    ),
    unverified: new Set(
      paired
        .filter((entry) => entry.result.unverified)
        .map((entry) => entry.run.work_id),
    ),
  };
}

function collectVerdicts(
  reviewRuns: readonly RunRow[],
  stateDirectory: string,
): { readonly map: Map<string, VerdictFile>; readonly errors: SourceError[] } {
  const map = new Map<string, VerdictFile>();
  const errors: SourceError[] = [];
  for (const run of reviewRuns) {
    const verdict = readVerdict(stateDirectory, run.run_id);
    if (verdict.kind === "valid") {
      map.set(run.run_id, verdict.value);
    } else if (verdict.kind === "invalid") {
      errors.push(verdict.error);
    }
  }
  return { errors, map };
}

export type { CollectedTicketPullRequests, TicketPrContext };
export type { VerdictFile } from "./runs.ts";
export { collectTicketPullRequests, collectVerdicts };

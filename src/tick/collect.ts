import type { EffectiveConfig, EffectiveRepo } from "../overrides/store.ts";
import type {
  Envelope,
  PullRequestItem,
  Repo,
  SourceError,
  TicketItem,
  Timestamp,
  WorkId,
} from "../contracts.ts";
import type { RunRow, Sources, TicketPullRequest } from "./types.ts";
import { pullRequestFinishedAt, timestamp } from "../contracts.ts";
import { readRunResult, readVerdict } from "./runs.ts";
import type { AgentCounts } from "./hc.ts";
import type { ArbitrationNote } from "./interventions.ts";
import type { DeliveryRow } from "./run-store.ts";
import type { InboxSnapshot } from "../arbitrate/inbox.ts";
import type { Io } from "../tool.ts";
import type { PruneFailureRow } from "../wt/prune-store.ts";
import type { VerdictFile } from "./runs.ts";
import { collectAgents } from "./hc.ts";
import { collectInbox } from "../arbitrate/inbox.ts";

const COLLECTION_BUDGET_MS = 30_000;

interface CollectContext {
  readonly config: EffectiveConfig;
  readonly stateDirectory: string;
  readonly sources: Sources;
  readonly io: Io;
}

interface RepoSnapshot {
  readonly repo: Repo;
  readonly config: EffectiveRepo;
  readonly reviews: Envelope<PullRequestItem>;
  readonly tickets: Envelope<TicketItem>;
}

interface Snapshot {
  readonly config: EffectiveConfig;
  readonly agents: AgentCounts;
  readonly inbox?: InboxSnapshot;
  readonly repos: readonly RepoSnapshot[];
  readonly runs: readonly RunRow[];
  readonly ticketPullRequests: ReadonlyMap<WorkId, TicketPullRequest>;
  readonly finishedWorktrees?: ReadonlyMap<WorkId, Timestamp> | undefined;
  readonly trackedPullRequestTitles?: ReadonlyMap<WorkId, string> | undefined;
  readonly verdicts: ReadonlyMap<string, VerdictFile>;
  readonly errors: readonly SourceError[];
  readonly deliveries?: ReadonlyMap<string, DeliveryRow> | undefined;
  readonly arbitrations?: readonly ArbitrationNote[] | undefined;
  readonly pruneFailures?: readonly PruneFailureRow[] | undefined;
  readonly stateDirectory?: string | undefined;
}

function failedEnvelope<Item>(
  source: string,
  message: string,
  io: Io,
): Envelope<Item> {
  return {
    complete: false,
    errors: [{ code: "timeout", message, source }],
    items: [],
    observed_at: timestamp(io.now()),
    source,
    v: 1,
  };
}

async function withBudget<Item>(
  source: string,
  task: () => Promise<Envelope<Item>>,
  io: Io,
): Promise<Envelope<Item>> {
  const budget = Promise.withResolvers<Envelope<Item>>();
  const timer = setTimeout(() => {
    budget.resolve(failedEnvelope(source, "collection exceeded 30 s", io));
  }, COLLECTION_BUDGET_MS);
  try {
    return await Promise.race([
      task().catch((error: unknown) =>
        failedEnvelope<Item>(source, String(error), io),
      ),
      budget.promise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function collectRepo(
  context: CollectContext,
  repo: Repo,
  config: EffectiveRepo,
): Promise<RepoSnapshot> {
  const { io, sources } = context;
  const [reviews, tickets] = await Promise.all([
    withBudget(
      `forge:${repo}`,
      () => sources.listReviews(repo, config, io),
      io,
    ),
    withBudget(
      `tracker:${repo}`,
      () => sources.listTickets(repo, config, io),
      io,
    ),
  ]);
  return { config, repo, reviews, tickets };
}

function latestRuns(runs: readonly RunRow[]): RunRow[] {
  const seen = new Set<WorkId>();
  return runs.filter((run) => {
    if (seen.has(run.work_id)) {
      return false;
    }
    seen.add(run.work_id);
    return true;
  });
}

interface Tracked {
  readonly pr: TicketPullRequest | null;
  readonly finishedAt: Timestamp | null;
  readonly title: string | null;
  readonly errors: readonly SourceError[];
}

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

async function trackPullRequest(
  context: CollectContext,
  run: RunRow,
): Promise<Tracked> {
  const config = context.config.repos.get(run.repo);
  if (config === undefined) {
    return { errors: [], finishedAt: null, pr: null, title: null };
  }
  const result = readRunResult(context.stateDirectory, run.run_id);
  if (result.kind === "invalid") {
    return { errors: [result.error], finishedAt: null, pr: null, title: null };
  }
  const number = trackedPrNumber(result, run);
  if (number === null) {
    return { errors: [], finishedAt: null, pr: null, title: null };
  }
  const target = { config, number, repo: run.repo };
  const envelope = await withBudget(
    `forge:${run.repo}`,
    () => context.sources.getPullRequest(target, context.io),
    context.io,
  );
  const [item] = envelope.items;
  return {
    errors: envelope.errors,
    finishedAt:
      item === undefined ? null : pullRequestFinishedAt(item, context.io.now()),
    pr:
      item === undefined
        ? null
        : {
            ci: item.ci,
            head_sha: item.head_sha,
            number: item.number,
            review: item.review_decision,
            url: item.url,
          },
    title: item?.title ?? null,
  };
}

async function collectTicketPullRequests(
  context: CollectContext,
  runs: readonly RunRow[],
): Promise<{
  map: Map<WorkId, TicketPullRequest>;
  finished: Map<WorkId, Timestamp>;
  titles: Map<WorkId, string>;
  errors: SourceError[];
}> {
  const tracked = latestRuns(runs).filter(
    (run) => run.kind === "ticket" || run.kind === "fix",
  );
  const results = await Promise.all(
    tracked.map((run) => trackPullRequest(context, run)),
  );
  const map = new Map<WorkId, TicketPullRequest>();
  const finished = new Map<WorkId, Timestamp>();
  const titles = new Map<WorkId, string>();
  for (const [index, result] of results.entries()) {
    const run = tracked[index];
    if (run !== undefined && result.pr !== null) {
      map.set(run.work_id, result.pr);
      if (result.finishedAt !== null) {
        finished.set(run.work_id, result.finishedAt);
      }
      if (run.kind === "fix" && result.title !== null) {
        titles.set(run.work_id, result.title);
      }
    }
  }
  return {
    errors: results.flatMap((result) => result.errors),
    finished,
    map,
    titles,
  };
}

function collectVerdicts(
  runs: readonly RunRow[],
  stateDirectory: string,
): { map: Map<string, VerdictFile>; errors: SourceError[] } {
  const map = new Map<string, VerdictFile>();
  const errors: SourceError[] = [];
  for (const run of latestRuns(runs).filter(
    (candidate) => candidate.kind === "review",
  )) {
    const verdict = readVerdict(stateDirectory, run.run_id);
    if (verdict.kind === "valid") {
      map.set(run.run_id, verdict.value);
    } else if (verdict.kind === "invalid") {
      errors.push(verdict.error);
    }
  }
  return { errors, map };
}

async function collect(
  context: CollectContext,
  runs: readonly RunRow[],
): Promise<Snapshot> {
  const repos = [...context.config.repos];
  const [agents, snapshots, pullRequests, inbox] = await Promise.all([
    collectAgents(
      repos.map(([repo]) => repo),
      context.io,
    ),
    Promise.all(
      repos.map(([repo, config]) => collectRepo(context, repo, config)),
    ),
    collectTicketPullRequests(context, runs),
    collectInbox(context.config, context.io),
  ]);
  const verdicts = collectVerdicts(runs, context.stateDirectory);
  return {
    agents,
    config: context.config,
    errors: [
      ...pullRequests.errors,
      ...verdicts.errors,
      ...(inbox.error === null ? [] : [inbox.error]),
    ],
    inbox,
    repos: snapshots,
    runs,
    finishedWorktrees: pullRequests.finished,
    ticketPullRequests: pullRequests.map,
    trackedPullRequestTitles: pullRequests.titles,
    verdicts: verdicts.map,
  };
}

export type { CollectContext, RepoSnapshot, Snapshot };
export { collect, latestRuns };

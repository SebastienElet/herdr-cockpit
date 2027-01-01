import type {
  ActivityEntry,
  ClosedTicketPullRequest,
  FeedbackRecordRow,
  RunRow,
  Sources,
  StateAutoMergedPullRequest,
  TicketPullRequest,
} from "./types.ts";
import type { EffectiveConfig, EffectiveRepo } from "../overrides/store.ts";
import type {
  Envelope,
  PullRequestItem,
  Repo,
  SourceError,
  TicketItem,
  Timestamp,
  TriageItem,
  WorkId,
} from "../contracts.ts";
import { collectTicketPullRequests, collectVerdicts } from "./collect-runs.ts";
import type { AgentCounts } from "./hc.ts";
import type { ArbitrationNote } from "./interventions.ts";
import type { DeliveryRow } from "./run-store.ts";
import type { InboxSnapshot } from "../arbitrate/inbox.ts";
import type { Io } from "../tool.ts";
import type { PruneFailureRow } from "../wt/prune-store.ts";
import type { VerdictFile } from "./collect-runs.ts";
import { collectAgents } from "./hc.ts";
import { collectInbox } from "../arbitrate/inbox.ts";
import { timestamp } from "../contracts.ts";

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
  readonly myPullRequests?: Envelope<PullRequestItem> | undefined;
  readonly tickets: Envelope<TicketItem>;
  readonly triage?: Envelope<TriageItem> | undefined;
}

interface Snapshot {
  readonly config: EffectiveConfig;
  readonly agents: AgentCounts;
  readonly inbox?: InboxSnapshot;
  readonly repos: readonly RepoSnapshot[];
  readonly runs: readonly RunRow[];
  readonly ticketPullRequests: ReadonlyMap<WorkId, TicketPullRequest>;
  readonly openTicketPullRequests?:
    | ReadonlyMap<WorkId, PullRequestItem>
    | undefined;
  readonly closedTicketPullRequests?:
    | ReadonlyMap<WorkId, ClosedTicketPullRequest>
    | undefined;
  readonly unverifiedTicketPullRequests?: ReadonlySet<WorkId> | undefined;
  readonly finishedWorktrees?: ReadonlyMap<WorkId, Timestamp> | undefined;
  readonly trackedPullRequestTitles?: ReadonlyMap<WorkId, string> | undefined;
  readonly verdicts: ReadonlyMap<string, VerdictFile>;
  readonly errors: readonly SourceError[];
  readonly deliveries?: ReadonlyMap<string, DeliveryRow> | undefined;
  readonly arbitrations?: readonly ArbitrationNote[] | undefined;
  readonly activity?: readonly ActivityEntry[] | undefined;
  readonly autoMerges?: readonly StateAutoMergedPullRequest[] | undefined;
  readonly feedbackRecords?: ReadonlyMap<string, FeedbackRecordRow> | undefined;
  readonly harnessFingerprint?: string | null | undefined;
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
  const listMine = sources.listMyPullRequests;
  const fetchTriage =
    config.tracker === "github" ? sources.listTriage : undefined;
  const [reviews, myPullRequests, tickets, triage] = await Promise.all([
    withBudget(
      `forge:${repo}`,
      () => sources.listReviews(repo, config, io),
      io,
    ),
    listMine === undefined
      ? Promise.resolve<Envelope<PullRequestItem> | null>(null)
      : withBudget(`forge:${repo}`, () => listMine(repo, config, io), io),
    withBudget(
      `tracker:${repo}`,
      () => sources.listTickets(repo, config, io),
      io,
    ),
    fetchTriage === undefined
      ? Promise.resolve<Envelope<TriageItem> | null>(null)
      : withBudget(`triage:${repo}`, () => fetchTriage(repo, config, io), io),
  ]);
  return {
    config,
    ...(myPullRequests === null ? {} : { myPullRequests }),
    repo,
    reviews,
    tickets,
    ...(triage === null ? {} : { triage }),
  };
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

async function collect(
  context: CollectContext,
  runs: readonly RunRow[],
): Promise<Snapshot> {
  const repos = [...context.config.repos];
  const latest = latestRuns(runs);
  const trackedRuns = latest.filter(
    (run) => run.kind === "ticket" || run.kind === "fix",
  );
  const [agents, snapshots, pullRequests, inbox] = await Promise.all([
    collectAgents(
      repos.map(([repo]) => repo),
      context.io,
    ),
    Promise.all(
      repos.map(([repo, config]) => collectRepo(context, repo, config)),
    ),
    collectTicketPullRequests({ ...context, withBudget }, trackedRuns),
    collectInbox(context.config, context.io),
  ]);
  const verdicts = collectVerdicts(
    latest.filter((candidate) => candidate.kind === "review"),
    context.stateDirectory,
  );
  return {
    agents,
    closedTicketPullRequests: pullRequests.closed,
    config: context.config,
    errors: [
      ...pullRequests.errors,
      ...verdicts.errors,
      ...(inbox.error === null ? [] : [inbox.error]),
    ],
    finishedWorktrees: pullRequests.finished,
    inbox,
    openTicketPullRequests: pullRequests.openItems,
    repos: snapshots,
    runs,
    ticketPullRequests: pullRequests.map,
    trackedPullRequestTitles: pullRequests.titles,
    unverifiedTicketPullRequests: pullRequests.unverified,
    verdicts: verdicts.map,
  };
}

export type { CollectContext, RepoSnapshot, Snapshot };
export { collect, latestRuns };

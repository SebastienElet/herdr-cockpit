import type {
  ClosedTicketPullRequest,
  RunRow,
  SourceStatus,
  State,
  StateMyPullRequest,
  StateReview,
  StateTicket,
} from "./types.ts";
import type {
  Envelope,
  ObservedReview,
  PullRequestItem,
  Repo,
  TicketItem,
  TriageItem,
  WorkId,
} from "../contracts.ts";
import type { RepoSnapshot, Snapshot } from "./collect.ts";
import { parseSha, parseTimestamp } from "../contracts.ts";
import type { Candidate } from "./plan.ts";

const MAX_ERROR_LENGTH = 500;
const NON_QUEUEABLE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "uncertain",
  "abandoned",
]);

interface Resolved<Item> {
  readonly items: readonly Item[];
  readonly status: SourceStatus;
}

interface RepoProjection {
  readonly repo: Repo;
  readonly forgeStatus: SourceStatus;
  readonly myPullRequests: Resolved<StateMyPullRequest>;
  readonly reviews: Resolved<StateReview>;
  readonly tickets: Resolved<StateTicket>;
  readonly triage?: Resolved<TriageItem> | undefined;
}

interface ProjectionContext {
  readonly snapshot: Snapshot;
  readonly previous: State | null;
  readonly runs: ReadonlyMap<string, RunRow>;
}

function resolveSource<Item>(
  envelope: Readonly<Envelope<Item>>,
  previousItems: readonly Item[],
  previousStatus: SourceStatus | undefined,
): Resolved<Item> {
  const error = envelope.errors[0]?.message.slice(0, MAX_ERROR_LENGTH) ?? null;
  if (
    !envelope.complete &&
    envelope.items.length === 0 &&
    envelope.errors.length > 0
  ) {
    return {
      items: previousItems,
      status: {
        complete: false,
        error,
        observed_at: previousStatus?.observed_at ?? null,
        ok: false,
      },
    };
  }
  return {
    items: envelope.items,
    status: {
      complete: envelope.complete,
      error,
      observed_at: envelope.observed_at,
      ok: envelope.errors.length === 0,
    },
  };
}

function verdictFor(
  item: PullRequestItem,
  context: ProjectionContext,
): ObservedReview | null {
  const runId = context.runs.get(item.work_id)?.run_id;
  const file =
    runId === undefined ? undefined : context.snapshot.verdicts.get(runId);
  const sha = parseSha(file?.head_sha ?? "");
  const observedAt = parseTimestamp(file?.reviewed_at ?? "");
  if (file === undefined || sha === null || observedAt === null) {
    return item.my_review;
  }
  return { observed_at: observedAt, sha, value: file.verdict };
}

function sharedPrFields(
  item: PullRequestItem,
  context: ProjectionContext,
): Omit<StateMyPullRequest, "base_ref" | "head_ref" | "review"> {
  return {
    ci: item.ci,
    forge: item.forge,
    head_sha: item.head_sha,
    is_draft: item.is_draft,
    mergeable: item.mergeable,
    number: item.number,
    repo: item.repo,
    run_id: context.runs.get(item.work_id)?.run_id ?? null,
    title: item.title,
    unresolved_threads: item.unresolved_threads,
    updated_at: item.updated_at,
    url: item.url,
    work_id: item.work_id,
  };
}

function toReview(
  item: PullRequestItem,
  context: ProjectionContext,
): StateReview {
  return {
    ...sharedPrFields(item, context),
    author: item.author,
    verdict: verdictFor(item, context),
  };
}

function toMyPullRequest(
  item: PullRequestItem,
  context: ProjectionContext,
): StateMyPullRequest {
  return {
    ...sharedPrFields(item, context),
    base_ref: item.base_ref ?? null,
    head_ref: item.head_ref ?? null,
    review: item.review_decision,
  };
}

function toTicket(item: TicketItem, context: ProjectionContext): StateTicket {
  const pr = context.snapshot.ticketPullRequests.get(item.work_id) ?? null;
  return {
    ...item,
    pr,
    run_id: context.runs.get(item.work_id)?.run_id ?? null,
    state:
      item.state === "ready" && pr?.state === "open" ? "started" : item.state,
  };
}

function combineForgeStatus(
  reviews: SourceStatus,
  mine: SourceStatus | null,
): SourceStatus {
  if (mine === null) {
    return reviews;
  }
  const observedAt =
    reviews.ok && !mine.ok
      ? mine.observed_at
      : (reviews.observed_at ?? mine.observed_at);
  return {
    complete: reviews.complete && mine.complete,
    error: reviews.error ?? mine.error,
    observed_at: observedAt,
    ok: reviews.ok && mine.ok,
  };
}

function resolveMapped<Raw, Out>(
  envelope: Readonly<Envelope<Raw>>,
  map: (item: Raw) => Out,
  previous: Readonly<{
    items: readonly Out[];
    status: SourceStatus | undefined;
  }>,
): Resolved<Out> {
  return resolveSource(
    { ...envelope, items: envelope.items.map((item) => map(item)) },
    previous.items,
    previous.status,
  );
}

function projectRepo(
  entry: RepoSnapshot,
  context: ProjectionContext,
): RepoProjection {
  const prev = context.previous;
  const prevSources = prev?.sources.repos[entry.repo];
  const byRepo = <Item extends Readonly<{ repo: Repo }>>(
    list: readonly Item[] | undefined,
  ): Item[] => list?.filter((item) => item.repo === entry.repo) ?? [];
  const reviews = resolveMapped(
    entry.reviews,
    (item) => toReview(item, context),
    { items: byRepo(prev?.reviews), status: prevSources?.forge },
  );
  const myPullRequests: Resolved<StateMyPullRequest> =
    entry.myPullRequests === undefined
      ? { items: [], status: reviews.status }
      : resolveMapped(
          entry.myPullRequests,
          (item) => toMyPullRequest(item, context),
          { items: byRepo(prev?.my_pull_requests), status: prevSources?.forge },
        );
  const tickets = resolveMapped(
    entry.tickets,
    (item) => toTicket(item, context),
    { items: byRepo(prev?.tickets), status: prevSources?.tracker },
  );
  const triage =
    entry.triage === undefined
      ? undefined
      : resolveSource(entry.triage, byRepo(prev?.triage), prevSources?.triage);
  return {
    forgeStatus: combineForgeStatus(
      reviews.status,
      entry.myPullRequests === undefined ? null : myPullRequests.status,
    ),
    myPullRequests,
    repo: entry.repo,
    reviews,
    tickets,
    ...(triage === undefined ? {} : { triage }),
  };
}

function candidate(
  item: StateReview | StateTicket,
  kind: Candidate["kind"],
  sourceOk: boolean,
): Candidate {
  return {
    kind,
    priority: "priority" in item ? item.priority : null,
    repo: item.repo,
    since: item.updated_at,
    source_ok: sourceOk,
    title: item.title,
    work_id: item.work_id,
  };
}

interface CandidateGates {
  readonly closedPullRequests?:
    | ReadonlyMap<WorkId, ClosedTicketPullRequest>
    | undefined;
  readonly unverifiedPullRequests?: ReadonlySet<WorkId> | undefined;
}

function ticketQueueable(
  item: StateTicket,
  runs: ReadonlyMap<string, RunRow>,
  gates: CandidateGates,
): boolean {
  if (
    item.state !== "ready" ||
    item.pr !== null ||
    NON_QUEUEABLE_RUN_STATES.has(runs.get(item.work_id)?.state ?? "") ||
    gates.unverifiedPullRequests?.has(item.work_id) === true
  ) {
    return false;
  }
  const closedPr = gates.closedPullRequests?.get(item.work_id);
  return (
    closedPr === undefined ||
    Date.parse(item.updated_at) > Date.parse(closedPr.cutoff_at)
  );
}

function candidates(
  projections: readonly RepoProjection[],
  runs: ReadonlyMap<string, RunRow>,
  gates: CandidateGates = {},
): Candidate[] {
  const queueable = (workId: string): boolean =>
    !NON_QUEUEABLE_RUN_STATES.has(runs.get(workId)?.state ?? "");
  return projections.flatMap(({ reviews, tickets }) => [
    ...tickets.items
      .filter((item) => ticketQueueable(item, runs, gates))
      .map((item) => candidate(item, "ticket", tickets.status.ok)),
    ...reviews.items
      .filter(
        (item) =>
          !item.is_draft &&
          item.verdict?.sha !== item.head_sha &&
          queueable(item.work_id),
      )
      .map((item) => candidate(item, "review", reviews.status.ok)),
  ]);
}

export type { CandidateGates, ProjectionContext, RepoProjection };
export { candidates, projectRepo };

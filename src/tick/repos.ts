import type {
  Envelope,
  ObservedReview,
  PullRequestItem,
  Repo,
  TicketItem,
  TriageItem,
} from "../contracts.ts";
import type { RepoSnapshot, Snapshot } from "./collect.ts";
import type {
  RunRow,
  SourceStatus,
  State,
  StateMyPullRequest,
  StateReview,
  StateTicket,
} from "./types.ts";
import { parseSha, parseTimestamp } from "../contracts.ts";

const MAX_ERROR_LENGTH = 500;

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

function codexFields(
  item: PullRequestItem,
): Partial<
  Pick<StateMyPullRequest, "codex_review" | "codex_unresolved_threads">
> {
  return {
    ...(item.codex_review === undefined
      ? {}
      : { codex_review: item.codex_review }),
    ...(item.codex_unresolved_threads === undefined
      ? {}
      : { codex_unresolved_threads: item.codex_unresolved_threads }),
  };
}

function toMyPullRequest(
  item: PullRequestItem,
  context: ProjectionContext,
): StateMyPullRequest {
  return {
    ...sharedPrFields(item, context),
    ...codexFields(item),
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
  const ofRepo = <Item extends Readonly<{ repo: Repo }>>(
    list: readonly Item[] | undefined,
  ): Item[] => list?.filter((item) => item.repo === entry.repo) ?? [];
  const reviews = resolveMapped(
    entry.reviews,
    (item) => toReview(item, context),
    { items: ofRepo(prev?.reviews), status: prevSources?.forge },
  );
  const myPullRequests: Resolved<StateMyPullRequest> =
    entry.myPullRequests === undefined
      ? { items: [], status: reviews.status }
      : resolveMapped(
          entry.myPullRequests,
          (item) => toMyPullRequest(item, context),
          { items: ofRepo(prev?.my_pull_requests), status: prevSources?.forge },
        );
  const tickets = resolveMapped(
    entry.tickets,
    (item) => toTicket(item, context),
    { items: ofRepo(prev?.tickets), status: prevSources?.tracker },
  );
  const triage =
    entry.triage === undefined
      ? undefined
      : resolveSource(entry.triage, ofRepo(prev?.triage), prevSources?.triage);
  const forgeStatus = combineForgeStatus(
    reviews.status,
    entry.myPullRequests === undefined ? null : myPullRequests.status,
  );
  return {
    forgeStatus,
    myPullRequests,
    repo: entry.repo,
    reviews,
    tickets,
    ...(triage === undefined ? {} : { triage }),
  };
}

export type { CandidateGates } from "./candidates.ts";
export type { ProjectionContext, RepoProjection };
export { candidates } from "./candidates.ts";
export { projectRepo };

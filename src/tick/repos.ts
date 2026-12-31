import type {
  Envelope,
  ObservedReview,
  PullRequestItem,
  Repo,
} from "../contracts.ts";
import type { RepoSnapshot, Snapshot } from "./collect.ts";
import type {
  RunRow,
  SourceStatus,
  State,
  StateReview,
  StateTicket,
} from "./types.ts";
import { parseSha, parseTimestamp } from "../contracts.ts";
import type { Candidate } from "./plan.ts";

const MAX_ERROR_LENGTH = 500;
const ACTIVE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "uncertain",
]);

interface Resolved<Item> {
  readonly items: readonly Item[];
  readonly status: SourceStatus;
}

interface RepoProjection {
  readonly repo: Repo;
  readonly reviews: Resolved<StateReview>;
  readonly tickets: Resolved<StateTicket>;
}

interface ProjectionContext {
  readonly snapshot: Snapshot;
  readonly previous: State | null;
  readonly runs: ReadonlyMap<string, RunRow>;
}

function failed<Item>(envelope: Readonly<Envelope<Item>>): boolean {
  return (
    !envelope.complete &&
    envelope.items.length === 0 &&
    envelope.errors.length > 0
  );
}

function resolveSource<Item>(
  envelope: Readonly<Envelope<Item>>,
  previousItems: readonly Item[],
  previousStatus: SourceStatus | undefined,
): Resolved<Item> {
  const error = envelope.errors[0]?.message.slice(0, MAX_ERROR_LENGTH) ?? null;
  if (failed(envelope)) {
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

function toReview(
  item: PullRequestItem,
  context: ProjectionContext,
): StateReview {
  return {
    author: item.author,
    ci: item.ci,
    forge: item.forge,
    head_sha: item.head_sha,
    is_draft: item.is_draft,
    number: item.number,
    repo: item.repo,
    run_id: context.runs.get(item.work_id)?.run_id ?? null,
    title: item.title,
    updated_at: item.updated_at,
    url: item.url,
    verdict: verdictFor(item, context),
    work_id: item.work_id,
  };
}

function toTicket(
  entry: RepoSnapshot["tickets"]["items"][number],
  context: ProjectionContext,
): StateTicket {
  return {
    ...entry,
    pr: context.snapshot.ticketPullRequests.get(entry.work_id) ?? null,
    run_id: context.runs.get(entry.work_id)?.run_id ?? null,
  };
}

function projectRepo(
  entry: RepoSnapshot,
  context: ProjectionContext,
): RepoProjection {
  const previousSources = context.previous?.sources.repos[entry.repo];
  return {
    repo: entry.repo,
    reviews: resolveSource(
      {
        ...entry.reviews,
        items: entry.reviews.items.map((item) => toReview(item, context)),
      },
      context.previous?.reviews.filter(
        (review) => review.repo === entry.repo,
      ) ?? [],
      previousSources?.forge,
    ),
    tickets: resolveSource(
      {
        ...entry.tickets,
        items: entry.tickets.items.map((item) => toTicket(item, context)),
      },
      context.previous?.tickets.filter(
        (ticket) => ticket.repo === entry.repo,
      ) ?? [],
      previousSources?.tracker,
    ),
  };
}

function busy(workId: string, runs: ReadonlyMap<string, RunRow>): boolean {
  return ACTIVE_RUN_STATES.has(runs.get(workId)?.state ?? "");
}

function ticketCandidates(
  projection: RepoProjection,
  runs: ReadonlyMap<string, RunRow>,
): Candidate[] {
  return projection.tickets.items
    .filter(
      (ticket) =>
        ticket.state === "ready" &&
        ticket.pr === null &&
        !busy(ticket.work_id, runs),
    )
    .map((ticket) => ({
      kind: "ticket",
      priority: ticket.priority,
      repo: ticket.repo,
      since: ticket.updated_at,
      source_ok: projection.tickets.status.ok,
      title: ticket.title,
      work_id: ticket.work_id,
    }));
}

function reviewCandidates(
  projection: RepoProjection,
  runs: ReadonlyMap<string, RunRow>,
): Candidate[] {
  return projection.reviews.items
    .filter(
      (review) =>
        !review.is_draft &&
        review.verdict?.sha !== review.head_sha &&
        !busy(review.work_id, runs),
    )
    .map((review) => ({
      kind: "review",
      priority: null,
      repo: review.repo,
      since: review.updated_at,
      source_ok: projection.reviews.status.ok,
      title: review.title,
      work_id: review.work_id,
    }));
}

function candidates(
  projections: readonly RepoProjection[],
  runs: ReadonlyMap<string, RunRow>,
): Candidate[] {
  return projections.flatMap((projection) => [
    ...ticketCandidates(projection, runs),
    ...reviewCandidates(projection, runs),
  ]);
}

export type { ProjectionContext, RepoProjection };
export { candidates, projectRepo };

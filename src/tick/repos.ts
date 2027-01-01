import type {
  ClosedTicketPullRequest,
  RunRow,
  SourceStatus,
  State,
  StateReview,
  StateTicket,
} from "./types.ts";
import type {
  Envelope,
  ObservedReview,
  PullRequestItem,
  Repo,
  Timestamp,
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
  readonly reviews: Resolved<StateReview>;
  readonly tickets: Resolved<StateTicket>;
  readonly triage?: Resolved<TriageItem> | undefined;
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
  const triage =
    entry.triage === undefined
      ? undefined
      : resolveSource(
          entry.triage,
          context.previous?.triage?.filter(
            (item) => item.repo === entry.repo,
          ) ?? [],
          previousSources?.triage,
        );
  const base: RepoProjection = {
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
  return triage === undefined ? base : { ...base, triage };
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

function isStrictlyAfter(candidateTs: Timestamp, cutoffTs: Timestamp): boolean {
  const candidateMs = Date.parse(candidateTs);
  const cutoffMs = Date.parse(cutoffTs);
  return (
    !Number.isNaN(candidateMs) &&
    !Number.isNaN(cutoffMs) &&
    candidateMs > cutoffMs
  );
}

function ticketQueueable(
  item: StateTicket,
  runs: ReadonlyMap<string, RunRow>,
  gates: CandidateGates,
): boolean {
  if (item.state !== "ready" || item.pr !== null) {
    return false;
  }
  if (NON_QUEUEABLE_RUN_STATES.has(runs.get(item.work_id)?.state ?? "")) {
    return false;
  }
  if (gates.unverifiedPullRequests?.has(item.work_id) === true) {
    return false;
  }
  const closedPr = gates.closedPullRequests?.get(item.work_id);
  return closedPr === undefined
    ? true
    : isStrictlyAfter(item.updated_at, closedPr.cutoff_at);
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

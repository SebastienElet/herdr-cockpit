import type {
  ClosedTicketPullRequest,
  RunRow,
  StateReview,
  StateTicket,
} from "./types.ts";
import type { Candidate } from "./plan.ts";
import type { RepoProjection } from "./repos.ts";
import type { WorkId } from "../contracts.ts";

const NON_QUEUEABLE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "uncertain",
  "abandoned",
]);

interface CandidateGates {
  readonly closedPullRequests?:
    | ReadonlyMap<WorkId, ClosedTicketPullRequest>
    | undefined;
  readonly unverifiedPullRequests?: ReadonlySet<WorkId> | undefined;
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

export type { CandidateGates };
export { candidates };

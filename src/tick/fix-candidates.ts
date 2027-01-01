import type {
  ClosedTicketPullRequest,
  RunRow,
  StateTicket,
  TicketPullRequest,
} from "./types.ts";
import type {
  CodexReviewStatus,
  Forge,
  Mergeable,
  PullRequestItem,
  PullRequestState,
  Repo,
  Sha,
  Timestamp,
  WorkId,
} from "../contracts.ts";
import type { Candidate } from "./plan.ts";
import type { RepoProjection } from "./repos.ts";
import { workId } from "../contracts.ts";

const ACTIVE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "uncertain",
]);

interface FixCandidateGates {
  readonly autoMergeRepos?: ReadonlySet<Repo> | undefined;
  readonly closedPullRequests?:
    | ReadonlyMap<WorkId, ClosedTicketPullRequest>
    | undefined;
  readonly fixRuns?: ReadonlyMap<string, RunRow> | undefined;
  readonly openTicketPullRequests?:
    | ReadonlyMap<WorkId, PullRequestItem>
    | undefined;
  readonly repoForges?: ReadonlyMap<Repo, Forge> | undefined;
  readonly ticketPullRequests?:
    | ReadonlyMap<WorkId, TicketPullRequest>
    | undefined;
}

interface TrackedFixPr {
  readonly work_id: WorkId;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly head_sha: Sha;
  readonly is_draft: boolean;
  readonly state: PullRequestState;
  readonly mergeable: Mergeable;
  readonly codex_review?: CodexReviewStatus | undefined;
  readonly updated_at: Timestamp;
  readonly source_ok: boolean;
}

function prKey(repo: Repo, number: number): string {
  return `${repo}#${number}`;
}

function prWorkIdFor(forge: Forge, repo: Repo, number: number): WorkId {
  return forge === "bitbucket"
    ? workId.bitbucketPullRequest(repo, number)
    : workId.githubPullRequest(repo, number);
}

function activeTicketPrKeys(
  projections: readonly RepoProjection[],
  runs: ReadonlyMap<string, RunRow>,
  ticketPullRequests: ReadonlyMap<WorkId, TicketPullRequest> | undefined,
): Set<string> {
  const active = new Set<string>();
  for (const projection of projections) {
    for (const ticket of projection.tickets.items) {
      if (
        ticket.pr !== null &&
        ACTIVE_RUN_STATES.has(runs.get(ticket.work_id)?.state ?? "")
      ) {
        active.add(prKey(ticket.repo, ticket.pr.number));
      }
    }
  }
  if (ticketPullRequests !== undefined) {
    for (const [ticketWorkId, pr] of ticketPullRequests) {
      const run = runs.get(ticketWorkId);
      if (run !== undefined && ACTIVE_RUN_STATES.has(run.state)) {
        active.add(prKey(run.repo, pr.number));
      }
    }
  }
  return active;
}

function ticketTrackedPr(
  ticket: StateTicket,
  projection: RepoProjection,
  gates: FixCandidateGates,
): TrackedFixPr | null {
  if (
    ticket.pr === null ||
    gates.closedPullRequests?.has(ticket.work_id) === true
  ) {
    return null;
  }
  const tracked = gates.openTicketPullRequests?.get(ticket.work_id);
  if (tracked !== undefined) {
    return {
      codex_review: tracked.codex_review,
      head_sha: tracked.head_sha,
      is_draft: tracked.is_draft,
      mergeable: tracked.mergeable,
      number: tracked.number,
      repo: tracked.repo,
      source_ok: projection.forgeStatus.ok,
      state: tracked.state,
      title: tracked.title,
      updated_at: tracked.updated_at,
      work_id: tracked.work_id,
    };
  }
  if (ticket.pr.state === "merged" || ticket.pr.state === "closed") {
    return null;
  }
  return {
    head_sha: ticket.pr.head_sha,
    is_draft: false,
    mergeable: ticket.pr.mergeable ?? "unknown",
    number: ticket.pr.number,
    repo: ticket.repo,
    source_ok: projection.forgeStatus.ok,
    state: ticket.pr.state ?? "open",
    title: ticket.title,
    updated_at: ticket.updated_at,
    work_id: prWorkIdFor(
      gates.repoForges?.get(ticket.repo) ?? "github",
      ticket.repo,
      ticket.pr.number,
    ),
  };
}

function collectTrackedPrs(
  projections: readonly RepoProjection[],
  gates: FixCandidateGates,
): Map<WorkId, TrackedFixPr> {
  const byWorkId = new Map<WorkId, TrackedFixPr>();
  for (const projection of projections) {
    for (const item of projection.myPullRequests.items) {
      if (!byWorkId.has(item.work_id)) {
        byWorkId.set(item.work_id, {
          codex_review: item.codex_review,
          head_sha: item.head_sha,
          is_draft: item.is_draft,
          mergeable: item.mergeable,
          number: item.number,
          repo: item.repo,
          source_ok: projection.forgeStatus.ok,
          state: "open",
          title: item.title,
          updated_at: item.updated_at,
          work_id: item.work_id,
        });
      }
    }
    for (const ticket of projection.tickets.items) {
      const entry = ticketTrackedPr(ticket, projection, gates);
      if (entry !== null && !byWorkId.has(entry.work_id)) {
        byWorkId.set(entry.work_id, entry);
      }
    }
  }
  return byWorkId;
}

function fixRunBlocks(
  pr: TrackedFixPr,
  latest: RunRow | undefined,
  latestFix: RunRow | undefined,
): boolean {
  if (latest !== undefined && ACTIVE_RUN_STATES.has(latest.state)) {
    return true;
  }
  if (latestFix === undefined) {
    return false;
  }
  if (ACTIVE_RUN_STATES.has(latestFix.state)) {
    return true;
  }
  if (latestFix.state === "to_resume") {
    return false;
  }
  return latestFix.sha === null || latestFix.sha === pr.head_sha;
}

function fixCandidateEligible(
  pr: TrackedFixPr,
  context: Readonly<{
    autoMergeRepos: ReadonlySet<Repo> | undefined;
    runs: ReadonlyMap<string, RunRow>;
    fixRuns: ReadonlyMap<string, RunRow> | undefined;
    activeTicketPrs: ReadonlySet<string>;
  }>,
): boolean {
  const needsCodexFix =
    pr.codex_review === "findings" &&
    context.autoMergeRepos?.has(pr.repo) === true;
  if (
    pr.state !== "open" ||
    pr.is_draft ||
    (pr.mergeable !== "conflicting" && !needsCodexFix)
  ) {
    return false;
  }
  if (context.activeTicketPrs.has(prKey(pr.repo, pr.number))) {
    return false;
  }
  const latest = context.runs.get(pr.work_id);
  const latestFix =
    context.fixRuns?.get(pr.work_id) ??
    (latest?.kind === "fix" ? latest : undefined);
  return !fixRunBlocks(pr, latest, latestFix);
}

function fixCandidates(
  projections: readonly RepoProjection[],
  runs: ReadonlyMap<string, RunRow>,
  gates: FixCandidateGates,
): Candidate[] {
  const activeTicketPrs = activeTicketPrKeys(
    projections,
    runs,
    gates.ticketPullRequests,
  );
  const tracked = collectTrackedPrs(projections, gates);
  const eligibilityContext = {
    activeTicketPrs,
    autoMergeRepos: gates.autoMergeRepos,
    fixRuns: gates.fixRuns,
    runs,
  };
  return [...tracked.values()]
    .filter((pr) => fixCandidateEligible(pr, eligibilityContext))
    .map((pr) => ({
      kind: "fix" as const,
      priority: null,
      repo: pr.repo,
      since: pr.updated_at,
      source_ok: pr.source_ok,
      title: pr.title,
      work_id: pr.work_id,
    }));
}

export type { FixCandidateGates };
export { fixCandidates };

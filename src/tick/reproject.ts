import type {
  QueueEntry,
  RepoCapacity,
  State,
  StateMyPullRequest,
  StateReview,
  StateTicket,
} from "./types.ts";
import type { Repo, Timestamp } from "../contracts.ts";
import type { Candidate } from "./plan.ts";
import type { EffectiveConfig } from "../overrides/store.ts";
import { plan } from "./plan.ts";

const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

interface StateIndex {
  readonly myPullRequests: ReadonlyMap<string, StateMyPullRequest>;
  readonly reviews: ReadonlyMap<string, StateReview>;
  readonly tickets: ReadonlyMap<string, StateTicket>;
}

function buildRepoCapacities(
  previous: State,
  effective: EffectiveConfig,
): Map<Repo, RepoCapacity> {
  return new Map(
    [...effective.repos].map(([repo, repoConfig]) => [
      repo,
      {
        active: previous.capacity.repos[repo]?.active ?? 0,
        auto_merge: repoConfig.auto_merge,
        auto_rebase: repoConfig.auto_rebase,
        auto_review: repoConfig.auto_review,
        auto_tickets: repoConfig.auto_tickets,
        forge: repoConfig.forge,
        max_active: repoConfig.max_active,
        public: repoConfig.public,
        trusted: repoConfig.trusted,
      },
    ]),
  );
}

function fixSinceFor(
  entry: QueueEntry,
  previous: State,
  index: StateIndex,
): Timestamp {
  const mine = index.myPullRequests.get(entry.work_id);
  if (mine !== undefined) {
    return mine.updated_at;
  }
  const prNumber = Number(PR_NUMBER_RE.exec(entry.work_id)?.groups?.num ?? "0");
  if (Number.isInteger(prNumber) && prNumber >= 1) {
    const ticket = previous.tickets.find(
      (item) => item.repo === entry.repo && item.pr?.number === prNumber,
    );
    if (ticket !== undefined) {
      return ticket.updated_at;
    }
  }
  return previous.generated_at;
}

function sourceOkForEntry(entry: QueueEntry, previous: State): boolean {
  if (!previous.paused && entry.wait !== undefined) {
    return entry.wait?.code !== "source_unavailable";
  }
  const repoSources = previous.sources.repos[entry.repo];
  return entry.kind === "ticket"
    ? (repoSources?.tracker.ok ?? false)
    : (repoSources?.forge.ok ?? false);
}

function candidateForEntry(
  entry: QueueEntry,
  previous: State,
  index: StateIndex,
): Candidate {
  const sourceOk = sourceOkForEntry(entry, previous);
  if (entry.kind === "ticket") {
    const ticket = index.tickets.get(entry.work_id);
    return {
      kind: "ticket",
      priority: ticket?.priority ?? null,
      repo: entry.repo,
      since: ticket?.updated_at ?? previous.generated_at,
      source_ok: sourceOk,
      title: entry.title,
      work_id: entry.work_id,
    };
  }
  if (entry.kind === "review") {
    const review = index.reviews.get(entry.work_id);
    return {
      kind: "review",
      priority: null,
      repo: entry.repo,
      since: review?.updated_at ?? previous.generated_at,
      source_ok: sourceOk,
      title: entry.title,
      work_id: entry.work_id,
    };
  }
  return {
    kind: "fix",
    priority: null,
    repo: entry.repo,
    since: fixSinceFor(entry, previous, index),
    source_ok: sourceOk,
    title: entry.title,
    work_id: entry.work_id,
  };
}

function candidatesFromState(previous: State): Candidate[] {
  const index: StateIndex = {
    myPullRequests: new Map(
      (previous.my_pull_requests ?? []).map((pr) => [pr.work_id, pr]),
    ),
    reviews: new Map(
      previous.reviews.map((review) => [review.work_id, review]),
    ),
    tickets: new Map(
      previous.tickets.map((ticket) => [ticket.work_id, ticket]),
    ),
  };
  return previous.queue.map((entry) =>
    candidateForEntry(entry, previous, index),
  );
}

function reprojectOverrides(
  previous: State,
  effective: EffectiveConfig,
): State {
  const repoCapacities = buildRepoCapacities(previous, effective);
  const queue = plan(candidatesFromState(previous), {
    active: previous.capacity.active,
    max_active: effective.max_active,
    paused: effective.paused,
    pinned_ids: effective.pinned_ids,
    repos: repoCapacities,
  });
  const feedback =
    previous.feedback === undefined || effective.feedback === undefined
      ? previous.feedback
      : {
          ...previous.feedback,
          mode: effective.feedback.mode,
          targets: {
            cockpit_repo: effective.feedback.cockpit_repo,
            harness_repo: effective.feedback.harness_repo,
          },
        };
  return {
    ...previous,
    capacity: {
      active: previous.capacity.active,
      max_active: effective.max_active,
      repos: Object.fromEntries(repoCapacities),
    },
    ...(feedback === undefined ? {} : { feedback }),
    paused: effective.paused,
    queue,
  };
}

export { reprojectOverrides };

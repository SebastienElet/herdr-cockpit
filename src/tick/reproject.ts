import type {
  QueueEntry,
  RepoCapacity,
  State,
  StateReview,
  StateTicket,
} from "./types.ts";
import type { Candidate } from "./plan.ts";
import type { EffectiveConfig } from "../overrides/store.ts";
import type { Repo } from "../contracts.ts";
import { plan } from "./plan.ts";

interface StateIndex {
  readonly tickets: ReadonlyMap<string, StateTicket>;
  readonly reviews: ReadonlyMap<string, StateReview>;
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
        auto_review: repoConfig.auto_review,
        auto_tickets: repoConfig.auto_tickets,
        max_active: repoConfig.max_active,
        public: repoConfig.public,
      },
    ]),
  );
}

function candidateForEntry(
  entry: QueueEntry,
  previous: State,
  index: StateIndex,
): Candidate | null {
  if (entry.kind === "ticket") {
    const ticket = index.tickets.get(entry.work_id);
    return {
      kind: "ticket",
      priority: ticket?.priority ?? null,
      repo: entry.repo,
      since: ticket?.updated_at ?? previous.generated_at,
      source_ok: previous.sources.repos[entry.repo]?.tracker.ok ?? false,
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
      source_ok: previous.sources.repos[entry.repo]?.forge.ok ?? false,
      title: entry.title,
      work_id: entry.work_id,
    };
  }
  return null;
}

function candidatesFromState(previous: State): Candidate[] {
  const index: StateIndex = {
    reviews: new Map(
      previous.reviews.map((review) => [review.work_id, review]),
    ),
    tickets: new Map(
      previous.tickets.map((ticket) => [ticket.work_id, ticket]),
    ),
  };
  const result: Candidate[] = [];
  for (const entry of previous.queue) {
    const candidate = candidateForEntry(entry, previous, index);
    if (candidate !== null) {
      result.push(candidate);
    }
  }
  return result;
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
  return {
    ...previous,
    capacity: {
      active: previous.capacity.active,
      max_active: effective.max_active,
      repos: Object.fromEntries(repoCapacities),
    },
    paused: effective.paused,
    queue,
  };
}

export { reprojectOverrides };

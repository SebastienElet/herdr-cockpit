import type { Priority, Repo, Timestamp, WorkId } from "../contracts.ts";
import type { QueueEntry } from "./types.ts";

const MAX_QUEUE = 100;
const RANK_PINNED = 0;
const RANK_REVIEW_OR_FIX = 1.5;
const PRIORITY_RANK: Readonly<Record<string, number>> = {
  P0: 1,
  P1: 2,
  P2: 3,
  P3: 4,
};
const RANK_NONE = 5;

interface Candidate {
  readonly work_id: WorkId;
  readonly kind: "ticket" | "review" | "fix";
  readonly repo: Repo;
  readonly title: string;
  readonly priority: Priority;
  readonly since: Timestamp;
  readonly source_ok: boolean;
}

interface Capacity {
  readonly paused: boolean;
  readonly max_active: number;
  readonly active: number;
  readonly pinned_ids: readonly string[];
  readonly repos: ReadonlyMap<
    Repo,
    { readonly max_active: number; readonly active: number }
  >;
}

function rankOf(candidate: Candidate, pinned: readonly string[]): number {
  if (pinned.includes(candidate.work_id)) {
    return RANK_PINNED;
  }
  if (candidate.kind === "review" || candidate.kind === "fix") {
    return RANK_REVIEW_OR_FIX;
  }
  return PRIORITY_RANK[candidate.priority ?? ""] ?? RANK_NONE;
}

function compare(
  left: Candidate,
  right: Candidate,
  pinned: readonly string[],
): number {
  return (
    rankOf(left, pinned) - rankOf(right, pinned) ||
    pinned.indexOf(left.work_id) - pinned.indexOf(right.work_id) ||
    left.since.localeCompare(right.since) ||
    left.repo.localeCompare(right.repo) ||
    left.work_id.localeCompare(right.work_id)
  );
}

function waitReason(
  candidate: Candidate,
  capacity: Capacity,
  used: Readonly<{ global: number; repo: ReadonlyMap<Repo, number> }>,
): string | null {
  if (capacity.paused) {
    return "Pause active";
  }
  if (!candidate.source_ok) {
    return "Source indisponible";
  }
  if (used.global >= capacity.max_active) {
    return `Plafond ce Mac atteint (${used.global}/${capacity.max_active})`;
  }
  const repo = capacity.repos.get(candidate.repo);
  const repoUsed = used.repo.get(candidate.repo) ?? 0;
  if (repo === undefined || repoUsed >= repo.max_active) {
    return `Plafond dépôt atteint (${repoUsed}/${repo?.max_active ?? 0})`;
  }
  return null;
}

function plan(
  candidates: readonly Candidate[],
  capacity: Capacity,
): QueueEntry[] {
  const used = {
    global: capacity.active,
    repo: new Map(
      [...capacity.repos].map(([repo, value]) => [repo, value.active]),
    ),
  };
  return candidates
    .toSorted((left, right) => compare(left, right, capacity.pinned_ids))
    .slice(0, MAX_QUEUE)
    .map((candidate, index) => {
      const reason = waitReason(candidate, capacity, used);
      if (reason === null) {
        used.global += 1;
        used.repo.set(candidate.repo, (used.repo.get(candidate.repo) ?? 0) + 1);
      }
      return {
        kind: candidate.kind,
        launchable: reason === null,
        pinned: capacity.pinned_ids.includes(candidate.work_id),
        rank: index + 1,
        repo: candidate.repo,
        title: candidate.title,
        wait_reason: reason,
        work_id: candidate.work_id,
      };
    });
}

export type { Candidate, Capacity };
export { plan };

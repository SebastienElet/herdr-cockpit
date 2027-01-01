declare const brand: unique symbol;
type Brand<Value, Name extends string> = Value & { readonly [brand]: Name };

type Repo = Brand<string, "Repo">;
type WorkId = Brand<string, "WorkId">;
type Sha = Brand<string, "Sha">;
type Timestamp = Brand<string, "Timestamp">;

type Forge = "github" | "bitbucket";
type Tracker = "github" | "linear";
type Ci = "pass" | "fail" | "pending" | "none" | "unknown";
type Mergeable = "mergeable" | "conflicting" | "unknown";
type CodexReviewStatus = "clear" | "pending" | "findings" | "unknown";
type TicketState = "ready" | "started" | "blocked" | "closed" | "unknown";
type Priority = "P0" | "P1" | "P2" | "P3" | null;
type Verdict = "approved" | "changes-needed" | "commented";
type ReviewDecision = "approved" | "changes-needed" | "pending" | "none";
type PullRequestState = "open" | "merged" | "closed";
type ErrorCode =
  | "invalid_config"
  | "source"
  | "auth"
  | "timeout"
  | "partial"
  | "schema"
  | "conflict"
  | "uncertain";

interface SourceError {
  readonly source: string;
  readonly code: ErrorCode;
  readonly message: string;
}

interface Envelope<Item> {
  readonly v: 1;
  readonly source: string;
  readonly observed_at: Timestamp;
  readonly complete: boolean;
  readonly items: readonly Item[];
  readonly errors: readonly SourceError[];
}

interface TicketItem {
  readonly work_id: WorkId;
  readonly tracker: Tracker;
  readonly repo: Repo;
  readonly key: string;
  readonly title: string;
  readonly url: string;
  readonly state: TicketState;
  readonly priority: Priority;
  readonly blocked_by: readonly WorkId[];
  readonly updated_at: Timestamp;
}

interface TriageItem {
  readonly work_id: WorkId;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly created_at: Timestamp;
  readonly labels: readonly string[];
  readonly body_excerpt: string;
}

interface ObservedReview {
  readonly value: Verdict;
  readonly sha: Sha;
  readonly observed_at: Timestamp;
}

interface PullRequestItem {
  readonly work_id: WorkId;
  readonly forge: Forge;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly base_ref?: string | undefined;
  readonly codex_review?: CodexReviewStatus | undefined;
  readonly codex_unresolved_threads?: number | undefined;
  readonly created_at?: Timestamp | undefined;
  readonly head_ref?: string | undefined;
  readonly head_sha: Sha;
  readonly is_draft: boolean;
  readonly state: PullRequestState;
  readonly ci: Ci;
  readonly mergeable: Mergeable;
  readonly unresolved_threads: number;
  readonly review_decision: ReviewDecision;
  readonly my_review: ObservedReview | null;
  readonly updated_at: Timestamp;
  readonly merged_at?: Timestamp | undefined;
  readonly closed_at?: Timestamp | undefined;
}

const EXIT = {
  ok: 0,
  usage: 2,
  source: 3,
  partial: 4,
  conflict: 5,
  uncertain: 6,
} as const;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const LINEAR_KEY_PATTERN = /^[A-Z][A-Z0-9]*-[1-9][0-9]*$/u;

function parseRepo(value: string): Repo | null {
  return REPO_PATTERN.test(value) ? (value as Repo) : null;
}

function parseSha(value: string): Sha | null {
  return SHA_PATTERN.test(value) ? (value as Sha) : null;
}

function timestamp(date: Readonly<Date>): Timestamp {
  return date.toISOString() as Timestamp;
}

function parseTimestamp(value: string): Timestamp | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : timestamp(date);
}

function pullRequestFinishedAt(
  pr: PullRequestItem,
  now: Readonly<Date>,
): Timestamp | null {
  if (pr.state === "merged") {
    return pr.merged_at ?? pr.closed_at ?? timestamp(now);
  }
  if (pr.state === "closed") {
    return pr.closed_at ?? timestamp(now);
  }
  return null;
}

const workId = {
  arbitrate: (repo: Repo): WorkId => `arbitrate:${repo}` as WorkId,
  bitbucketPullRequest: (repo: Repo, number: number): WorkId =>
    `bitbucket:${repo}/pull-requests/${number}` as WorkId,
  githubIssue: (repo: Repo, number: number): WorkId =>
    `github:${repo}/issues/${number}` as WorkId,
  githubPullRequest: (repo: Repo, number: number): WorkId =>
    `github:${repo}/pull/${number}` as WorkId,
  linear: (key: string): WorkId | null =>
    LINEAR_KEY_PATTERN.test(key) ? (`linear:${key}` as WorkId) : null,
};

export type {
  Ci,
  CodexReviewStatus,
  Envelope,
  ErrorCode,
  Forge,
  Mergeable,
  ObservedReview,
  Priority,
  PullRequestItem,
  PullRequestState,
  Repo,
  ReviewDecision,
  Sha,
  SourceError,
  TicketItem,
  TicketState,
  Timestamp,
  Tracker,
  TriageItem,
  Verdict,
  WorkId,
};
export {
  EXIT,
  parseRepo,
  parseSha,
  parseTimestamp,
  pullRequestFinishedAt,
  timestamp,
  workId,
};

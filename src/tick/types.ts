import type {
  Ci,
  CodexReviewStatus,
  Envelope,
  Forge,
  Mergeable,
  ObservedReview,
  PullRequestItem,
  PullRequestState,
  Repo,
  ReviewDecision,
  Sha,
  SourceError,
  TicketItem,
  Timestamp,
  TriageItem,
  Verdict,
  WorkId,
} from "../contracts.ts";
import type { EffectiveRepo } from "../overrides/store.ts";
import type { InterventionProposal } from "../arbitrate/store.ts";
import type { Io } from "../tool.ts";
import type { ProductOption } from "../arbitrate/inbox.ts";

type RunKind = "ticket" | "review" | "fix" | "arbitrate";
type RunState =
  | "reserved"
  | "launching"
  | "active"
  | "finished"
  | "closed"
  | "uncertain"
  | "lost"
  | "abandoned"
  | "to_resume";

interface SourceStatus {
  readonly observed_at: Timestamp | null;
  readonly ok: boolean;
  readonly complete: boolean;
  readonly error: string | null;
}

interface RunRow {
  readonly run_id: string;
  readonly work_id: WorkId;
  readonly attempt: number;
  readonly kind: RunKind;
  readonly repo: Repo;
  readonly sha: Sha | null;
  readonly terminal_id: string | null;
  readonly state: RunState;
  readonly verdict: Verdict | null;
  readonly started_at: Timestamp;
  readonly updated_at: Timestamp;
}

interface TicketPullRequest {
  readonly number: number;
  readonly url: string;
  readonly head_sha: Sha;
  readonly ci: Ci;
  readonly review: ReviewDecision;
  readonly state?: PullRequestState | undefined;
  readonly mergeable?: Mergeable | undefined;
  readonly unresolved_threads?: number | undefined;
}

interface ClosedTicketPullRequest extends TicketPullRequest {
  readonly state: "merged" | "closed";
  readonly cutoff_at: Timestamp;
}

interface StateTicket extends TicketItem {
  readonly run_id: string | null;
  readonly pr: TicketPullRequest | null;
}

interface StateReview {
  readonly work_id: WorkId;
  readonly forge: Forge;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly head_sha: Sha;
  readonly is_draft: boolean;
  readonly ci: Ci;
  readonly mergeable?: Mergeable | undefined;
  readonly unresolved_threads?: number | undefined;
  readonly updated_at: Timestamp;
  readonly run_id: string | null;
  readonly verdict: ObservedReview | null;
}

interface StateMyPullRequest {
  readonly work_id: WorkId;
  readonly forge: Forge;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly head_ref: string | null;
  readonly base_ref: string | null;
  readonly head_sha: Sha;
  readonly is_draft: boolean;
  readonly ci: Ci;
  readonly review: ReviewDecision;
  readonly mergeable: Mergeable;
  readonly unresolved_threads: number;
  readonly codex_review?: CodexReviewStatus | undefined;
  readonly codex_unresolved_threads?: number | undefined;
  readonly updated_at: Timestamp;
  readonly run_id: string | null;
}

interface StateAutoMergedPullRequest {
  readonly work_id: WorkId;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly head_sha: Sha;
  readonly merged_at: Timestamp;
}

interface QueueEntry {
  readonly rank: number;
  readonly work_id: WorkId;
  readonly kind: "ticket" | "review" | "fix";
  readonly repo: Repo;
  readonly title: string;
  readonly pinned: boolean;
  readonly launchable: boolean;
  readonly wait_reason: string | null;
}

interface RepoCapacity {
  readonly max_active: number;
  readonly active: number;
  readonly public: boolean;
  readonly trusted?: boolean | undefined;
  readonly auto_tickets: boolean;
  readonly auto_review: boolean;
  readonly auto_rebase?: boolean | undefined;
  readonly auto_merge?: boolean | undefined;
  readonly forge?: Forge | undefined;
}

type InterventionCategory =
  | "decision"
  | "human_action"
  | "validation"
  | "external_wait";

type InterventionDelivery =
  | "none"
  | "sending"
  | "sent"
  | "applied"
  | "uncertain"
  | "stale";

interface StateProductInfo {
  readonly id: string;
  readonly project: string;
  readonly revision: string;
  readonly affects: readonly string[];
  readonly unlocks: readonly string[];
  readonly options: readonly ProductOption[];
}

interface StatePruneFailureInfo {
  readonly path: string;
  readonly reason: string;
}

interface StateIntervention {
  readonly fingerprint: string;
  readonly category: InterventionCategory;
  readonly origin: "agent" | "product";
  readonly repo: Repo | null;
  readonly terminal_id: string | null;
  readonly title: string;
  readonly body: string;
  readonly delivery: InterventionDelivery;
  readonly observed_at: Timestamp;
  readonly prune_failure?: StatePruneFailureInfo | null;
  readonly product?: StateProductInfo | null;
  readonly proposal?: InterventionProposal | null;
}

interface ArbitratorStatus {
  readonly full_auto_available: boolean;
  readonly full_auto_blockers: readonly string[];
  readonly active_repos: readonly Repo[];
}

interface State {
  readonly v: 1;
  readonly generated_at: Timestamp;
  readonly paused: boolean;
  readonly capacity: {
    readonly max_active: number;
    readonly active: number;
    readonly repos: Readonly<Record<string, RepoCapacity>>;
  };
  readonly sources: {
    readonly hc: SourceStatus;
    readonly inbox: SourceStatus;
    readonly repos: Readonly<
      Record<
        string,
        {
          readonly forge: SourceStatus;
          readonly tracker: SourceStatus;
          readonly triage?: SourceStatus | undefined;
        }
      >
    >;
  };
  readonly queue: readonly QueueEntry[];
  readonly tickets: readonly StateTicket[];
  readonly reviews: readonly StateReview[];
  readonly my_pull_requests?: readonly StateMyPullRequest[];
  readonly auto_merged_pull_requests?: readonly StateAutoMergedPullRequest[];
  readonly triage?: readonly TriageItem[] | undefined;
  readonly runs: readonly RunRow[];
  readonly arbitrator?: ArbitratorStatus;
  readonly interventions: readonly StateIntervention[];
  readonly errors: readonly SourceError[];
}

interface Sources {
  readonly listReviews: (
    repo: Repo,
    config: EffectiveRepo,
    io: Io,
  ) => Promise<Envelope<PullRequestItem>>;
  readonly listMyPullRequests?: (
    repo: Repo,
    config: EffectiveRepo,
    io: Io,
  ) => Promise<Envelope<PullRequestItem>>;
  readonly getPullRequest: (
    target: {
      readonly repo: Repo;
      readonly config: EffectiveRepo;
      readonly number: number;
    },
    io: Io,
  ) => Promise<Envelope<PullRequestItem>>;
  readonly listTickets: (
    repo: Repo,
    config: EffectiveRepo,
    io: Io,
  ) => Promise<Envelope<TicketItem>>;
  readonly listTriage?:
    | ((
        repo: Repo,
        config: EffectiveRepo,
        io: Io,
      ) => Promise<Envelope<TriageItem>>)
    | undefined;
}

export type {
  ArbitratorStatus,
  ClosedTicketPullRequest,
  InterventionCategory,
  InterventionDelivery,
  StateProductInfo,
  StatePruneFailureInfo,
  QueueEntry,
  RepoCapacity,
  RunKind,
  RunRow,
  RunState,
  Sources,
  SourceStatus,
  State,
  StateAutoMergedPullRequest,
  StateIntervention,
  StateMyPullRequest,
  StateReview,
  StateTicket,
  TicketPullRequest,
};

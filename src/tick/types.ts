import type {
  Envelope,
  PullRequestItem,
  Repo,
  TicketItem,
  Timestamp,
  TriageItem,
} from "../contracts.ts";
import type {
  activityEntrySchema,
  activityEventSchema,
  activityReasonCodeSchema,
  activityWorkKindSchema,
  arbitratorStatusSchema,
  feedbackModeSchema,
  feedbackMotifSchema,
  feedbackSuggestedTargetSchema,
  feedbackTargetSchema,
  fullAutoBlockerCodeSchema,
  interventionCategorySchema,
  interventionDeliverySchema,
  interventionReasonCodeSchema,
  interventionReasonSchema,
  queueEntrySchema,
  queueWaitSchema,
  repoCapacitySchema,
  runInterventionReasonCodeSchema,
  runKindSchema,
  runRowSchema,
  runStateSchema,
  sourceStatusSchema,
  stateAgentOptionSchema,
  stateAutoMergedPullRequestSchema,
  stateFeedbackCandidateSchema,
  stateFeedbackSchema,
  stateFeedbackTargetsSchema,
  stateInterventionSchema,
  stateMyPullRequestSchema,
  stateProductInfoSchema,
  statePruneFailureInfoSchema,
  stateReviewSchema,
  stateSchema,
  stateTicketSchema,
  terminalInterventionReasonCodeSchema,
  ticketPullRequestSchema,
} from "./schemas.ts";
import type { EffectiveRepo } from "../overrides/store.ts";
import type { Io } from "../tool.ts";
import type { z } from "zod";

type ActivityEvent = z.infer<typeof activityEventSchema>;
type ActivityReasonCode = z.infer<typeof activityReasonCodeSchema>;
type ActivityWorkKind = z.infer<typeof activityWorkKindSchema>;
type ActivityEntry = z.infer<typeof activityEntrySchema>;
type RunKind = z.infer<typeof runKindSchema>;
type RunState = z.infer<typeof runStateSchema>;
type SourceStatus = z.infer<typeof sourceStatusSchema>;
type RunRow = z.infer<typeof runRowSchema>;
type TicketPullRequest = z.infer<typeof ticketPullRequestSchema>;
type ClosedTicketPullRequest = TicketPullRequest & {
  readonly state: "merged" | "closed";
  readonly cutoff_at: Timestamp;
};
type StateTicket = z.infer<typeof stateTicketSchema>;
type StateReview = z.infer<typeof stateReviewSchema>;
type StateMyPullRequest = z.infer<typeof stateMyPullRequestSchema>;
type StateAutoMergedPullRequest = z.infer<
  typeof stateAutoMergedPullRequestSchema
>;
type QueueWait = z.infer<typeof queueWaitSchema>;
type QueueEntry = z.infer<typeof queueEntrySchema>;
type RepoCapacity = z.infer<typeof repoCapacitySchema>;
type InterventionCategory = z.infer<typeof interventionCategorySchema>;
type InterventionDelivery = z.infer<typeof interventionDeliverySchema>;
type RunInterventionReasonCode = z.infer<
  typeof runInterventionReasonCodeSchema
>;
type TerminalInterventionReasonCode = z.infer<
  typeof terminalInterventionReasonCodeSchema
>;
type InterventionReasonCode = z.infer<typeof interventionReasonCodeSchema>;
type InterventionReason = z.infer<typeof interventionReasonSchema>;
type FullAutoBlockerCode = z.infer<typeof fullAutoBlockerCodeSchema>;
type StateProductInfo = z.infer<typeof stateProductInfoSchema>;
type StateAgentOption = z.infer<typeof stateAgentOptionSchema>;
type StatePruneFailureInfo = z.infer<typeof statePruneFailureInfoSchema>;
type StateIntervention = z.infer<typeof stateInterventionSchema>;
type FeedbackMode = z.infer<typeof feedbackModeSchema>;
type FeedbackTarget = z.infer<typeof feedbackTargetSchema>;
type FeedbackSuggestedTarget = z.infer<typeof feedbackSuggestedTargetSchema>;
type FeedbackMotif = z.infer<typeof feedbackMotifSchema>;
type StateFeedbackTargets = z.infer<typeof stateFeedbackTargetsSchema>;
type StateFeedbackCandidate = z.infer<typeof stateFeedbackCandidateSchema>;
type StateFeedback = z.infer<typeof stateFeedbackSchema>;
interface FeedbackRecordRow {
  readonly fingerprint: string;
  readonly status: "reported" | "dismissed";
  readonly target: FeedbackTarget | null;
  readonly target_repo: Repo | null;
  readonly issue_url: string | null;
  readonly title: string | null;
  readonly recorded_at: Timestamp;
}
type ArbitratorStatus = z.infer<typeof arbitratorStatusSchema>;
type State = z.infer<typeof stateSchema>;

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
  ActivityEntry,
  ActivityEvent,
  ActivityReasonCode,
  ActivityWorkKind,
  ArbitratorStatus,
  ClosedTicketPullRequest,
  FeedbackMode,
  FeedbackMotif,
  FeedbackRecordRow,
  FeedbackSuggestedTarget,
  FeedbackTarget,
  FullAutoBlockerCode,
  InterventionCategory,
  InterventionDelivery,
  InterventionReason,
  InterventionReasonCode,
  QueueEntry,
  QueueWait,
  RepoCapacity,
  RunInterventionReasonCode,
  RunKind,
  RunRow,
  RunState,
  SourceStatus,
  Sources,
  State,
  StateAgentOption,
  StateAutoMergedPullRequest,
  StateFeedback,
  StateFeedbackCandidate,
  StateFeedbackTargets,
  StateIntervention,
  StateMyPullRequest,
  StateProductInfo,
  StatePruneFailureInfo,
  StateReview,
  StateTicket,
  TerminalInterventionReasonCode,
  TicketPullRequest,
};

import { MAX_ACTIVITY, activityEntrySchema } from "./schema-activity.ts";
import {
  arbitratorStatusSchema,
  queueWaitSchema,
  stateInterventionSchema,
} from "./schema-interventions.ts";
import {
  boundedRepoRecord,
  ciSchema,
  codexReviewSchema,
  countSchema,
  forgeSchema,
  mergeableSchema,
  positiveIntSchema,
  pullRequestStateSchema,
  repoSchema,
  reviewDecisionSchema,
  runIdSchema,
  runRowSchema,
  shaSchema,
  sourceErrorSchema,
  sourceStatusSchema,
  stateWorkIdSchema,
  timestampSchema,
  titleSchema,
  trackerSchema,
  urlSchema,
  verdictSchema,
} from "./schema-primitives.ts";
import { stateFeedbackSchema } from "./schema-feedback.ts";
import { z } from "zod";

const MAX_QUEUE = 100;
const MAX_TICKETS = 300;
const MAX_REVIEWS = 300;
const MAX_MY_PULL_REQUESTS = 100;
const MAX_AUTO_MERGES = 50;
const MAX_TRIAGE = 100;
const MAX_RUNS = 100;
const MAX_INTERVENTIONS = 50;
const MAX_ERRORS = 50;
const MAX_BLOCKERS = 20;
const MAX_LABELS = 20;
const MAX_WAIT_REASON_LENGTH = 200;
const MAX_TICKET_KEY_LENGTH = 32;
const MAX_AUTHOR_LENGTH = 100;
const MAX_REF_LENGTH = 255;
const MAX_LABEL_LENGTH = 100;
const MAX_BODY_EXCERPT_LENGTH = 280;

const repoCapacitySchema = z
  .strictObject({
    active: countSchema,
    auto_merge: z.boolean().optional(),
    auto_rebase: z.boolean().optional(),
    auto_review: z.boolean(),
    auto_tickets: z.boolean(),
    checkout: z.string().min(1).optional(),
    forge: forgeSchema.optional(),
    max_active: countSchema,
    public: z.boolean(),
    trusted: z.boolean().optional(),
  })
  .readonly();

const repoSourcesSchema = z
  .strictObject({
    forge: sourceStatusSchema,
    tracker: sourceStatusSchema,
    triage: sourceStatusSchema.optional(),
  })
  .readonly();

const queueEntrySchema = z
  .strictObject({
    kind: z.enum(["ticket", "review", "fix"]),
    launchable: z.boolean(),
    pinned: z.boolean(),
    rank: positiveIntSchema,
    repo: repoSchema,
    title: titleSchema,
    wait: queueWaitSchema.nullable().optional(),
    wait_reason: z.string().min(1).max(MAX_WAIT_REASON_LENGTH).nullable(),
    work_id: stateWorkIdSchema,
  })
  .readonly();

const ticketPullRequestSchema = z
  .strictObject({
    ci: ciSchema,
    head_sha: shaSchema,
    mergeable: mergeableSchema.optional(),
    number: positiveIntSchema,
    review: reviewDecisionSchema,
    state: pullRequestStateSchema.optional(),
    unresolved_threads: countSchema.optional(),
    url: urlSchema,
  })
  .readonly();

const stateTicketSchema = z
  .strictObject({
    blocked_by: z.array(stateWorkIdSchema).max(MAX_BLOCKERS).readonly(),
    key: z.string().min(1).max(MAX_TICKET_KEY_LENGTH),
    pr: ticketPullRequestSchema.nullable(),
    priority: z.enum(["P0", "P1", "P2", "P3"]).nullable(),
    repo: repoSchema,
    run_id: runIdSchema.nullable(),
    state: z.enum(["ready", "started", "blocked", "closed", "unknown"]),
    title: titleSchema,
    tracker: trackerSchema,
    updated_at: timestampSchema,
    url: urlSchema,
    work_id: stateWorkIdSchema,
  })
  .readonly();

const observedReviewSchema = z
  .strictObject({
    observed_at: timestampSchema,
    sha: shaSchema,
    value: verdictSchema,
  })
  .readonly();

const stateReviewSchema = z
  .strictObject({
    author: z.string().min(1).max(MAX_AUTHOR_LENGTH),
    ci: ciSchema,
    forge: forgeSchema,
    head_sha: shaSchema,
    is_draft: z.boolean(),
    mergeable: mergeableSchema.optional(),
    number: positiveIntSchema,
    repo: repoSchema,
    run_id: runIdSchema.nullable(),
    title: titleSchema,
    unresolved_threads: countSchema.optional(),
    updated_at: timestampSchema,
    url: urlSchema,
    verdict: observedReviewSchema.nullable(),
    work_id: stateWorkIdSchema,
  })
  .readonly();

const stateMyPullRequestSchema = z
  .strictObject({
    base_ref: z.string().min(1).max(MAX_REF_LENGTH).nullable(),
    ci: ciSchema,
    codex_review: codexReviewSchema.optional(),
    codex_unresolved_threads: countSchema.optional(),
    forge: forgeSchema,
    head_ref: z.string().min(1).max(MAX_REF_LENGTH).nullable(),
    head_sha: shaSchema,
    is_draft: z.boolean(),
    mergeable: mergeableSchema,
    number: positiveIntSchema,
    repo: repoSchema,
    review: reviewDecisionSchema,
    run_id: runIdSchema.nullable(),
    title: titleSchema,
    unresolved_threads: countSchema,
    updated_at: timestampSchema,
    url: urlSchema,
    work_id: stateWorkIdSchema,
  })
  .readonly();

const stateAutoMergedPullRequestSchema = z
  .strictObject({
    head_sha: shaSchema,
    merged_at: timestampSchema,
    number: positiveIntSchema,
    repo: repoSchema,
    title: titleSchema,
    url: urlSchema,
    work_id: stateWorkIdSchema,
  })
  .readonly();

const triageItemSchema = z
  .strictObject({
    author: z.string().min(1).max(MAX_AUTHOR_LENGTH),
    body_excerpt: z.string().max(MAX_BODY_EXCERPT_LENGTH),
    created_at: timestampSchema,
    labels: z
      .array(z.string().min(1).max(MAX_LABEL_LENGTH))
      .max(MAX_LABELS)
      .readonly(),
    number: positiveIntSchema,
    repo: repoSchema,
    title: titleSchema,
    url: urlSchema,
    work_id: stateWorkIdSchema,
  })
  .readonly();

const stateSchema = z
  .strictObject({
    activity: z
      .array(activityEntrySchema)
      .max(MAX_ACTIVITY)
      .readonly()
      .optional(),
    arbitrator: arbitratorStatusSchema.optional(),
    auto_merged_pull_requests: z
      .array(stateAutoMergedPullRequestSchema)
      .max(MAX_AUTO_MERGES)
      .readonly()
      .optional(),
    capacity: z
      .strictObject({
        active: countSchema,
        max_active: countSchema,
        repos: boundedRepoRecord(repoCapacitySchema),
      })
      .readonly(),
    errors: z.array(sourceErrorSchema).max(MAX_ERRORS).readonly(),
    feedback: stateFeedbackSchema.optional(),
    generated_at: timestampSchema,
    interventions: z
      .array(stateInterventionSchema)
      .max(MAX_INTERVENTIONS)
      .readonly(),
    my_pull_requests: z
      .array(stateMyPullRequestSchema)
      .max(MAX_MY_PULL_REQUESTS)
      .readonly()
      .optional(),
    paused: z.boolean(),
    queue: z.array(queueEntrySchema).max(MAX_QUEUE).readonly(),
    reviews: z.array(stateReviewSchema).max(MAX_REVIEWS).readonly(),
    runs: z.array(runRowSchema).max(MAX_RUNS).readonly(),
    sources: z
      .strictObject({
        hc: sourceStatusSchema,
        inbox: sourceStatusSchema,
        repos: boundedRepoRecord(repoSourcesSchema),
      })
      .readonly(),
    tickets: z.array(stateTicketSchema).max(MAX_TICKETS).readonly(),
    triage: z.array(triageItemSchema).max(MAX_TRIAGE).readonly().optional(),
    v: z.literal(1),
  })
  .readonly();

export type {
  RunResult,
  VerdictFile,
  VerdictFinding,
} from "./schema-primitives.ts";
export {
  formatSchemaError,
  runKindSchema,
  runResultSchema,
  runRowSchema,
  runStateSchema,
  sourceStatusSchema,
  verdictFileSchema,
} from "./schema-primitives.ts";
export {
  arbitratorStatusSchema,
  fullAutoBlockerCodeSchema,
  interventionCategorySchema,
  interventionDeliverySchema,
  interventionReasonCodeSchema,
  interventionReasonSchema,
  queueWaitSchema,
  runInterventionReasonCodeSchema,
  stateAgentOptionSchema,
  stateInterventionSchema,
  stateProductInfoSchema,
  statePruneFailureInfoSchema,
  terminalInterventionReasonCodeSchema,
} from "./schema-interventions.ts";
export {
  activityEntrySchema,
  activityEventSchema,
  activityReasonCodeSchema,
  activityWorkKindSchema,
} from "./schema-activity.ts";
export {
  feedbackModeSchema,
  feedbackMotifSchema,
  feedbackSuggestedTargetSchema,
  feedbackTargetSchema,
  stateFeedbackCandidateSchema,
  stateFeedbackSchema,
  stateFeedbackTargetsSchema,
} from "./schema-feedback.ts";
export {
  queueEntrySchema,
  repoCapacitySchema,
  stateAutoMergedPullRequestSchema,
  stateMyPullRequestSchema,
  stateReviewSchema,
  stateSchema,
  stateTicketSchema,
  ticketPullRequestSchema,
};

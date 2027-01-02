import {
  positiveIntSchema,
  repoSchema,
  runIdSchema,
  shaSchema,
  stateWorkIdSchema,
  timestampSchema,
  titleSchema,
  urlSchema,
} from "./schema-primitives.ts";
import { z } from "zod";

const MAX_FEEDBACK_CANDIDATES = 25;
const MAX_FEEDBACK_REASON_LENGTH = 500;
const MAX_VERSION_LENGTH = 64;
const MAX_HARNESS_FP_LENGTH = 80;
const FINGERPRINT_PATTERN = /^[0-9a-f]{16,64}$/u;

const feedbackModeSchema = z.enum(["manual", "auto"]);
const feedbackTargetSchema = z.enum(["cockpit", "harness", "current_repo"]);
const feedbackSuggestedTargetSchema = z.enum(["cockpit", "harness"]);

const feedbackMotifSchema = z.enum([
  "prune_failed",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
  "source_error",
  "review_no_verdict",
  "run_no_pr",
  "run_no_change",
  "run_blocked",
  "fix_no_push",
  "post_pr_fix_cycle",
  "terminal_blocked",
  "terminal_auth",
  "terminal_trust",
  "terminal_error",
  "terminal_status",
  "intervention_recurring",
]);

const stateFeedbackTargetsSchema = z
  .strictObject({
    cockpit_repo: repoSchema,
    harness_repo: repoSchema.nullable(),
  })
  .readonly();

const stateFeedbackCandidateSchema = z
  .strictObject({
    cockpit_version: z.string().min(1).max(MAX_VERSION_LENGTH),
    count: positiveIntSchema,
    fingerprint: z.string().regex(FINGERPRINT_PATTERN),
    harness_fingerprint: z
      .string()
      .min(1)
      .max(MAX_HARNESS_FP_LENGTH)
      .nullable(),
    last_observed_at: timestampSchema,
    motif: feedbackMotifSchema,
    reason: z.string().min(1).max(MAX_FEEDBACK_REASON_LENGTH),
    repo: repoSchema.nullable(),
    run_id: runIdSchema.nullable(),
    sha: shaSchema.nullable().optional(),
    suggested_target: feedbackSuggestedTargetSchema,
    title: titleSchema,
    url: urlSchema.nullable().optional(),
    work_id: stateWorkIdSchema.nullable(),
  })
  .readonly();

const stateFeedbackSchema = z
  .strictObject({
    candidates: z
      .array(stateFeedbackCandidateSchema)
      .max(MAX_FEEDBACK_CANDIDATES)
      .readonly(),
    cockpit_version: z.string().min(1).max(MAX_VERSION_LENGTH),
    harness_fingerprint: z
      .string()
      .min(1)
      .max(MAX_HARNESS_FP_LENGTH)
      .nullable(),
    mode: feedbackModeSchema.optional(),
    targets: stateFeedbackTargetsSchema,
  })
  .readonly();

export {
  FINGERPRINT_PATTERN,
  MAX_FEEDBACK_CANDIDATES,
  MAX_FEEDBACK_REASON_LENGTH,
  feedbackModeSchema,
  feedbackMotifSchema,
  feedbackSuggestedTargetSchema,
  feedbackTargetSchema,
  stateFeedbackCandidateSchema,
  stateFeedbackSchema,
  stateFeedbackTargetsSchema,
};

import {
  MAX_REPOS,
  MAX_TERMINAL_ID_LENGTH,
  countSchema,
  repoSchema,
  timestampSchema,
  titleSchema,
} from "./schema-primitives.ts";
import { z } from "zod";

const MAX_BODY_LENGTH = 4000;
const MAX_PRUNE_PATH_LENGTH = 1024;
const MAX_PRUNE_REASON_LENGTH = 2000;
const MAX_PRODUCT_PROJECT_LENGTH = 100;
const MAX_PRODUCT_REFS = 50;
const MAX_PRODUCT_REF_LENGTH = 32;
const MAX_PRODUCT_OPTIONS = 20;
const MAX_AGENT_OPTIONS = 20;
const MAX_OPTION_KEY_LENGTH = 8;
const MAX_OPTION_LABEL_LENGTH = 1000;
const MAX_AGENT_OPTION_VALUE_LENGTH = 500;
const MIN_BATCH_ID_LENGTH = 8;
const MAX_BATCH_ID_LENGTH = 64;
const MAX_RATIONALE_LENGTH = 2000;
const MAX_PROPOSAL_SOURCES = 10;
const MAX_PROPOSAL_LABEL_LENGTH = 200;
const MAX_FULL_AUTO_BLOCKERS = 10;
const MAX_FULL_AUTO_BLOCKER_LENGTH = 300;
const MAX_REASON_DETAIL_LENGTH = 200;
const MAX_TERMINAL_STATUS_LENGTH = 64;
const MAX_WORK_KEY_LENGTH = 48;

const FINGERPRINT_PATTERN = /^[0-9a-f]{16,64}$/u;
const PRODUCT_ID_PATTERN = /^D[0-9]{3,}$/u;
const REVISION_PATTERN = /^[0-9a-f]{64}$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const interventionCategorySchema = z.enum([
  "decision",
  "human_action",
  "validation",
  "external_wait",
]);
const interventionDeliverySchema = z.enum([
  "none",
  "sending",
  "sent",
  "applied",
  "uncertain",
  "stale",
]);

const runInterventionReasonCodeSchema = z.enum([
  "run_no_pr",
  "run_no_change",
  "run_blocked",
  "review_no_verdict",
  "fix_no_push",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
]);

const terminalInterventionReasonCodeSchema = z.enum([
  "terminal_auth",
  "terminal_blocked",
  "terminal_error",
  "terminal_question",
  "terminal_trust",
  "terminal_status",
]);

const interventionReasonCodeSchema = z.enum([
  ...runInterventionReasonCodeSchema.options,
  ...terminalInterventionReasonCodeSchema.options,
  "worktree_prune_failed",
  "product_decision",
]);

const interventionReasonSchema = z
  .strictObject({
    code: interventionReasonCodeSchema,
    detail: z.string().min(1).max(MAX_REASON_DETAIL_LENGTH).optional(),
    exit_code: z.int().optional(),
    signal: z.int().optional(),
    terminal_status: z
      .string()
      .min(1)
      .max(MAX_TERMINAL_STATUS_LENGTH)
      .optional(),
    termination_reason: z
      .string()
      .min(1)
      .max(MAX_TERMINAL_STATUS_LENGTH)
      .optional(),
    work_key: z.string().min(1).max(MAX_WORK_KEY_LENGTH).optional(),
    work_title: titleSchema.optional(),
  })
  .readonly();

const fullAutoBlockerCodeSchema = z.enum([
  "p0_1_conditional_send_unproven",
  "p0_2_isolated_arbitrator_profile_unproven",
]);

const statePruneFailureInfoSchema = z
  .strictObject({
    path: z.string().min(1).max(MAX_PRUNE_PATH_LENGTH),
    reason: z.string().min(1).max(MAX_PRUNE_REASON_LENGTH),
  })
  .readonly();

const stateAgentOptionSchema = z
  .strictObject({
    key: z.string().min(1).max(MAX_OPTION_KEY_LENGTH).optional(),
    label: z.string().min(1).max(MAX_OPTION_LABEL_LENGTH),
    value: z.string().min(1).max(MAX_AGENT_OPTION_VALUE_LENGTH),
  })
  .readonly();

const stateProductOptionSchema = z
  .strictObject({
    key: z.string().min(1).max(MAX_OPTION_KEY_LENGTH),
    label: z.string().min(1).max(MAX_OPTION_LABEL_LENGTH),
    recommended: z.boolean(),
    source_date: z.string().regex(DATE_PATTERN).nullable(),
  })
  .readonly();

const stateProductInfoSchema = z
  .strictObject({
    affects: z
      .array(z.string().min(1).max(MAX_PRODUCT_REF_LENGTH))
      .max(MAX_PRODUCT_REFS)
      .readonly(),
    id: z.string().regex(PRODUCT_ID_PATTERN),
    options: z
      .array(stateProductOptionSchema)
      .max(MAX_PRODUCT_OPTIONS)
      .readonly(),
    project: z.string().min(1).max(MAX_PRODUCT_PROJECT_LENGTH),
    revision: z.string().regex(REVISION_PATTERN),
    unlocks: z
      .array(z.string().min(1).max(MAX_PRODUCT_REF_LENGTH))
      .max(MAX_PRODUCT_REFS)
      .readonly(),
  })
  .readonly();

const stateProposalSourceSchema = z
  .strictObject({
    date: z.string().regex(DATE_PATTERN),
    label: z.string().min(1).max(MAX_PROPOSAL_LABEL_LENGTH),
  })
  .readonly();

const stateProposalSchema = z
  .strictObject({
    batch_id: z.string().min(MIN_BATCH_ID_LENGTH).max(MAX_BATCH_ID_LENGTH),
    created_at: timestampSchema,
    fingerprint: z.string().regex(FINGERPRINT_PATTERN),
    option_key: z.string().min(1).max(MAX_OPTION_KEY_LENGTH).nullable(),
    rationale: z.string().min(1).max(MAX_RATIONALE_LENGTH),
    repo: repoSchema,
    sources: z
      .array(stateProposalSourceSchema)
      .max(MAX_PROPOSAL_SOURCES)
      .readonly(),
    suggested_answer: z.string().min(1).max(MAX_BODY_LENGTH),
  })
  .readonly();

const stateInterventionSchema = z
  .strictObject({
    body: z.string().max(MAX_BODY_LENGTH),
    category: interventionCategorySchema,
    delivery: interventionDeliverySchema,
    fingerprint: z.string().regex(FINGERPRINT_PATTERN),
    observed_at: timestampSchema,
    options: z
      .array(stateAgentOptionSchema)
      .max(MAX_AGENT_OPTIONS)
      .readonly()
      .optional(),
    origin: z.enum(["agent", "product"]),
    product: stateProductInfoSchema.nullable().optional(),
    proposal: stateProposalSchema.nullable().optional(),
    prune_failure: statePruneFailureInfoSchema.nullable().optional(),
    reason: interventionReasonSchema.nullable().optional(),
    repo: repoSchema.nullable(),
    terminal_id: z.string().min(1).max(MAX_TERMINAL_ID_LENGTH).nullable(),
    title: titleSchema,
  })
  .readonly();

const queueWaitSchema = z.discriminatedUnion("code", [
  z.strictObject({ code: z.literal("paused") }).readonly(),
  z.strictObject({ code: z.literal("source_unavailable") }).readonly(),
  z
    .strictObject({
      active: countSchema,
      code: z.literal("global_cap_reached"),
      max_active: countSchema,
    })
    .readonly(),
  z
    .strictObject({
      active: countSchema,
      code: z.literal("repo_cap_reached"),
      max_active: countSchema,
    })
    .readonly(),
]);

const arbitratorStatusSchema = z
  .strictObject({
    active_repos: z.array(repoSchema).max(MAX_REPOS).readonly(),
    full_auto_available: z.boolean(),
    full_auto_blocker_codes: z
      .array(fullAutoBlockerCodeSchema)
      .max(MAX_FULL_AUTO_BLOCKERS)
      .readonly()
      .optional(),
    full_auto_blockers: z
      .array(z.string().min(1).max(MAX_FULL_AUTO_BLOCKER_LENGTH))
      .max(MAX_FULL_AUTO_BLOCKERS)
      .readonly(),
  })
  .readonly();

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
};

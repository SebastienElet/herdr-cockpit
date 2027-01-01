import {
  MAX_REPOS,
  MAX_TERMINAL_ID_LENGTH,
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
const MAX_OPTION_KEY_LENGTH = 8;
const MAX_OPTION_LABEL_LENGTH = 1000;
const MIN_BATCH_ID_LENGTH = 8;
const MAX_BATCH_ID_LENGTH = 64;
const MAX_RATIONALE_LENGTH = 2000;
const MAX_PROPOSAL_SOURCES = 10;
const MAX_PROPOSAL_LABEL_LENGTH = 200;
const MAX_FULL_AUTO_BLOCKERS = 10;
const MAX_FULL_AUTO_BLOCKER_LENGTH = 300;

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

const statePruneFailureInfoSchema = z
  .strictObject({
    path: z.string().min(1).max(MAX_PRUNE_PATH_LENGTH),
    reason: z.string().min(1).max(MAX_PRUNE_REASON_LENGTH),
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
    origin: z.enum(["agent", "product"]),
    product: stateProductInfoSchema.nullable().optional(),
    proposal: stateProposalSchema.nullable().optional(),
    prune_failure: statePruneFailureInfoSchema.nullable().optional(),
    repo: repoSchema.nullable(),
    terminal_id: z.string().min(1).max(MAX_TERMINAL_ID_LENGTH).nullable(),
    title: titleSchema,
  })
  .readonly();

const arbitratorStatusSchema = z
  .strictObject({
    active_repos: z.array(repoSchema).max(MAX_REPOS).readonly(),
    full_auto_available: z.boolean(),
    full_auto_blockers: z
      .array(z.string().min(1).max(MAX_FULL_AUTO_BLOCKER_LENGTH))
      .max(MAX_FULL_AUTO_BLOCKERS)
      .readonly(),
  })
  .readonly();

export {
  arbitratorStatusSchema,
  interventionCategorySchema,
  interventionDeliverySchema,
  stateInterventionSchema,
  stateProductInfoSchema,
  statePruneFailureInfoSchema,
};

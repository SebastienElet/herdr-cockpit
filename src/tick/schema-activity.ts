import {
  repoSchema,
  runIdSchema,
  shaSchema,
  stateWorkIdSchema,
  timestampSchema,
} from "./schema-primitives.ts";
import { z } from "zod";

const MAX_ACTIVITY = 50;
const MAX_ACTIVITY_BRANCH_LENGTH = 255;
const MAX_ACTIVITY_DETAIL_LENGTH = 200;

const activityEventSchema = z.enum([
  "auto_launched",
  "auto_closed",
  "auto_pruned",
  "prune_failed",
  "auto_merged",
  "auto_skipped",
]);

const activityReasonCodeSchema = z.enum([
  "auto_tickets",
  "auto_review",
  "auto_rebase",
  "auto_codex_fix",
  "pr_opened",
  "verdict_observed",
  "fix_pushed",
  "no_change",
  "worktree_removed",
  "worktree_prune_failed",
  "auto_merge_ready",
  "paused",
  "source_unavailable",
  "global_cap_reached",
  "repo_cap_reached",
  "tick_launch_cap_reached",
  "auto_tickets_disabled",
  "auto_review_disabled",
  "auto_rebase_disabled",
  "public_repo_guard",
  "untrusted_repo_guard",
]);

const activityWorkKindSchema = z.enum(["ticket", "review", "fix"]);

const activityEntrySchema = z
  .strictObject({
    at: timestampSchema,
    branch: z.string().min(1).max(MAX_ACTIVITY_BRANCH_LENGTH).optional(),
    detail: z.string().min(1).max(MAX_ACTIVITY_DETAIL_LENGTH).optional(),
    event: activityEventSchema,
    kind: activityWorkKindSchema.optional(),
    reason: activityReasonCodeSchema,
    repo: repoSchema,
    run_id: runIdSchema.nullable(),
    sha: shaSchema.optional(),
    work_id: stateWorkIdSchema,
  })
  .readonly();

export {
  MAX_ACTIVITY,
  MAX_ACTIVITY_BRANCH_LENGTH,
  MAX_ACTIVITY_DETAIL_LENGTH,
  activityEntrySchema,
  activityEventSchema,
  activityReasonCodeSchema,
  activityWorkKindSchema,
};

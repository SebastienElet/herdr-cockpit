import type { Repo, Sha, Timestamp, WorkId } from "../contracts.ts";
import { z } from "zod";

const MAX_REPO_LENGTH = 100;
const MAX_REPOS = 50;
const MAX_WORK_ID_LENGTH = 140;
const MAX_TITLE_LENGTH = 300;
const MAX_URL_LENGTH = 500;
const MAX_ERROR_LENGTH = 500;
const MAX_BRANCH_LENGTH = 255;
const MAX_SUMMARY_LENGTH = 4000;
const MAX_FINDINGS = 100;
const MAX_FINDING_PATH_LENGTH = 500;
const MAX_FINDING_MESSAGE_LENGTH = 2000;
const MAX_TERMINAL_ID_LENGTH = 64;
const MAX_ERROR_SOURCE_LENGTH = 120;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const STATE_WORK_ID_PATTERN =
  /^(?:github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:issues|pull)\/[1-9][0-9]*|bitbucket:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull-requests\/[1-9][0-9]*|linear:[A-Z][A-Z0-9]*-[1-9][0-9]*|arbitrate:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/u;
const RUN_WORK_ID_PATTERN =
  /^(?:github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:issues|pull)\/[1-9][0-9]*|bitbucket:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull-requests\/[1-9][0-9]*|linear:[A-Z][A-Z0-9]*-[1-9][0-9]*)$/u;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/u;
const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const URL_PATTERN = /^https:\/\//u;

const isRepo = (value: string): value is Repo =>
  value.length <= MAX_REPO_LENGTH && REPO_PATTERN.test(value);
const isStateWorkId = (value: string): value is WorkId =>
  value.length <= MAX_WORK_ID_LENGTH && STATE_WORK_ID_PATTERN.test(value);
const isRunWorkId = (value: string): value is WorkId =>
  value.length <= MAX_WORK_ID_LENGTH && RUN_WORK_ID_PATTERN.test(value);
const isSha = (value: string): value is Sha => SHA_PATTERN.test(value);
const isTimestamp = (value: string): value is Timestamp =>
  TIMESTAMP_PATTERN.test(value);

const repoKeySchema = z.string().max(MAX_REPO_LENGTH).regex(REPO_PATTERN);
const repoSchema: z.ZodType<Repo> = repoKeySchema.refine(isRepo);
const stateWorkIdSchema: z.ZodType<WorkId> = z
  .string()
  .max(MAX_WORK_ID_LENGTH)
  .regex(STATE_WORK_ID_PATTERN)
  .refine(isStateWorkId);
const runWorkIdSchema: z.ZodType<WorkId> = z
  .string()
  .max(MAX_WORK_ID_LENGTH)
  .regex(RUN_WORK_ID_PATTERN)
  .refine(isRunWorkId);
const runIdSchema = z.string().regex(RUN_ID_PATTERN);
const shaSchema: z.ZodType<Sha> = z.string().regex(SHA_PATTERN).refine(isSha);
const timestampSchema: z.ZodType<Timestamp> = z
  .string()
  .regex(TIMESTAMP_PATTERN)
  .refine(isTimestamp);

const countSchema = z.int().min(0);
const positiveIntSchema = z.int().min(1);
const titleSchema = z.string().min(1).max(MAX_TITLE_LENGTH);
const urlSchema = z.string().max(MAX_URL_LENGTH).regex(URL_PATTERN);

const forgeSchema = z.enum(["github", "bitbucket"]);
const trackerSchema = z.enum(["github", "linear"]);
const ciSchema = z.enum(["pass", "fail", "pending", "none", "unknown"]);
const mergeableSchema = z.enum(["mergeable", "conflicting", "unknown"]);
const codexReviewSchema = z.enum(["clear", "pending", "findings", "unknown"]);
const verdictSchema = z.enum(["approved", "changes-needed", "commented"]);
const reviewDecisionSchema = z.enum([
  "approved",
  "changes-needed",
  "pending",
  "none",
]);
const pullRequestStateSchema = z.enum(["open", "merged", "closed"]);

const sourceStatusSchema = z
  .strictObject({
    complete: z.boolean(),
    error: z.string().min(1).max(MAX_ERROR_LENGTH).nullable(),
    observed_at: timestampSchema.nullable(),
    ok: z.boolean(),
  })
  .readonly();

const runKindSchema = z.enum(["ticket", "review", "fix", "arbitrate"]);
const runStateSchema = z.enum([
  "reserved",
  "launching",
  "active",
  "finished",
  "closed",
  "uncertain",
  "lost",
  "abandoned",
  "to_resume",
]);

const runRowSchema = z
  .strictObject({
    attempt: positiveIntSchema,
    kind: runKindSchema,
    repo: repoSchema,
    run_id: runIdSchema,
    sha: shaSchema.nullable(),
    started_at: timestampSchema,
    state: runStateSchema,
    terminal_id: z.string().min(1).max(MAX_TERMINAL_ID_LENGTH).nullable(),
    title: titleSchema.nullable().optional(),
    updated_at: timestampSchema,
    verdict: verdictSchema.nullable(),
    work_id: stateWorkIdSchema,
  })
  .readonly();

const sourceErrorSchema = z
  .strictObject({
    code: z.enum([
      "invalid_config",
      "source",
      "auth",
      "timeout",
      "partial",
      "schema",
      "conflict",
      "uncertain",
    ]),
    message: z.string().min(1).max(MAX_ERROR_LENGTH),
    source: z.string().min(1).max(MAX_ERROR_SOURCE_LENGTH),
  })
  .readonly();

function boundedRepoRecord<Value extends z.ZodType>(
  valueSchema: Value,
): z.ZodReadonly<z.ZodRecord<typeof repoKeySchema, Value>> {
  return z
    .record(repoKeySchema, valueSchema)
    .refine((record) => Object.keys(record).length <= MAX_REPOS, {
      error: `at most ${MAX_REPOS} repos allowed`,
    })
    .readonly();
}

const runPullRequestSchema = z
  .strictObject({
    number: positiveIntSchema,
    url: urlSchema,
  })
  .readonly();

const runResultSchema = z
  .strictObject({
    branch: z.string().min(1).max(MAX_BRANCH_LENGTH),
    finished_at: timestampSchema,
    head_sha: shaSchema.nullable(),
    kind: z.enum(["ticket", "fix"]),
    outcome: z.enum(["pr_opened", "pushed", "no_change", "blocked"]),
    pr: runPullRequestSchema.nullable(),
    repo: repoSchema,
    run_id: runIdSchema,
    summary: z.string().min(1).max(MAX_SUMMARY_LENGTH),
    v: z.literal(1),
    work_id: runWorkIdSchema,
  })
  .readonly()
  .superRefine((value, ctx) => {
    if (value.outcome !== "pr_opened" && value.outcome !== "pushed") {
      return;
    }
    if (value.head_sha === null) {
      ctx.addIssue({
        code: "custom",
        message: "head_sha is required when outcome is pr_opened or pushed",
        path: ["head_sha"],
      });
    }
    if (value.pr === null) {
      ctx.addIssue({
        code: "custom",
        message: "pr is required when outcome is pr_opened or pushed",
        path: ["pr"],
      });
    }
  });

const verdictFindingSchema = z
  .strictObject({
    line: positiveIntSchema.nullable(),
    message: z.string().min(1).max(MAX_FINDING_MESSAGE_LENGTH),
    path: z.string().min(1).max(MAX_FINDING_PATH_LENGTH).nullable(),
    severity: z.enum(["blocking", "major", "minor", "nit"]),
  })
  .readonly();

const verdictFileSchema = z
  .strictObject({
    findings: z.array(verdictFindingSchema).max(MAX_FINDINGS).readonly(),
    forge: forgeSchema,
    head_sha: shaSchema,
    number: positiveIntSchema,
    repo: repoSchema,
    reviewed_at: timestampSchema,
    run_id: runIdSchema,
    summary: z.string().min(1).max(MAX_SUMMARY_LENGTH),
    v: z.literal(1),
    verdict: verdictSchema,
  })
  .readonly()
  .superRefine((value, ctx) => {
    const hasBlocking = value.findings.some(
      (finding) => finding.severity === "blocking",
    );
    if (hasBlocking && value.verdict !== "changes-needed") {
      ctx.addIssue({
        code: "custom",
        message: 'verdict must be "changes-needed" when a finding is blocking',
        path: ["verdict"],
      });
    }
  });

function formatSchemaError(
  issues: readonly Readonly<{
    readonly message: string;
    readonly path: readonly PropertyKey[];
  }>[],
): string {
  return issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.map(String).join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}

type RunResult = z.infer<typeof runResultSchema>;
type VerdictFile = z.infer<typeof verdictFileSchema>;
type VerdictFinding = z.infer<typeof verdictFindingSchema>;

export type { RunResult, VerdictFile, VerdictFinding };
export {
  MAX_REPOS,
  MAX_TERMINAL_ID_LENGTH,
  boundedRepoRecord,
  ciSchema,
  codexReviewSchema,
  countSchema,
  forgeSchema,
  formatSchemaError,
  mergeableSchema,
  positiveIntSchema,
  pullRequestStateSchema,
  repoSchema,
  reviewDecisionSchema,
  runIdSchema,
  runKindSchema,
  runResultSchema,
  runRowSchema,
  runStateSchema,
  shaSchema,
  sourceErrorSchema,
  sourceStatusSchema,
  stateWorkIdSchema,
  timestampSchema,
  titleSchema,
  trackerSchema,
  urlSchema,
  verdictFileSchema,
  verdictFindingSchema,
  verdictSchema,
};

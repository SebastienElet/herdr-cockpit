import type { CodexReviewStatus, Timestamp } from "../contracts.ts";
import { z } from "zod";

const CODEX_GRACE_PERIOD_MS = 120_000;
const CODEX_LOGINS = new Set([
  "chatgpt-codex-connector",
  "chatgpt-codex-connector[bot]",
]);
const CODEX_STATE_RE =
  /<!--\s*codex-review-state:v1\s+(?<json>\{[\s\S]*?\})\s*-->/u;

const loginSchema = z.looseObject({ login: z.string() }).readonly().nullable();
const threadCommentSchema = z
  .looseObject({ author: loginSchema.optional() })
  .readonly()
  .nullable();
const threadNodeSchema = z
  .looseObject({
    comments: z
      .looseObject({
        nodes: z.array(threadCommentSchema).readonly().nullable(),
      })
      .readonly()
      .optional(),
    isResolved: z.boolean(),
  })
  .readonly()
  .nullable();
const pageInfoSchema = z
  .looseObject({
    endCursor: z.string().nullable().optional(),
    hasNextPage: z.boolean(),
  })
  .readonly();
const threadPageSchema = z
  .looseObject({
    nodes: z.array(threadNodeSchema).readonly().nullable(),
    pageInfo: pageInfoSchema,
  })
  .readonly();
const reactionPageSchema = z
  .looseObject({
    nodes: z
      .array(
        z
          .looseObject({ content: z.string(), user: loginSchema.optional() })
          .readonly()
          .nullable(),
      )
      .readonly()
      .nullable(),
    pageInfo: pageInfoSchema.optional(),
  })
  .readonly();
const commentPageSchema = z
  .looseObject({
    nodes: z
      .array(
        z
          .looseObject({ author: loginSchema.optional(), body: z.string() })
          .readonly()
          .nullable(),
      )
      .readonly()
      .nullable(),
    pageInfo: pageInfoSchema.optional(),
  })
  .readonly();
const prThreadEntrySchema = z
  .looseObject({
    comments: commentPageSchema.optional(),
    reactions: reactionPageSchema.optional(),
    reviewThreads: threadPageSchema,
  })
  .readonly()
  .nullable();

const reviewSlotSchema = z
  .looseObject({
    has_unresolved_findings: z.boolean().nullable().optional(),
    status: z.string().nullable().optional(),
  })
  .readonly()
  .nullable()
  .optional();

const codexStateSchema = z
  .looseObject({
    code_review: reviewSlotSchema,
    security_review: reviewSlotSchema,
  })
  .readonly();

type ThreadPage = z.infer<typeof threadPageSchema>;
type PrThreadEntry = NonNullable<z.infer<typeof prThreadEntrySchema>>;
type CodexReviewState = z.infer<typeof codexStateSchema>;
type ThreadTally = Readonly<{
  unresolved: number;
  codexTotal: number;
  codexUnresolved: number;
}>;
type CodexEvalOptions = Readonly<{
  createdAt: Timestamp | undefined;
  hasCodexReview: boolean;
  now: Readonly<Date>;
}>;

interface CodexSignals {
  readonly complete: boolean;
  readonly codexTotalThreads: number;
  readonly codexUnresolvedThreads: number;
  readonly hasCodexEyes: boolean;
  readonly hasCodexThumbsUp: boolean;
  readonly codexState: CodexReviewState | null;
}

function isCodexLogin(login: string | null | undefined): boolean {
  return login !== undefined && login !== null && CODEX_LOGINS.has(login);
}

function parseCodexReviewState(body: string): CodexReviewState | null {
  const raw = CODEX_STATE_RE.exec(body)?.groups?.json;
  if (raw === undefined) {
    return null;
  }
  try {
    const parsed = codexStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function tallyThreads(page: ThreadPage): ThreadTally {
  let unresolved = 0;
  let codexTotal = 0;
  let codexUnresolved = 0;
  for (const node of page.nodes ?? []) {
    if (node !== null) {
      if (!node.isResolved) {
        unresolved += 1;
      }
      if (isCodexLogin(node.comments?.nodes?.[0]?.author?.login)) {
        codexTotal += 1;
        if (!node.isResolved) {
          codexUnresolved += 1;
        }
      }
    }
  }
  return { codexTotal, codexUnresolved, unresolved };
}

function mergeTally(left: ThreadTally, right: ThreadTally): ThreadTally {
  return {
    codexTotal: left.codexTotal + right.codexTotal,
    codexUnresolved: left.codexUnresolved + right.codexUnresolved,
    unresolved: left.unresolved + right.unresolved,
  };
}

function extractCodexSignals(
  entry: PrThreadEntry,
  tally: ThreadTally,
  threadsComplete: boolean,
): CodexSignals {
  const reactions = entry.reactions?.nodes ?? [];
  const hasCodexEyes = reactions.some(
    (node) =>
      node !== null &&
      node.content === "EYES" &&
      isCodexLogin(node.user?.login),
  );
  const hasCodexThumbsUp = reactions.some(
    (node) =>
      node !== null &&
      node.content === "THUMBS_UP" &&
      isCodexLogin(node.user?.login),
  );
  let codexState: CodexReviewState | null = null;
  for (const comment of entry.comments?.nodes ?? []) {
    if (comment !== null && isCodexLogin(comment.author?.login)) {
      codexState = parseCodexReviewState(comment.body) ?? codexState;
    }
  }
  const reactionsComplete =
    entry.reactions !== undefined &&
    (entry.reactions.pageInfo?.hasNextPage !== true ||
      hasCodexEyes ||
      hasCodexThumbsUp);
  const commentsComplete =
    entry.comments !== undefined &&
    (entry.comments.pageInfo?.hasNextPage !== true || codexState !== null);
  return {
    codexState,
    codexTotalThreads: tally.codexTotal,
    codexUnresolvedThreads: tally.codexUnresolved,
    complete: threadsComplete && reactionsComplete && commentsComplete,
    hasCodexEyes,
    hasCodexThumbsUp,
  };
}

function isSlotPending(slot: z.infer<typeof reviewSlotSchema>): boolean {
  return (
    slot !== undefined &&
    slot !== null &&
    slot.status !== undefined &&
    slot.status !== null &&
    slot.status !== "completed"
  );
}

function isSlotCompleted(slot: z.infer<typeof reviewSlotSchema>): boolean {
  return slot !== undefined && slot !== null && slot.status === "completed";
}

function hasSlotUnresolved(slot: z.infer<typeof reviewSlotSchema>): boolean {
  return (
    slot !== undefined && slot !== null && slot.has_unresolved_findings === true
  );
}

function evaluateWithoutThreads(
  signals: CodexSignals,
  options: CodexEvalOptions,
): CodexReviewStatus {
  const { codexState } = signals;
  if (
    hasSlotUnresolved(codexState?.code_review) ||
    hasSlotUnresolved(codexState?.security_review)
  ) {
    return "findings";
  }
  if (
    signals.hasCodexThumbsUp ||
    options.hasCodexReview ||
    isSlotCompleted(codexState?.code_review) ||
    isSlotCompleted(codexState?.security_review)
  ) {
    return "clear";
  }
  if (options.createdAt === undefined) {
    return "unknown";
  }
  const createdMs = Date.parse(options.createdAt);
  if (Number.isNaN(createdMs)) {
    return "unknown";
  }
  return options.now.getTime() - createdMs < CODEX_GRACE_PERIOD_MS
    ? "pending"
    : "clear";
}

function evaluateCodexReview(
  signals: CodexSignals | undefined,
  options: CodexEvalOptions,
): CodexReviewStatus {
  if (signals === undefined || !signals.complete) {
    return "unknown";
  }
  if (
    signals.hasCodexEyes ||
    isSlotPending(signals.codexState?.code_review) ||
    isSlotPending(signals.codexState?.security_review)
  ) {
    return "pending";
  }
  if (signals.codexTotalThreads > 0) {
    return signals.codexUnresolvedThreads > 0 ? "findings" : "clear";
  }
  return evaluateWithoutThreads(signals, options);
}

export type {
  CodexReviewState,
  CodexSignals,
  PrThreadEntry,
  ThreadPage,
  ThreadTally,
};
export {
  CODEX_GRACE_PERIOD_MS,
  evaluateCodexReview,
  extractCodexSignals,
  isCodexLogin,
  mergeTally,
  parseCodexReviewState,
  prThreadEntrySchema,
  tallyThreads,
};

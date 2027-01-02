import { EXIT, type Repo, timestamp } from "../contracts.ts";
import {
  FEEDBACK_USAGE,
  type FeedbackCreateCommand,
  type FeedbackDismissCommand,
  parseCreateCommand,
  parseDismissCommand,
  parsePreviewCommand,
} from "./feedback-parse.ts";
import {
  type FeedbackIssuePreview,
  confirmFeedbackCreate,
  prepareFeedbackPreview,
  publishGithubIssue,
} from "./feedback-target.ts";
import { type Paths, resolvePaths } from "../paths.ts";
import {
  appendFeedbackAudit,
  persistFeedbackReported,
  recordFeedbackDismissed,
} from "./feedback-store.ts";
import { publish, readPreviousState, withStateLock } from "./publish.ts";
import type { Io } from "../tool.ts";
import { openRegistry } from "../registry.ts";
import { readHarnessFingerprint } from "./intervention-audit.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

interface FeedbackCreateReceipt {
  readonly fingerprint: string;
  readonly issueUrl: string;
  readonly recordedAt: ReturnType<typeof timestamp>;
  readonly target: FeedbackCreateCommand["target"];
  readonly targetRepo: Repo;
  readonly title: string;
}

type FeedbackCreateResult =
  | { readonly ok: true; readonly receipt: FeedbackCreateReceipt }
  | { readonly ok: false; readonly code: number };

function usage(io: Io): Promise<number> {
  io.err(FEEDBACK_USAGE);
  return Promise.resolve(EXIT.usage);
}

async function removeCandidateFromState(
  paths: Paths,
  fingerprint: string,
  io: Io,
): Promise<number> {
  const locked = await withStateLock(paths.stateLock, () => {
    const previous = readPreviousState(paths.state);
    const feedback = previous?.feedback;
    if (
      previous === null ||
      feedback === undefined ||
      !feedback.candidates.some((item) => item.fingerprint === fingerprint)
    ) {
      return EXIT.ok;
    }
    const publication = publish(paths.state, {
      ...previous,
      feedback: {
        ...feedback,
        candidates: feedback.candidates.filter(
          (item) => item.fingerprint !== fingerprint,
        ),
      },
    });
    if (!publication.ok) {
      io.err(`cockpit-tick feedback: ${publication.error}\n`);
      return EXIT.partial;
    }
    return EXIT.ok;
  });
  if (!locked.ok) {
    io.err(`cockpit-tick feedback: ${locked.error}\n`);
    return EXIT.conflict;
  }
  return locked.value;
}

async function publishPrepared(
  input: Readonly<{
    command: FeedbackCreateCommand;
    paths: Paths;
    preview: FeedbackIssuePreview;
  }>,
  io: Io,
): Promise<FeedbackCreateResult> {
  const { command, paths, preview } = input;
  const published = await publishGithubIssue(preview, io);
  if (!published.ok) {
    return published;
  }
  const recordedAt = await persistFeedbackReported(paths, {
    ...command,
    environment: io.env,
    issueUrl: published.issueUrl,
    now: io.now(),
    targetRepo: preview.targetRepo,
    title: preview.title,
  });
  const stateCode = await removeCandidateFromState(
    paths,
    command.fingerprint,
    io,
  );
  if (stateCode !== EXIT.ok) {
    return { code: stateCode, ok: false };
  }
  return {
    ok: true,
    receipt: {
      fingerprint: command.fingerprint,
      issueUrl: published.issueUrl,
      recordedAt,
      target: command.target,
      targetRepo: preview.targetRepo,
      title: preview.title,
    },
  };
}

function prepareLivePreview(
  command: FeedbackCreateCommand,
  paths: Paths,
  io: Io,
): ReturnType<typeof prepareFeedbackPreview> {
  return prepareFeedbackPreview(
    command,
    { harnessFingerprint: readHarnessFingerprint(io.env), paths },
    io,
  );
}

function createFeedbackIssue(
  command: FeedbackCreateCommand,
  paths: Paths,
  io: Io,
): Promise<FeedbackCreateResult> {
  const prepared = prepareLivePreview(command, paths, io);
  return prepared.ok
    ? publishPrepared({ command, paths, preview: prepared.preview }, io)
    : Promise.resolve(prepared);
}

function runFeedbackPreview(
  command: FeedbackCreateCommand,
  io: Io,
): Promise<number> {
  const prepared = prepareLivePreview(command, resolvePaths(io.env), io);
  if (!prepared.ok) {
    return Promise.resolve(prepared.code);
  }
  const { preview } = prepared;
  io.out(
    `${JSON.stringify({
      body: preview.body,
      origin_redacted: preview.originRedacted,
      preview_hash: preview.previewHash,
      target: command.target,
      target_public: preview.targetPublic,
      target_repo: preview.targetRepo,
      title: preview.title,
      v: 1,
    })}\n`,
  );
  return Promise.resolve(EXIT.ok);
}

async function runFeedbackCreate(
  command: FeedbackCreateCommand,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const prepared = prepareLivePreview(command, paths, io);
  if (!prepared.ok) {
    return prepared.code;
  }
  if (
    command.ifPreviewHash !== null &&
    prepared.preview.previewHash !== command.ifPreviewHash
  ) {
    io.err(
      "cockpit-tick feedback: preview is stale; refresh preview before publishing\n",
    );
    return EXIT.conflict;
  }
  if (!command.yes && !(await confirmFeedbackCreate(prepared.preview, io))) {
    return EXIT.usage;
  }
  const created = await publishPrepared(
    { command, paths, preview: prepared.preview },
    io,
  );
  if (!created.ok) {
    return created.code;
  }
  const { receipt } = created;
  io.out(
    `${JSON.stringify({
      created: true,
      fingerprint: receipt.fingerprint,
      issue_url: receipt.issueUrl,
      recorded_at: receipt.recordedAt,
      target: receipt.target,
      target_repo: receipt.targetRepo,
      title: receipt.title,
      v: 1,
    })}\n`,
  );
  return EXIT.ok;
}

async function runFeedbackDismiss(
  command: FeedbackDismissCommand,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const now = io.now();
  const recordedAt = timestamp(now);
  const outcome = await withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      return recordFeedbackDismissed(database, command.fingerprint, recordedAt);
    } finally {
      database.close();
    }
  });
  if (!outcome.alreadyDismissed) {
    appendFeedbackAudit(
      { environment: io.env, now, stateDirectory: paths.stateDirectory },
      { ...command, event: "feedback_dismissed" },
    );
  }
  const stateCode = await removeCandidateFromState(
    paths,
    command.fingerprint,
    io,
  );
  if (stateCode !== EXIT.ok) {
    return stateCode;
  }
  io.out(
    `${JSON.stringify({
      already_dismissed: outcome.alreadyDismissed,
      dismissed: true,
      fingerprint: command.fingerprint,
      recorded_at: recordedAt,
      v: 1,
    })}\n`,
  );
  return EXIT.ok;
}

function dispatchFeedback(flags: readonly string[], io: Io): Promise<number> {
  const [subverb = "", ...rest] = flags;
  if (subverb === "preview") {
    const command = parsePreviewCommand(rest);
    return command === null ? usage(io) : runFeedbackPreview(command, io);
  }
  if (subverb === "create") {
    const command = parseCreateCommand(rest);
    return command === null ? usage(io) : runFeedbackCreate(command, io);
  }
  if (subverb === "dismiss") {
    const command = parseDismissCommand(rest);
    return command === null ? usage(io) : runFeedbackDismiss(command, io);
  }
  return usage(io);
}

export type { FeedbackCreateReceipt };
export {
  createFeedbackIssue,
  dispatchFeedback,
  runFeedbackCreate,
  runFeedbackDismiss,
  runFeedbackPreview,
};

import { EXIT, type Repo, timestamp } from "../contracts.ts";
import {
  FEEDBACK_USAGE,
  type FeedbackCreateCommand,
  type FeedbackDismissCommand,
  extractCreatedIssueUrl,
  formatIssueBody,
  parseCreateCommand,
  parseDismissCommand,
  resolveTargetRepo,
} from "./feedback-parse.ts";
import { type Paths, resolvePaths } from "../paths.ts";
import {
  appendFeedbackAudit,
  recordFeedbackDismissed,
  recordFeedbackReported,
} from "./feedback-store.ts";
import { publish, readPreviousState, withStateLock } from "./publish.ts";
import type { Io } from "../tool.ts";
import { openRegistry } from "../registry.ts";
import { readHarnessFingerprint } from "./intervention-audit.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;
const GH_CREATE_TIMEOUT_MS = 30_000;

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

async function publishGithubIssue(
  targetRepo: Repo,
  command: FeedbackCreateCommand,
  io: Io,
): Promise<
  | { readonly ok: true; readonly issueUrl: string }
  | { readonly ok: false; readonly code: number }
> {
  const body = formatIssueBody(command, readHarnessFingerprint(io.env));
  const args = [
    "gh",
    "issue",
    "create",
    "-R",
    targetRepo,
    "--title",
    command.title,
    "--body",
    body,
  ];
  const result = await io.runTool(args, { timeoutMs: GH_CREATE_TIMEOUT_MS });
  if (result.kind === "timeout") {
    io.err("cockpit-tick feedback: gh issue create timed out\n");
    return { code: EXIT.uncertain, ok: false };
  }
  if (result.kind !== "ok") {
    const detail =
      result.kind === "missing"
        ? "gh CLI not found"
        : result.stderr.trim() ||
          result.stdout.trim() ||
          "gh issue create failed";
    io.err(`cockpit-tick feedback: ${detail}\n`);
    return { code: EXIT.source, ok: false };
  }
  const issueUrl = extractCreatedIssueUrl(result.stdout);
  if (issueUrl === null) {
    io.err(
      "cockpit-tick feedback: gh issue create succeeded without returning an issue URL\n",
    );
    return { code: EXIT.uncertain, ok: false };
  }
  return { issueUrl, ok: true };
}

function persistReported(
  paths: Paths,
  input: Readonly<{
    command: FeedbackCreateCommand;
    issueUrl: string;
    now: Readonly<Date>;
    targetRepo: Repo;
  }>,
  io: Io,
): Promise<ReturnType<typeof timestamp>> {
  const recordedAt = timestamp(input.now);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      recordFeedbackReported(database, {
        ...input.command,
        issueUrl: input.issueUrl,
        recordedAt,
        targetRepo: input.targetRepo,
      });
    } finally {
      database.close();
    }
  }).then(() => {
    appendFeedbackAudit(
      {
        environment: io.env,
        now: input.now,
        stateDirectory: paths.stateDirectory,
      },
      {
        ...input.command,
        event: "feedback_reported",
        issueUrl: input.issueUrl,
        targetRepo: input.targetRepo,
      },
    );
    return recordedAt;
  });
}

interface FeedbackCreateReceipt {
  readonly fingerprint: string;
  readonly issueUrl: string;
  readonly recordedAt: ReturnType<typeof timestamp>;
  readonly target: FeedbackCreateCommand["target"];
  readonly targetRepo: Repo;
  readonly title: string;
}

async function createFeedbackIssue(
  command: FeedbackCreateCommand,
  paths: Paths,
  io: Io,
): Promise<
  | { readonly ok: true; readonly receipt: FeedbackCreateReceipt }
  | { readonly ok: false; readonly code: number }
> {
  const resolved = resolveTargetRepo(command, paths.config, paths.registry);
  if (!resolved.ok) {
    io.err(`cockpit-tick feedback: ${resolved.error}\n`);
    return { code: EXIT.usage, ok: false };
  }
  const published = await publishGithubIssue(resolved.repo, command, io);
  if (!published.ok) {
    return published;
  }
  const recordedAt = await persistReported(
    paths,
    {
      command,
      issueUrl: published.issueUrl,
      now: io.now(),
      targetRepo: resolved.repo,
    },
    io,
  );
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
      targetRepo: resolved.repo,
      title: command.title,
    },
  };
}

async function runFeedbackCreate(
  command: FeedbackCreateCommand,
  io: Io,
): Promise<number> {
  const created = await createFeedbackIssue(command, resolvePaths(io.env), io);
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
};

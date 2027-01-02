import {
  FINGERPRINT_PATTERN,
  feedbackMotifSchema,
  feedbackTargetSchema,
} from "./schema-feedback.ts";
import type { FeedbackMotif, FeedbackTarget } from "./types.ts";
import {
  type Repo,
  type Sha,
  type WorkId,
  parseRepo,
  parseSha,
} from "../contracts.ts";
import { runIdSchema, urlSchema } from "./schema-primitives.ts";
import { hashFingerprint } from "./prune-interventions.ts";
import { parseOptionalWorkId } from "./feedback-audit.ts";

const MAX_TITLE_LENGTH = 300;
const MAX_NOTE_LENGTH = 4000;
const MAX_REASON_LENGTH = 1000;
const FLAG_STEP = 2;
const ISSUE_URL_RE = /^https:\/\/[^\s/]+\/[^\s]+\/issues\/[1-9][0-9]*$/u;

const FEEDBACK_USAGE = `Usage: cockpit-tick feedback create --target <cockpit|harness> --title <text> [--note <text>] [--fingerprint <fp>] [--repo <owner/name>] [--motif <motif>] [--reason <text>] [--run-id <run_id>] [--work-id <work_id>] [--sha <sha>] [--url <url>] [--count <n>] [--yes]
       cockpit-tick feedback dismiss --fingerprint <fp> [--motif <motif>] [--repo <owner/name>] [--run-id <run_id>] [--work-id <work_id>]
`;

const CREATE_FLAGS = new Set([
  "--target",
  "--title",
  "--note",
  "--fingerprint",
  "--repo",
  "--motif",
  "--reason",
  "--run-id",
  "--work-id",
  "--sha",
  "--url",
  "--count",
]);
const CREATE_BOOL_FLAGS = new Set(["--yes"]);
const DISMISS_FLAGS = new Set([
  "--fingerprint",
  "--motif",
  "--repo",
  "--run-id",
  "--work-id",
]);
const FREE_TEXT_FLAGS = new Set(["--title", "--note", "--reason"]);

interface FeedbackCreateCommand {
  readonly count: number;
  readonly fingerprint: string;
  readonly motif: FeedbackMotif | null;
  readonly note: string;
  readonly reason: string | null;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly sha: Sha | null;
  readonly target: FeedbackTarget;
  readonly title: string;
  readonly url: string | null;
  readonly workId: WorkId | null;
  readonly yes: boolean;
}

interface FeedbackDismissCommand {
  readonly fingerprint: string;
  readonly motif: FeedbackMotif | null;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly workId: WorkId | null;
}

interface FeedbackMetadata {
  readonly motif: FeedbackMotif | null;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly workId: WorkId | null;
}

function parseFeedbackFlags(
  argv: readonly string[],
  allowed: ReadonlySet<string>,
  boolFlags: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (values.has(token)) {
      return null;
    }
    if (boolFlags.has(token)) {
      values.set(token, "true");
      index += 1;
    } else if (allowed.has(token)) {
      const next = argv[index + 1];
      if (
        next === undefined ||
        (!FREE_TEXT_FLAGS.has(token) && next.startsWith("--"))
      ) {
        return null;
      }
      values.set(token, next);
      index += FLAG_STEP;
    } else {
      return null;
    }
  }
  return values;
}

function parseOptionalMetadata(
  parsed: ReadonlyMap<string, string>,
): FeedbackMetadata | null {
  const rawRepo = parsed.get("--repo");
  const repo = rawRepo === undefined ? null : parseRepo(rawRepo);
  const rawMotif = parsed.get("--motif");
  const motifParsed =
    rawMotif === undefined ? null : feedbackMotifSchema.safeParse(rawMotif);
  const rawRunId = parsed.get("--run-id");
  const runIdParsed =
    rawRunId === undefined ? null : runIdSchema.safeParse(rawRunId);
  const rawWorkId = parsed.get("--work-id");
  const parsedWorkId =
    rawWorkId === undefined ? null : parseOptionalWorkId(rawWorkId);
  if (
    (rawRepo !== undefined && repo === null) ||
    (motifParsed !== null && !motifParsed.success) ||
    (runIdParsed !== null && !runIdParsed.success) ||
    (rawWorkId !== undefined && parsedWorkId === null)
  ) {
    return null;
  }
  return {
    motif: motifParsed === null ? null : motifParsed.data,
    repo,
    runId: runIdParsed === null ? null : runIdParsed.data,
    workId: parsedWorkId,
  };
}

function parseCount(raw: string | undefined): number | null {
  if (raw === undefined) {
    return 1;
  }
  const count = Number(raw);
  return Number.isInteger(count) && count >= 1 ? count : null;
}

function resolveFingerprint(
  rawFp: string | undefined,
  input: Readonly<{
    meta: FeedbackMetadata;
    target: FeedbackTarget;
    title: string;
  }>,
): string | null {
  if (rawFp !== undefined) {
    return FINGERPRINT_PATTERN.test(rawFp) ? rawFp : null;
  }
  return hashFingerprint([
    "feedback_manual",
    input.target,
    input.meta.motif ?? "manual",
    input.meta.repo ?? "",
    input.meta.workId ?? "",
    input.meta.runId ?? "",
    input.title,
  ]);
}

function parseOptionalShaAndUrl(
  parsed: ReadonlyMap<string, string>,
): Readonly<{ sha: Sha | null; url: string | null }> | null {
  const rawSha = parsed.get("--sha");
  const sha = rawSha === undefined ? null : parseSha(rawSha);
  const rawUrl = parsed.get("--url");
  const urlParsed = rawUrl === undefined ? null : urlSchema.safeParse(rawUrl);
  if (
    (rawSha !== undefined && sha === null) ||
    (urlParsed !== null && !urlParsed.success)
  ) {
    return null;
  }
  return {
    sha,
    url: urlParsed === null ? null : urlParsed.data,
  };
}

function parseCreateCommand(
  flags: readonly string[],
): FeedbackCreateCommand | null {
  const parsed = parseFeedbackFlags(flags, CREATE_FLAGS, CREATE_BOOL_FLAGS);
  if (parsed === null) {
    return null;
  }
  const targetParsed = feedbackTargetSchema.safeParse(parsed.get("--target"));
  const title = (parsed.get("--title") ?? "").trim();
  const note = (parsed.get("--note") ?? "").trim();
  const reason = (parsed.get("--reason") ?? "").trim() || null;
  const meta = parseOptionalMetadata(parsed);
  const extra = parseOptionalShaAndUrl(parsed);
  const count = parseCount(parsed.get("--count"));
  if (
    !targetParsed.success ||
    meta === null ||
    extra === null ||
    count === null ||
    title.length === 0 ||
    title.length > MAX_TITLE_LENGTH ||
    note.length > MAX_NOTE_LENGTH ||
    (reason !== null && reason.length > MAX_REASON_LENGTH)
  ) {
    return null;
  }
  const fingerprint = resolveFingerprint(parsed.get("--fingerprint"), {
    meta,
    target: targetParsed.data,
    title,
  });
  return fingerprint === null
    ? null
    : {
        count,
        fingerprint,
        ...meta,
        note,
        reason,
        sha: extra.sha,
        target: targetParsed.data,
        title,
        url: extra.url,
        yes: parsed.has("--yes"),
      };
}

function parseDismissCommand(
  flags: readonly string[],
): FeedbackDismissCommand | null {
  const parsed = parseFeedbackFlags(flags, DISMISS_FLAGS);
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  if (parsed === null || !FINGERPRINT_PATTERN.test(fingerprint)) {
    return null;
  }
  const meta = parseOptionalMetadata(parsed);
  return meta === null ? null : { fingerprint, ...meta };
}

function extractCreatedIssueUrl(stdout: string): string | null {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (let idx = lines.length - 1; idx >= 0; idx -= 1) {
    const candidate = lines[idx] ?? "";
    if (ISSUE_URL_RE.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

export type { FeedbackCreateCommand, FeedbackDismissCommand };
export {
  FEEDBACK_USAGE,
  extractCreatedIssueUrl,
  parseCreateCommand,
  parseDismissCommand,
};

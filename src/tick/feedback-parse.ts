import {
  FINGERPRINT_PATTERN,
  feedbackMotifSchema,
  feedbackTargetSchema,
} from "./schema-feedback.ts";
import type { FeedbackMotif, FeedbackTarget } from "./types.ts";
import { type Repo, type WorkId, parseRepo } from "../contracts.ts";
import { hashFingerprint } from "./prune-interventions.ts";
import { loadConfig } from "../config.ts";
import packageJson from "../../package.json" with { type: "json" };
import { parseOptionalWorkId } from "./feedback-audit.ts";
import { runIdSchema } from "./schema-primitives.ts";

const MAX_TITLE_LENGTH = 300;
const MAX_NOTE_LENGTH = 4000;
const MAX_REASON_LENGTH = 1000;
const FLAG_STEP = 2;
const ISSUE_URL_RE = /^https:\/\/[^\s/]+\/[^\s]+\/issues\/[1-9][0-9]*$/u;

const FEEDBACK_USAGE = `Usage: cockpit-tick feedback create --target <cockpit|harness|current_repo> --title <text> [--note <text>] [--fingerprint <fp>] [--repo <owner/name>] [--motif <motif>] [--reason <text>] [--run-id <run_id>] [--work-id <work_id>] [--count <n>]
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
  "--count",
]);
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
  readonly target: FeedbackTarget;
  readonly title: string;
  readonly workId: WorkId | null;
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
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (!allowed.has(token) || values.has(token)) {
      return null;
    }
    const next = argv[index + 1];
    if (
      next === undefined ||
      (!FREE_TEXT_FLAGS.has(token) && next.startsWith("--"))
    ) {
      return null;
    }
    values.set(token, next);
    index += FLAG_STEP;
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

function parseCreateCommand(
  flags: readonly string[],
): FeedbackCreateCommand | null {
  const parsed = parseFeedbackFlags(flags, CREATE_FLAGS);
  if (parsed === null) {
    return null;
  }
  const targetParsed = feedbackTargetSchema.safeParse(parsed.get("--target"));
  const title = (parsed.get("--title") ?? "").trim();
  const note = (parsed.get("--note") ?? "").trim();
  const reason = (parsed.get("--reason") ?? "").trim() || null;
  const meta = parseOptionalMetadata(parsed);
  const count = parseCount(parsed.get("--count"));
  if (
    !targetParsed.success ||
    meta === null ||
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
        target: targetParsed.data,
        title,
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

function formatIssueBody(
  command: FeedbackCreateCommand,
  harnessFingerprint: string | null,
): string {
  const lines = [
    "## Diagnostic context",
    "",
    `- **Cockpit version:** \`${packageJson.version}\``,
    `- **Harness fingerprint:** \`${harnessFingerprint ?? "unavailable"}\``,
    `- **Target:** \`${command.target}\``,
    ...(command.motif === null ? [] : [`- **Motif:** \`${command.motif}\``]),
    ...(command.count > 1
      ? [`- **Occurrences:** \`${String(command.count)}\``]
      : []),
    ...(command.repo === null ? [] : [`- **Repo:** \`${command.repo}\``]),
    ...(command.workId === null
      ? []
      : [`- **Work ID:** \`${command.workId}\``]),
    ...(command.runId === null ? [] : [`- **Run ID:** \`${command.runId}\``]),
    ...(command.reason === null ? [] : [`- **Reason:** ${command.reason}`]),
  ];
  return command.note.length > 0
    ? `${command.note}\n\n${lines.join("\n")}`
    : lines.join("\n");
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

function resolveTargetRepo(
  command: FeedbackCreateCommand,
  configPath: string,
): Readonly<
  | { readonly ok: true; readonly repo: Repo }
  | { readonly ok: false; readonly error: string }
> {
  const loaded = loadConfig(configPath);
  if (!loaded.ok) {
    return { error: loaded.error, ok: false };
  }
  if (command.target === "cockpit") {
    return { ok: true, repo: loaded.config.feedback.cockpit_repo };
  }
  if (command.target === "harness") {
    return loaded.config.feedback.harness_repo === null
      ? {
          error: "feedback.harness_repo is not configured in config.toml",
          ok: false,
        }
      : { ok: true, repo: loaded.config.feedback.harness_repo };
  }
  if (command.repo === null) {
    return {
      error: "--repo <owner/name> is required when --target current_repo",
      ok: false,
    };
  }
  const repoConfig = loaded.config.repos.get(command.repo);
  if (repoConfig !== undefined && repoConfig.forge !== "github") {
    return {
      error: `${command.repo} uses forge = "${repoConfig.forge}" and cannot open GitHub issues`,
      ok: false,
    };
  }
  return { ok: true, repo: command.repo };
}

export type { FeedbackCreateCommand, FeedbackDismissCommand };
export {
  FEEDBACK_USAGE,
  extractCreatedIssueUrl,
  formatIssueBody,
  parseCreateCommand,
  parseDismissCommand,
  resolveTargetRepo,
};

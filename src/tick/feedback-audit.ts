import {
  type Repo,
  type Timestamp,
  type WorkId,
  parseRepo,
  parseTimestamp,
  workId,
} from "../contracts.ts";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { AUDIT_FILE } from "../arbitrate/store.ts";
import type { FeedbackMotif } from "./types.ts";
import { join } from "node:path";
import { z } from "zod";

const MAX_AUDIT_READ_BYTES = 524_288;
const MAX_TITLE_LENGTH = 300;
const INTERVENTION_EVENTS = new Set([
  "intervention_replied",
  "intervention_closed",
  "intervention_interrupted",
  "intervention_resumed",
]);
const GITHUB_WORK_RE =
  /^github:(?<repo>[^/]+\/[^/]+)\/(?<kind>issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BITBUCKET_WORK_RE =
  /^bitbucket:(?<repo>[^/]+\/[^/]+)\/pull-requests\/(?<num>[1-9][0-9]*)$/u;
const GH_WORK_NUM_RE = /\/(?:issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BB_WORK_NUM_RE = /\/pull-requests\/(?<num>[1-9][0-9]*)$/u;

const COCKPIT_MOTIFS: ReadonlySet<FeedbackMotif> = new Set([
  "prune_failed",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
  "source_error",
]);

const RUN_ANOMALY_CODES: ReadonlySet<FeedbackMotif> = new Set([
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
  "review_no_verdict",
  "run_no_pr",
  "run_no_change",
  "run_blocked",
  "fix_no_push",
]);

const MOTIF_LABELS: Readonly<Record<FeedbackMotif, string>> = {
  fix_no_push: "Fix run without push",
  intervention_recurring: "Recurring intervention",
  launch_uncertain: "Uncertain launch",
  post_pr_fix_cycle: "Post-PR fix cycle",
  prune_failed: "Worktree prune failed",
  review_no_verdict: "Review without verdict",
  run_blocked: "Blocked run",
  run_no_change: "Run without changes",
  run_no_pr: "Run without PR",
  source_error: "Repeated source error",
  terminal_auth: "Terminal auth required",
  terminal_blocked: "Blocked terminal",
  terminal_close_failed: "Terminal close failed",
  terminal_error: "Terminal error",
  terminal_not_found: "Lost terminal",
  terminal_status: "Terminal attention required",
  terminal_trust: "Terminal trust prompt",
};

function collapseWhitespace(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
  const clean = collapseWhitespace(value);
  return clean.length <= maxLength
    ? clean
    : `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

function shortRepoName(repo: Repo): string {
  const slash = repo.indexOf("/");
  return slash === -1 ? repo : repo.slice(slash + 1);
}

function workLabelFor(work: WorkId | null, fallback: string): string {
  if (work === null) {
    return fallback;
  }
  if (work.startsWith("linear:")) {
    return work.slice("linear:".length);
  }
  const ghNum = GH_WORK_NUM_RE.exec(work)?.groups?.num;
  if (ghNum !== undefined) {
    return `#${ghNum}`;
  }
  const bbNum = BB_WORK_NUM_RE.exec(work)?.groups?.num;
  return bbNum === undefined ? fallback : `PR #${bbNum}`;
}

interface RecentAuditEvent {
  readonly at: Timestamp;
  readonly event: string;
  readonly fingerprint: string | null;
  readonly fromStatus: string | null;
  readonly harnessFingerprint: string | null;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly workId: WorkId | null;
}

const rawAuditSchema = z.looseObject({
  at: z.string(),
  detail: z.record(z.string(), z.unknown()).optional(),
  event: z.string(),
  repo: z.string().nullable().optional(),
});

function parseOptionalWorkId(raw: unknown): WorkId | null {
  if (typeof raw !== "string" || raw.length === 0) {
    return null;
  }
  if (raw.startsWith("linear:")) {
    return workId.linear(raw.slice("linear:".length));
  }
  const gh = GITHUB_WORK_RE.exec(raw)?.groups;
  if (gh !== undefined) {
    const repo = parseRepo(gh.repo ?? "");
    if (repo === null) {
      return null;
    }
    return gh.kind === "issues"
      ? workId.githubIssue(repo, Number(gh.num))
      : workId.githubPullRequest(repo, Number(gh.num));
  }
  const bb = BITBUCKET_WORK_RE.exec(raw)?.groups;
  if (bb !== undefined) {
    const repo = parseRepo(bb.repo ?? "");
    return repo === null
      ? null
      : workId.bitbucketPullRequest(repo, Number(bb.num));
  }
  return null;
}

function readBoundedTail(path: string): string {
  const { size } = statSync(path);
  const start = Math.max(0, size - MAX_AUDIT_READ_BYTES);
  const length = size - start;
  if (length <= 0) {
    return "";
  }
  const buffer = Buffer.alloc(length);
  const descriptor = openSync(path, "r");
  try {
    readSync(descriptor, buffer, 0, length, start);
  } finally {
    closeSync(descriptor);
  }
  const text = buffer.toString("utf8");
  if (start === 0) {
    return text;
  }
  const firstNewline = text.indexOf("\n");
  return firstNewline === -1 ? "" : text.slice(firstNewline + 1);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function parseAuditLine(
  line: string,
  cutoffMs: number,
): RecentAuditEvent | null {
  const parsed = rawAuditSchema.safeParse(parseJsonLine(line));
  if (!parsed.success || !INTERVENTION_EVENTS.has(parsed.data.event)) {
    return null;
  }
  const at = parseTimestamp(parsed.data.at);
  if (at === null || Date.parse(at) < cutoffMs) {
    return null;
  }
  const detail = parsed.data.detail ?? {};
  const repo =
    typeof parsed.data.repo === "string"
      ? (parseRepo(parsed.data.repo) ?? null)
      : null;
  return {
    at,
    event: parsed.data.event,
    fingerprint: stringOrNull(detail.fingerprint),
    fromStatus: stringOrNull(detail.from_status),
    harnessFingerprint: stringOrNull(detail.harness_fingerprint),
    repo,
    runId: stringOrNull(detail.run_id),
    workId: parseOptionalWorkId(detail.work_id),
  };
}

function readRecentInterventionAudits(
  stateDirectory: string,
  cutoffMs: number,
): readonly RecentAuditEvent[] {
  if (stateDirectory === "") {
    return [];
  }
  const path = join(stateDirectory, AUDIT_FILE);
  if (!existsSync(path)) {
    return [];
  }
  try {
    return readBoundedTail(path)
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => parseAuditLine(line, cutoffMs))
      .filter((item): item is RecentAuditEvent => item !== null);
  } catch {
    return [];
  }
}

export type { RecentAuditEvent };
export {
  COCKPIT_MOTIFS,
  MAX_TITLE_LENGTH,
  MOTIF_LABELS,
  RUN_ANOMALY_CODES,
  collapseWhitespace,
  parseOptionalWorkId,
  readRecentInterventionAudits,
  shortRepoName,
  truncateText,
  workLabelFor,
};

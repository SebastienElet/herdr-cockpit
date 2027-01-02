import { EXIT, type Repo, type Timestamp, type WorkId } from "../contracts.ts";
import {
  type FeedbackCreateCommand,
  extractCreatedIssueUrl,
} from "./feedback-parse.ts";
import {
  type FeedbackIssuePreview,
  formatPublishedFeedback,
  repoFromWorkId,
} from "./feedback-sanitize.ts";
import {
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import type { FeedbackRecordRow } from "./types.ts";
import type { Io } from "../tool.ts";
import type { Paths } from "../paths.ts";
import type { Snapshot } from "./collect.ts";
import { loadConfig } from "../config.ts";
import packageJson from "../../package.json" with { type: "json" };

const FEEDBACK_WINDOW_MS = 604_800_000;
const GH_CREATE_TIMEOUT_MS = 30_000;
const GITHUB_WORK_RE =
  /^github:(?<repo>[^/]+\/[^/]+)\/(?<kind>issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BITBUCKET_WORK_RE =
  /^bitbucket:(?<repo>[^/]+\/[^/]+)\/pull-requests\/(?<num>[1-9][0-9]*)$/u;

function isSuppressedByRecord(
  record: FeedbackRecordRow | undefined,
  observedAt: Timestamp,
  nowMs: number,
): boolean {
  if (record === undefined) {
    return false;
  }
  if (
    record.status === "reported" &&
    nowMs - Date.parse(record.recorded_at) < FEEDBACK_WINDOW_MS
  ) {
    return true;
  }
  return observedAt <= record.recorded_at;
}

function deriveWorkUrl(work: WorkId | null): string | null {
  if (work === null) {
    return null;
  }
  const gh = GITHUB_WORK_RE.exec(work)?.groups;
  if (gh !== undefined) {
    return `https://github.com/${gh.repo ?? ""}/${gh.kind ?? "issues"}/${gh.num ?? ""}`;
  }
  const bb = BITBUCKET_WORK_RE.exec(work)?.groups;
  if (bb !== undefined) {
    return `https://bitbucket.org/${bb.repo ?? ""}/pull-requests/${bb.num ?? ""}`;
  }
  return null;
}

function resolveCandidateUrl(
  input: Readonly<{
    repo: Repo | null;
    repoForges: ReadonlyMap<Repo, "github" | "bitbucket">;
    urls: ReadonlyMap<WorkId, string>;
    work: WorkId | null;
  }>,
): string | null {
  if (input.work !== null) {
    const indexed = input.urls.get(input.work);
    if (indexed !== undefined) {
      return indexed;
    }
    const derived = deriveWorkUrl(input.work);
    if (derived !== null) {
      return derived;
    }
  }
  if (input.repo === null) {
    return null;
  }
  const host =
    input.repoForges.get(input.repo) === "bitbucket"
      ? "bitbucket.org"
      : "github.com";
  return `https://${host}/${input.repo}`;
}

interface ResolvedFeedbackTarget {
  readonly originPublic: boolean;
  readonly repo: Repo;
  readonly targetPublic: boolean;
}

function resolveTargetRepo(
  command: FeedbackCreateCommand,
  configPath: string,
  registryPath?: string,
): Readonly<
  | ({ readonly ok: true } & ResolvedFeedbackTarget)
  | { readonly ok: false; readonly error: string }
> {
  const loaded = loadConfig(configPath);
  if (!loaded.ok) {
    return { error: loaded.error, ok: false };
  }
  const overrides =
    registryPath === undefined
      ? new Map<string, unknown>()
      : readOverridesFromRegistry(registryPath);
  const effective = effectiveConfig(loaded.config, overrides);
  const feedbackConfig = effective.feedback ?? loaded.config.feedback;
  const targetRepo =
    command.target === "cockpit"
      ? feedbackConfig.cockpit_repo
      : feedbackConfig.harness_repo;
  if (targetRepo === null) {
    return {
      error: "feedback.harness_repo is not configured in config.toml",
      ok: false,
    };
  }
  const originRepo = command.repo ?? repoFromWorkId(command.workId);
  return {
    ok: true,
    originPublic:
      originRepo === null
        ? false
        : (effective.repos.get(originRepo)?.public ?? false),
    repo: targetRepo,
    targetPublic: effective.repos.get(targetRepo)?.public ?? true,
  };
}

function buildFeedbackIssuePreview(
  command: FeedbackCreateCommand,
  target: ResolvedFeedbackTarget,
  harnessFingerprint: string | null,
): FeedbackIssuePreview {
  return formatPublishedFeedback({
    cockpitVersion: packageJson.version,
    count: command.count,
    harnessFingerprint,
    motif: command.motif,
    note: command.note,
    originPublic: target.originPublic,
    repo: command.repo,
    runId: command.runId,
    sha: command.sha,
    target: command.target,
    targetPublic: target.targetPublic,
    targetRepo: target.repo,
    title: command.title,
    url: command.url,
    workId: command.workId,
  });
}

function buildWorkUrlIndex(snapshot: Snapshot): Map<WorkId, string> {
  const urls = new Map<WorkId, string>();
  for (const repoEntry of snapshot.repos) {
    for (const item of [
      ...repoEntry.tickets.items,
      ...repoEntry.reviews.items,
      ...(repoEntry.myPullRequests?.items ?? []),
    ]) {
      urls.set(item.work_id, item.url);
    }
  }
  return urls;
}

function buildUrlResolver(
  snapshot: Snapshot,
): (work: WorkId | null, repo: Repo | null) => string | null {
  const urls = buildWorkUrlIndex(snapshot);
  const repoForges = new Map<Repo, "github" | "bitbucket">(
    [...snapshot.config.repos].map(([repo, cfg]) => [repo, cfg.forge]),
  );
  return (work, repo) => resolveCandidateUrl({ repo, repoForges, urls, work });
}

async function publishGithubIssue(
  preview: FeedbackIssuePreview,
  io: Io,
): Promise<
  | { readonly ok: true; readonly issueUrl: string }
  | { readonly ok: false; readonly code: number }
> {
  const args = [
    "gh",
    "issue",
    "create",
    "-R",
    preview.targetRepo,
    "--title",
    preview.title,
    "--body",
    preview.body,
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

function formatFeedbackPreviewText(preview: FeedbackIssuePreview): string {
  const visibility = preview.targetPublic ? "Public" : "Private";
  return `Target: ${preview.targetRepo} (${visibility})\nTitle: ${preview.title}\n\n${preview.body}\n`;
}

async function confirmFeedbackCreate(
  preview: FeedbackIssuePreview,
  io: Io,
): Promise<boolean> {
  io.err(`${formatFeedbackPreviewText(preview)}\n`);
  if (io.confirm === undefined) {
    io.err(
      "cockpit-tick feedback: confirmation required; re-run with --yes to publish\n",
    );
    return false;
  }
  const accepted = await io.confirm("Publish this issue? [y/N] ");
  if (!accepted) {
    io.err("cockpit-tick feedback: cancelled\n");
  }
  return accepted;
}

function prepareFeedbackPreview(
  command: FeedbackCreateCommand,
  input: Readonly<{ harnessFingerprint: string | null; paths: Paths }>,
  io: Io,
):
  | { readonly ok: true; readonly preview: FeedbackIssuePreview }
  | { readonly ok: false; readonly code: number } {
  const resolved = resolveTargetRepo(
    command,
    input.paths.config,
    input.paths.registry,
  );
  if (!resolved.ok) {
    io.err(`cockpit-tick feedback: ${resolved.error}\n`);
    return { code: EXIT.usage, ok: false };
  }
  return {
    ok: true,
    preview: buildFeedbackIssuePreview(
      command,
      resolved,
      input.harnessFingerprint,
    ),
  };
}

export type { FeedbackIssuePreview } from "./feedback-sanitize.ts";
export { formatPublishedFeedback } from "./feedback-sanitize.ts";
export type { ResolvedFeedbackTarget };
export {
  FEEDBACK_WINDOW_MS,
  buildFeedbackIssuePreview,
  buildUrlResolver,
  confirmFeedbackCreate,
  deriveWorkUrl,
  formatFeedbackPreviewText,
  isSuppressedByRecord,
  prepareFeedbackPreview,
  publishGithubIssue,
  resolveCandidateUrl,
  resolveTargetRepo,
};

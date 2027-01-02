import type { Repo, Timestamp, WorkId } from "../contracts.ts";
import {
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import type { FeedbackCreateCommand } from "./feedback-parse.ts";
import type { FeedbackRecordRow } from "./types.ts";
import type { Snapshot } from "./collect.ts";
import { loadConfig } from "../config.ts";
import packageJson from "../../package.json" with { type: "json" };

const FEEDBACK_WINDOW_MS = 604_800_000;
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
    ...(command.sha === null ? [] : [`- **Commit:** \`${command.sha}\``]),
    ...(command.url === null ? [] : [`- **Link:** ${command.url}`]),
    ...(command.reason === null ? [] : [`- **Reason:** ${command.reason}`]),
  ];
  return command.note.length > 0
    ? `${command.note}\n\n${lines.join("\n")}`
    : lines.join("\n");
}

function resolveTargetRepo(
  command: FeedbackCreateCommand,
  configPath: string,
  registryPath?: string,
): Readonly<
  | { readonly ok: true; readonly repo: Repo }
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
  if (command.target === "cockpit") {
    return { ok: true, repo: feedbackConfig.cockpit_repo };
  }
  if (command.target === "harness") {
    return feedbackConfig.harness_repo === null
      ? {
          error: "feedback.harness_repo is not configured in config.toml",
          ok: false,
        }
      : { ok: true, repo: feedbackConfig.harness_repo };
  }
  if (command.repo === null) {
    return {
      error: "--repo <owner/name> is required when --target current_repo",
      ok: false,
    };
  }
  const repoConfig = effective.repos.get(command.repo);
  if (repoConfig !== undefined && repoConfig.forge !== "github") {
    return {
      error: `${command.repo} uses forge = "${repoConfig.forge}" and cannot open GitHub issues`,
      ok: false,
    };
  }
  return { ok: true, repo: command.repo };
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

export {
  FEEDBACK_WINDOW_MS,
  buildUrlResolver,
  deriveWorkUrl,
  formatIssueBody,
  isSuppressedByRecord,
  resolveCandidateUrl,
  resolveTargetRepo,
};

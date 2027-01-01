import {
  DEFAULT_LOCALE,
  formatActivityEvent,
  formatActivityReason,
  msg,
} from "./i18n.js";
import { shortKeyFromWorkId, shortRepo, shortSha } from "./model.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const GITHUB_ISSUE_URL_RE =
  /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9][0-9]*)$/;
const GITHUB_PR_URL_RE =
  /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/;
const BITBUCKET_PR_URL_RE =
  /^bitbucket:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull-requests\/([1-9][0-9]*)$/;

export const ACTIVITY_EVENTS = [
  "auto_launched",
  "auto_closed",
  "auto_pruned",
  "prune_failed",
  "auto_merged",
  "auto_skipped",
];

export function activityRowKey(entry, index) {
  return `${entry?.at ?? ""}:${entry?.event ?? ""}:${entry?.work_id ?? ""}:${entry?.run_id ?? ""}:${index}`;
}

export function activityReposFrom(entries, activeRepo = "all") {
  const repos = new Set();
  for (const entry of entries ?? []) {
    if (typeof entry?.repo === "string" && entry.repo.length > 0) {
      repos.add(entry.repo);
    }
  }
  if (
    typeof activeRepo === "string" &&
    activeRepo.length > 0 &&
    activeRepo !== "all"
  ) {
    repos.add(activeRepo);
  }
  return [...repos];
}

export function filterActivityEntries(entries, filters = {}) {
  const repo = filters?.repo ?? "all";
  const event = filters?.event ?? "all";
  return (entries ?? []).filter((entry) => {
    if (!entry) return false;
    if (repo !== "all" && entry.repo !== repo) return false;
    if (event !== "all" && entry.event !== event) return false;
    return true;
  });
}

export function countActivityLast24h(entries, nowMs) {
  let count = 0;
  for (const entry of entries ?? []) {
    const parsed = Date.parse(entry?.at ?? "");
    if (!Number.isFinite(parsed)) continue;
    const age = nowMs - parsed;
    if (age >= 0 && age <= DAY_MS) count += 1;
  }
  return count;
}

export function formatActivityTime(iso, options = null) {
  if (!iso) return "—";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  const date = new Date(parsed);
  const hours = options?.utc ? date.getUTCHours() : date.getHours();
  const minutes = options?.utc ? date.getUTCMinutes() : date.getMinutes();
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function formatActivityActionTitle(entry, locale = DEFAULT_LOCALE) {
  const eventLabel = formatActivityEvent(entry?.event, locale);
  const workKey = shortKeyFromWorkId(entry?.work_id);
  return workKey ? `${eventLabel} · ${workKey}` : eventLabel;
}

export function formatActivitySummaryText(entry, locale = DEFAULT_LOCALE) {
  const reasonText = formatActivityReason(entry, locale);
  const kind = entry?.kind;
  const kindKey = kind ? `activity.kind.${kind}` : null;
  const kindText = kindKey ? msg(locale, kindKey) : null;
  const parts = [];
  if (kindText && kindText !== kindKey) parts.push(kindText);
  if (reasonText) parts.push(reasonText);
  return parts.join(" · ") || formatActivityEvent(entry?.event, locale);
}

export function formatActivityMetaLine(entry, locale = DEFAULT_LOCALE) {
  const parts = [];
  const repoLabel = shortRepo(entry?.repo);
  if (repoLabel) parts.push(repoLabel);
  const summary = formatActivitySummaryText(entry, locale);
  if (summary) parts.push(summary);
  return parts.join(" · ");
}

export function formatActivityDetailLine(entry) {
  const parts = [];
  if (entry?.run_id) parts.push(`run: ${entry.run_id}`);
  if (entry?.branch) parts.push(`branch: ${entry.branch}`);
  if (entry?.sha) parts.push(`sha: ${shortSha(entry.sha)}`);
  parts.push(`rule: ${entry?.event ?? ""} · ${entry?.reason ?? ""}`);
  if (entry?.detail) parts.push(entry.detail);
  return parts.join("  ·  ");
}

function deriveUrlFromWorkId(workId) {
  const raw = String(workId ?? "");
  const ghIssue = GITHUB_ISSUE_URL_RE.exec(raw);
  if (ghIssue) return `https://github.com/${ghIssue[1]}/issues/${ghIssue[2]}`;
  const ghPr = GITHUB_PR_URL_RE.exec(raw);
  if (ghPr) return `https://github.com/${ghPr[1]}/pull/${ghPr[2]}`;
  const bbPr = BITBUCKET_PR_URL_RE.exec(raw);
  if (bbPr) return `https://bitbucket.org/${bbPr[1]}/pull-requests/${bbPr[2]}`;
  return null;
}

function findStateUrl(state, workId) {
  if (!state || !workId) return null;
  const pools = [
    state.tickets,
    state.triage,
    state.reviews,
    state.my_pull_requests,
    state.auto_merged_pull_requests,
  ];
  for (const list of pools) {
    if (!Array.isArray(list)) continue;
    const match = list.find((item) => item?.work_id === workId);
    if (typeof match?.url === "string" && match.url.startsWith("https://")) {
      return match.url;
    }
  }
  return null;
}

export function resolveActivityOpenTarget(entry, vm) {
  if (!entry) return null;
  const runId = entry.run_id;
  if (runId && vm && !vm.hcDown) {
    const run = (vm.state?.runs ?? []).find((item) => item?.run_id === runId);
    if (run?.terminal_id && vm.liveIds?.has?.(run.terminal_id)) {
      return { kind: "terminal", terminalId: run.terminal_id };
    }
  }
  const url =
    findStateUrl(vm?.state, entry.work_id) ??
    deriveUrlFromWorkId(entry.work_id);
  return url ? { kind: "url", url } : null;
}

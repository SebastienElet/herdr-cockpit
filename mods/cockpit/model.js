import {
  DEFAULT_LOCALE,
  formatActionError,
  formatDeliveryStatus,
  formatFullAutoBlockers,
  formatInterventionSummary,
  formatQueueWait,
  getCategoryMeta,
  getTabs,
  msg,
  normalizeLocale,
} from "./i18n.js";
import { buildFeedbackViewModel } from "./feedback-model.js";

export const STALE_MS = 15 * 60 * 1000;
export const UNDO_WINDOW_MS = 5000;
export const LAUNCH_TRIAGE_SECTION_ID = "launch-triage";
export const YOURS_TRIAGE_SECTION_ID = "yours-triage";
export const YOURS_FEEDBACK_SECTION_ID = "yours-feedback";
export const DEFAULT_FOLDED_SECTIONS = [
  LAUNCH_TRIAGE_SECTION_ID,
  YOURS_TRIAGE_SECTION_ID,
  YOURS_FEEDBACK_SECTION_ID,
];
export const TRIAGE_OPTIMISTIC_TTL_MS = 60_000;
export const TRIAGE_VISIBLE_LIMIT = 5;

export const TABS = getTabs(DEFAULT_LOCALE);

export const TEMPLATES = ["agy", "codex", "claude"];

export const TEMPLATE_LABELS = {
  agy: "Agy",
  codex: "Codex",
  claude: "Claude",
};

export const CATEGORY_ORDER = [
  "decision",
  "human_action",
  "validation",
  "external_wait",
];

export const CATEGORY_META = getCategoryMeta(DEFAULT_LOCALE);

export const DELIVERY_RANK = {
  none: 0,
  sending: 2,
  stale: 3,
  uncertain: 3,
  sent: 4,
  applied: 5,
};

export const SOURCE_ICONS = {
  github: "mods/cockpit/icons/github.svg",
  linear: "mods/cockpit/icons/linear.svg",
  bitbucket: "mods/cockpit/icons/bitbucket.svg",
  hc: "mods/cockpit/icons/hc.svg",
  history: "mods/cockpit/icons/history.svg",
  inbox: "mods/cockpit/icons/inbox.svg",
  refresh: "mods/cockpit/icons/refresh.svg",
  settings: "mods/cockpit/icons/settings.svg",
};

const GITHUB_ISSUE_RE = /^github:[^/]+\/[^/]+\/issues\/([1-9][0-9]*)$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PULL_REQUEST_RE =
  /^(?:github|bitbucket):[^/]+\/[^/]+\/(?:pull|pull-requests)\/([1-9][0-9]*)$/;
const LINEAR_RE = /^linear:([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;
const ARBITRATE_RE = /^arbitrate:([^/]+\/[^/]+)$/;

export function shortRepo(repo) {
  const value = String(repo ?? "");
  const slash = value.lastIndexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
}

export function shortKeyFromWorkId(workId) {
  const value = String(workId ?? "");
  const issueMatch = GITHUB_ISSUE_RE.exec(value);
  if (issueMatch) return `#${issueMatch[1]}`;
  const prMatch = PULL_REQUEST_RE.exec(value);
  if (prMatch) return `PR #${prMatch[1]}`;
  const linearMatch = LINEAR_RE.exec(value);
  if (linearMatch) return linearMatch[1];
  const arbMatch = ARBITRATE_RE.exec(value);
  if (arbMatch) return `Arbitrate ${shortRepo(arbMatch[1])}`;
  const colon = value.indexOf(":");
  return colon >= 0 ? value.slice(colon + 1) : value;
}

export function prWorkIdForTicket(ticket) {
  if (!ticket?.pr?.number || !ticket.repo) return null;
  const prUrl = String(ticket.pr.url ?? "");
  return prUrl.includes("bitbucket.org")
    ? `bitbucket:${ticket.repo}/pull-requests/${ticket.pr.number}`
    : `github:${ticket.repo}/pull/${ticket.pr.number}`;
}

export function buildWorkIndex(state) {
  const index = new Map();
  const add = (workId, key, title) => {
    if (typeof workId !== "string" || workId.length === 0 || index.has(workId))
      return;
    index.set(workId, {
      key: key || shortKeyFromWorkId(workId),
      title: title || null,
    });
  };
  for (const ticket of state?.tickets ?? []) {
    if (ticket) add(ticket.work_id, ticket.key, ticket.title);
  }
  for (const review of state?.reviews ?? []) {
    if (review)
      add(
        review.work_id,
        review.number != null ? `PR #${review.number}` : null,
        review.title,
      );
  }
  for (const pr of state?.my_pull_requests ?? []) {
    if (pr)
      add(pr.work_id, pr.number != null ? `PR #${pr.number}` : null, pr.title);
  }
  for (const entry of state?.queue ?? []) {
    if (entry) add(entry.work_id, null, entry.title);
  }
  for (const ticket of state?.tickets ?? []) {
    const prWorkId = prWorkIdForTicket(ticket);
    if (!prWorkId) continue;
    add(prWorkId, `PR #${ticket.pr.number}`, ticket.title);
  }
  for (const run of state?.runs ?? []) {
    if (run && typeof run.title === "string" && run.title.trim().length > 0) {
      add(run.work_id, null, run.title);
    }
  }
  return index;
}

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;

export function normalizeSearchText(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function shortSha(sha) {
  return typeof sha === "string" && sha.length >= 7 ? sha.slice(0, 7) : "—";
}

export function formatAge(iso, nowMs, locale = DEFAULT_LOCALE) {
  if (!iso) return msg(locale, "age.never");
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return `${diffSec} s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} h ${diffMin % 60} m`;
  return msg(locale, "age.days", { n: Math.floor(diffH / 24) });
}

export function cleanText(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatBodyText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function oneLine(value, maxLen = 140) {
  const clean = cleanText(value);
  return clean.length <= maxLen
    ? clean
    : `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function formatWorkRef(workId, sameRepo = null) {
  const raw = String(workId ?? "").trim();
  const gh = raw.match(/^github:([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)$/);
  if (gh) {
    const [, repo, num] = gh;
    return sameRepo && repo === sameRepo
      ? `#${num}`
      : `${shortRepo(repo)}#${num}`;
  }
  const bb = raw.match(/^bitbucket:([^/]+\/[^/]+)\/pull-requests\/(\d+)$/);
  if (bb) {
    const [, repo, num] = bb;
    return sameRepo && repo === sameRepo
      ? `#${num}`
      : `${shortRepo(repo)}#${num}`;
  }
  const linear = raw.match(/^linear:(.+)$/);
  if (linear) return linear[1];
  return raw;
}

export function stripKeyPrefix(title, key) {
  const clean = cleanText(title);
  if (!key) return clean;
  const escaped = String(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    clean
      .replace(new RegExp(`^${escaped}(?:\\s*[·:\\-–]\\s*|\\s+)`), "")
      .trim() || clean
  );
}

export function formatInterventionTitle(item, keyText) {
  const base = stripKeyPrefix(item?.title, keyText);
  return base
    .replace(
      /\s*\(((?:github|bitbucket|linear):[^)\s]+)\)/g,
      (_m, ref) => ` · ${formatWorkRef(ref, item?.repo)}`,
    )
    .replace(
      /(?:github|bitbucket):[^/\s]+\/[^/\s]+\/(?:issues|pull|pull-requests)\/\d+/g,
      (ref) => formatWorkRef(ref, item?.repo),
    );
}

export function extractProductContext(body) {
  const clean = cleanText(body).replace(/`/g, "");
  if (!clean) return null;
  const beforeOptions = clean.split(/\s+A\s*(?:\([^)]*\))?\s*:/)[0].trim();
  const withoutDate = beforeOptions
    .replace(/^\d{4}-\d{2}-\d{2}\.?\s*/, "")
    .trim();
  return withoutDate || null;
}

export function isRedundantRunBody(item) {
  const body = cleanText(item?.body);
  if (!body) return true;
  const match = /^Run\s+\S+\s+\([^)]*\)\s*:\s*(.*)$/.exec(body);
  if (!match) return false;
  const detail = match[1].trim();
  return detail.length === 0 || cleanText(item?.title).includes(detail);
}

export function parseState(text, locale = DEFAULT_LOCALE) {
  if (text === null || text === undefined)
    return { kind: "missing", state: null, error: null };
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || data.v !== 1) {
      return {
        kind: "invalid",
        state: null,
        error: msg(locale, "state.unsupportedVersion"),
      };
    }
    return { kind: "ready", state: data, error: null };
  } catch (err) {
    return {
      kind: "invalid",
      state: null,
      error: oneLine(err?.message ?? String(err), 120),
    };
  }
}

const OPTIMISTIC_REPO_KEY_RE =
  /^repo\.([^/]+\/.+)\.(max_active|auto_tickets|auto_review|auto_rebase|auto_merge)$/;
const FEEDBACK_REPO_VALUE_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function applyOptimisticConfig(state, pendingConfig) {
  if (!state || !pendingConfig) return state;
  const { key, value } = pendingConfig;
  if (key === "paused") {
    return { ...state, paused: Boolean(value) };
  }
  if (key === "feedback.mode") {
    if (value !== "manual" && value !== "auto") return state;
    const prevFeedback = state.feedback ?? {
      candidates: [],
      cockpit_version: null,
      harness_fingerprint: null,
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: null,
      },
    };
    return {
      ...state,
      feedback: {
        ...prevFeedback,
        mode: value,
      },
    };
  }
  if (key === "feedback.harness_repo") {
    if (
      typeof value !== "string" ||
      value.length > 100 ||
      !FEEDBACK_REPO_VALUE_RE.test(value)
    ) {
      return state;
    }
    const prevFeedback = state.feedback ?? {
      candidates: [],
      cockpit_version: null,
      harness_fingerprint: null,
      mode: "manual",
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: null,
      },
    };
    return {
      ...state,
      feedback: {
        ...prevFeedback,
        targets: {
          ...prevFeedback.targets,
          harness_repo: value,
        },
      },
    };
  }
  if (key === "max_active") {
    if (
      !state.capacity ||
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 0
    ) {
      return state;
    }
    return {
      ...state,
      capacity: {
        ...state.capacity,
        max_active: value,
      },
    };
  }
  const match = OPTIMISTIC_REPO_KEY_RE.exec(key);
  if (match) {
    const [, repo, field] = match;
    const repoCap = state.capacity?.repos?.[repo];
    if (repoCap) {
      if (
        field === "max_active" &&
        (typeof value !== "number" || !Number.isInteger(value) || value < 0)
      ) {
        return state;
      }
      if (
        field === "auto_review" &&
        (Boolean(repoCap.public) || repoCap.trusted === false)
      ) {
        return state;
      }
      if (field === "auto_rebase" && repoCap.trusted === false) {
        return state;
      }
      if (
        field === "auto_merge" &&
        typeof repoCap.forge === "string" &&
        repoCap.forge !== "github"
      ) {
        return state;
      }
      return {
        ...state,
        capacity: {
          ...state.capacity,
          repos: {
            ...state.capacity.repos,
            [repo]: {
              ...repoCap,
              [field]: value,
            },
          },
        },
      };
    }
  }
  return state;
}

function findRunForPendingStop(state, terminalId, runId = null) {
  const runs = state?.runs ?? [];
  if (runId) {
    const byId = runs.find((run) => run && run.run_id === runId);
    if (byId) return byId;
  }
  if (!terminalId) return null;
  return runs.find((run) => run && run.terminal_id === terminalId) ?? null;
}

export function buildPendingStopEntry({
  id,
  kind,
  terminalId,
  fingerprint,
  state,
  nowMs,
}) {
  const run = findRunForPendingStop(state, terminalId);
  const workIndex = buildWorkIndex(state);
  const work = run?.work_id ? workIndex.get(run.work_id) : null;
  const targetLabel = run?.work_id
    ? (work?.key ?? shortKeyFromWorkId(run.work_id))
    : null;
  return {
    id,
    kind,
    terminalId,
    fingerprint,
    runId: run?.run_id ?? null,
    workId: run?.work_id ?? null,
    targetLabel,
    status: "staging",
    staged: null,
    startedAt: nowMs,
    expiresAt: nowMs + UNDO_WINDOW_MS,
  };
}

export function formatUndoBannerMessage(pendingUndo, locale = DEFAULT_LOCALE) {
  const subject =
    pendingUndo?.targetLabel || msg(locale, "undo.defaultSubject");
  return msg(locale, "undo.bannerMessage", { subject });
}

export function shouldRestoreOnUndo(staged) {
  return Boolean(
    staged &&
    typeof staged.run_id === "string" &&
    staged.run_id.length > 0 &&
    typeof staged.previous_state === "string" &&
    staged.previous_state.length > 0 &&
    staged.previous_state !== "abandoned" &&
    staged.previous_state !== staged.state,
  );
}

export function applyPendingStops(state, entries) {
  if (!state || !Array.isArray(entries) || entries.length === 0) return state;
  const activeEntries = entries.filter(
    (entry) => entry && entry.status !== "undoing",
  );
  if (activeEntries.length === 0) return state;

  const hiddenFingerprints = new Set();
  const hiddenTerminals = new Set();
  const abandonedRunIds = new Set();
  const hiddenWorkIds = new Set();

  for (const entry of activeEntries) {
    if (entry.fingerprint) hiddenFingerprints.add(entry.fingerprint);
    if (entry.terminalId) hiddenTerminals.add(entry.terminalId);
    const run = findRunForPendingStop(
      state,
      entry.terminalId,
      entry.staged?.run_id ?? entry.runId,
    );
    if (run) {
      if (!(entry.kind === "interrupt" && run.state === "closed")) {
        abandonedRunIds.add(run.run_id);
      }
      if (run.work_id) hiddenWorkIds.add(run.work_id);
    } else if (entry.workId) {
      hiddenWorkIds.add(entry.workId);
    }
  }

  const interventions = (state.interventions ?? []).filter((item) => {
    if (!item) return false;
    if (hiddenFingerprints.has(item.fingerprint)) return false;
    if (
      item.origin === "agent" &&
      item.terminal_id &&
      hiddenTerminals.has(item.terminal_id)
    ) {
      return false;
    }
    return true;
  });

  const runs = (state.runs ?? []).map((run) =>
    run && abandonedRunIds.has(run.run_id)
      ? { ...run, state: "abandoned" }
      : run,
  );

  const queue = (state.queue ?? []).filter(
    (entry) => !entry || !hiddenWorkIds.has(entry.work_id),
  );

  return {
    ...state,
    interventions,
    runs,
    queue,
  };
}

export function triageActionArgs(action, item) {
  if (action !== "assign" && action !== "close") return null;
  if (
    !item ||
    typeof item.work_id !== "string" ||
    !GITHUB_ISSUE_RE.test(item.work_id)
  ) {
    return null;
  }
  return ["triage", "--action", action, "--id", item.work_id];
}

export function triageActionBlockReason(
  item,
  busyAction,
  locale = DEFAULT_LOCALE,
) {
  if (busyAction) return msg(locale, "block.actionInProgress");
  if (!triageActionArgs("assign", item)) {
    return msg(locale, "tickets.triageInvalidTarget");
  }
  return null;
}

export function formatTriageError(result, locale = DEFAULT_LOCALE) {
  const formatted = formatActionError("triage", result, locale);
  return {
    level: formatted.level,
    message: formatted.message,
  };
}

export function agentInterventionMeta(item, locale = DEFAULT_LOCALE) {
  if (!item || typeof item !== "object") return [];
  const delivery = formatDeliveryStatus(item.delivery, locale);
  return [
    item.repo ? shortRepo(item.repo) : null,
    item.terminalMissing ? msg(locale, "intervention.terminalMissing") : null,
    item.blockedTerminal ? msg(locale, "intervention.terminalBlocked") : null,
    delivery,
  ].filter(Boolean);
}

export function applyResolvedTriage(state, resolvedTriage, nowMs) {
  if (!state || !resolvedTriage) return state;
  const items = state.triage;
  if (!Array.isArray(items) || items.length === 0) return state;
  const hidden = new Set();
  for (const [workId, resolvedAt] of Object.entries(resolvedTriage)) {
    if (
      typeof resolvedAt === "number" &&
      Number.isFinite(resolvedAt) &&
      nowMs - resolvedAt < TRIAGE_OPTIMISTIC_TTL_MS
    ) {
      hidden.add(workId);
    }
  }
  if (hidden.size === 0) return state;
  const nextTriage = items.filter((item) => !item || !hidden.has(item.work_id));
  if (nextTriage.length === items.length) return state;
  return { ...state, triage: nextTriage };
}

export function pruneResolvedTriage(state, resolvedTriage, nowMs) {
  if (!resolvedTriage) return {};
  const present = new Set(
    (Array.isArray(state?.triage) ? state.triage : [])
      .map((item) => item?.work_id)
      .filter(Boolean),
  );
  const next = {};
  for (const [workId, resolvedAt] of Object.entries(resolvedTriage)) {
    if (
      present.has(workId) &&
      typeof resolvedAt === "number" &&
      Number.isFinite(resolvedAt) &&
      nowMs - resolvedAt < TRIAGE_OPTIMISTIC_TTL_MS
    ) {
      next[workId] = resolvedAt;
    }
  }
  return next;
}

export function pruneTriageErrors(state, triageErrors) {
  if (!triageErrors) return {};
  const present = new Set(
    (Array.isArray(state?.triage) ? state.triage : [])
      .map((item) => item?.work_id)
      .filter(Boolean),
  );
  const next = {};
  for (const [workId, err] of Object.entries(triageErrors)) {
    if (present.has(workId) && err) {
      next[workId] = err;
    }
  }
  return next;
}

function compareTriageNewestFirst(left, right) {
  const leftMs = Date.parse(String(left?.created_at ?? ""));
  const rightMs = Date.parse(String(right?.created_at ?? ""));
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid && rightValid && leftMs !== rightMs) {
    return rightMs - leftMs;
  }
  if (leftValid !== rightValid) {
    return leftValid ? -1 : 1;
  }
  return String(left?.work_id ?? "").localeCompare(
    String(right?.work_id ?? ""),
  );
}

function triageSearchHaystack(item) {
  const labels = Array.isArray(item?.labels) ? item.labels : [];
  return normalizeSearchText(
    [
      item?.number != null ? `#${item.number}` : "",
      item?.number != null ? String(item.number) : "",
      item?.title ?? "",
      item?.repo ?? "",
      item?.repo ? shortRepo(item.repo) : "",
      item?.author ?? "",
      ...labels,
      item?.body_excerpt ?? "",
    ]
      .filter(Boolean)
      .join(" "),
  );
}

export function selectVisibleTriageItems(
  items,
  query = "",
  limit = TRIAGE_VISIBLE_LIMIT,
) {
  const valid = (Array.isArray(items) ? items : []).filter(
    (item) => item && typeof item === "object",
  );
  const sorted = [...valid];
  sorted.sort(compareTriageNewestFirst);
  const normalizedQuery = normalizeSearchText(query);
  const tokens = normalizedQuery ? normalizedQuery.split(" ") : [];
  const filtered =
    tokens.length === 0
      ? sorted
      : sorted.filter((item) => {
          const haystack = triageSearchHaystack(item);
          return tokens.every((token) => haystack.includes(token));
        });
  const cap =
    typeof limit === "number" && Number.isFinite(limit) && limit >= 0
      ? Math.floor(limit)
      : TRIAGE_VISIBLE_LIMIT;
  return {
    items: filtered.slice(0, cap),
    matchedCount: filtered.length,
    query: normalizedQuery,
    totalCount: sorted.length,
  };
}

export function buildTriageGithubUrl(items) {
  const valid = Array.isArray(items) ? items : [];
  const repos = [];
  const seen = new Set();
  for (const item of valid) {
    const repo = typeof item?.repo === "string" ? item.repo.trim() : "";
    if (!repo || seen.has(repo) || !GITHUB_REPO_RE.test(repo)) continue;
    seen.add(repo);
    repos.push(repo);
  }
  if (repos.length === 0) return null;
  if (repos.length === 1) {
    return `https://github.com/${repos[0]}/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee`;
  }
  const sortedRepos = [...repos];
  sortedRepos.sort((left, right) => left.localeCompare(right));
  const terms = [
    "is:open",
    "is:issue",
    "no:assignee",
    ...sortedRepos.map((repo) => `repo:${repo}`),
  ];
  return `https://github.com/issues?q=${terms.map(encodeURIComponent).join("+")}`;
}

export function hasInterventionDraft(drafts, fp) {
  return Boolean(
    typeof fp === "string" &&
    fp.length > 0 &&
    drafts &&
    Object.prototype.hasOwnProperty.call(drafts, fp) &&
    typeof drafts[fp] === "string" &&
    drafts[fp].trim().length > 0,
  );
}

export function setInterventionDraft(drafts, fp, value) {
  const base = drafts ?? {};
  if (typeof fp !== "string" || fp.length === 0) return base;
  const text = typeof value === "string" ? value : "";
  const exists = Object.prototype.hasOwnProperty.call(base, fp);
  if (text.trim().length === 0) {
    if (!exists) return base;
    const next = { ...base };
    delete next[fp];
    return next;
  }
  if (exists && base[fp] === text) return base;
  return { ...base, [fp]: text };
}

export function clearInterventionDraft(drafts, fp) {
  const base = drafts ?? {};
  if (
    typeof fp !== "string" ||
    fp.length === 0 ||
    !Object.prototype.hasOwnProperty.call(base, fp)
  ) {
    return base;
  }
  const next = { ...base };
  delete next[fp];
  return next;
}

export function resolveInterventionDraft(drafts, fp, fallback = "") {
  if (hasInterventionDraft(drafts, fp)) {
    return { value: drafts[fp], fromDraft: true };
  }
  return {
    value: typeof fallback === "string" ? fallback : "",
    fromDraft: false,
  };
}

export function syncInterventionDraft({ drafts, fp, value, baseline = null }) {
  const base = drafts ?? {};
  if (typeof fp !== "string" || fp.length === 0) {
    return { drafts: base, baseline };
  }
  const text = typeof value === "string" ? value : "";
  if (baseline && baseline.fp === fp && text === baseline.value) {
    return { drafts: base, baseline };
  }
  return {
    drafts: setInterventionDraft(base, fp, text),
    baseline: null,
  };
}

export function isActiveInterventionFingerprint(state, fp) {
  if (typeof fp !== "string" || fp.length === 0) return false;
  return (Array.isArray(state?.interventions) ? state.interventions : []).some(
    (item) => item?.fingerprint === fp && item.delivery !== "applied",
  );
}

export function pruneInterventionDrafts(state, drafts) {
  if (!drafts) return {};
  if (!state || typeof state !== "object") return { ...drafts };
  const active = new Set(
    (Array.isArray(state.interventions) ? state.interventions : [])
      .filter((item) => item?.fingerprint && item.delivery !== "applied")
      .map((item) => item.fingerprint),
  );
  const next = {};
  for (const [fp, text] of Object.entries(drafts)) {
    if (active.has(fp) && typeof text === "string" && text.trim().length > 0) {
      next[fp] = text;
    }
  }
  return next;
}

export function mergeDeliveryState(serverState, localRecord) {
  const server = serverState || "none";
  if (!localRecord) return server;
  if (localRecord.state === "sending" && server === "none") return "sending";
  if (server === "applied" || localRecord.state === "applied") return "applied";
  const serverRank = DELIVERY_RANK[server] ?? 0;
  const localRank = DELIVERY_RANK[localRecord.state] ?? 0;
  return localRank >= serverRank ? localRecord.state : server;
}

export function runById(state) {
  const map = new Map();
  for (const run of state?.runs ?? []) {
    if (run && typeof run.run_id === "string") map.set(run.run_id, run);
  }
  return map;
}

export function isLostRun(run, liveTerminalIds, hcOk) {
  if (!run) return false;
  if (run.state === "lost") return true;
  if (!hcOk) return false;
  if (
    (run.state === "active" || run.state === "launching") &&
    run.terminal_id
  ) {
    return !liveTerminalIds.has(run.terminal_id);
  }
  return false;
}

export function isSourceDown(state, repo, kind) {
  const entry = state?.sources?.repos?.[repo]?.[kind];
  return Boolean(entry && entry.ok === false);
}

export function isReviewActionable(review) {
  if (!review || review.is_draft) return false;
  return !review.verdict || review.verdict.sha !== review.head_sha;
}

export function prFixReasons(pr, locale = DEFAULT_LOCALE) {
  if (!pr || typeof pr !== "object") return [];
  const reasons = [];
  if (pr.mergeable === "conflicting") reasons.push(msg(locale, "fix.conflict"));
  if (pr.codex_review === "findings") reasons.push("Codex");
  const unresolved =
    typeof pr.unresolved_threads === "number" &&
    Number.isFinite(pr.unresolved_threads)
      ? Math.max(0, Math.floor(pr.unresolved_threads))
      : 0;
  if (unresolved > 0)
    reasons.push(msg(locale, "fix.comments", { count: unresolved }));
  if (pr.ci === "fail") reasons.push("CI ✕");
  const decision = pr.review_decision ?? pr.review;
  if (decision === "changes-needed")
    reasons.push(msg(locale, "fix.changesRequested"));
  return reasons;
}

export function isPrFixable(pr) {
  return prFixReasons(pr).length > 0;
}

export function formatFixSummaryForPrompt(pr, locale = DEFAULT_LOCALE) {
  const reasons = prFixReasons(pr, locale);
  if (reasons.length > 0) return reasons.join(" · ");
  return pr?.ci ?? msg(locale, "fix.seeForge");
}

export function findLinkedTicketForPr(state, prWorkId) {
  if (!prWorkId) return null;
  return (
    (state?.tickets ?? []).find(
      (item) => prWorkIdForTicket(item) === prWorkId,
    ) ?? null
  );
}

export function findLinkedMyPrForTicket(state, ticket) {
  const prWorkId = prWorkIdForTicket(ticket);
  if (!prWorkId) return null;
  return (
    (state?.my_pull_requests ?? []).find((item) => item.work_id === prWorkId) ??
    null
  );
}

export function effectiveTicketPr(state, ticket) {
  if (!ticket?.pr) return null;
  const linked = findLinkedMyPrForTicket(state, ticket);
  return {
    ...ticket.pr,
    codex_review: ticket.pr.codex_review ?? linked?.codex_review,
    mergeable: ticket.pr.mergeable ?? linked?.mergeable,
    unresolved_threads:
      ticket.pr.unresolved_threads ?? linked?.unresolved_threads,
  };
}

export function normalizeTerminalStatus(status) {
  if (typeof status === "string") return status;
  if (
    status &&
    typeof status === "object" &&
    typeof status.state === "string"
  ) {
    return status.state;
  }
  return null;
}

export function isRunActive(run, liveIds, hcOk) {
  if (!run) return false;
  if (
    run.state !== "active" &&
    run.state !== "launching" &&
    run.state !== "reserved"
  )
    return false;
  return !isLostRun(run, liveIds, hcOk);
}

function findActiveRunIn(state, runs, liveIds, hcOk, workIds, runId = null) {
  const fromId = runId ? runs.get(runId) : null;
  if (isRunActive(fromId, liveIds, hcOk)) return fromId;
  const ids = Array.isArray(workIds)
    ? workIds.filter(Boolean)
    : [workIds].filter(Boolean);
  if (ids.length === 0) return null;
  return (
    (state?.runs ?? []).find(
      (r) => ids.includes(r.work_id) && isRunActive(r, liveIds, hcOk),
    ) ?? null
  );
}

export function findActiveRun(vm, workIds, runId = null) {
  if (!vm) return null;
  return findActiveRunIn(
    vm.state,
    vm.runs,
    vm.liveIds,
    !vm.hcDown,
    workIds,
    runId,
  );
}

export function launchBlockDetail(
  vm,
  spec,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!vm) {
    return {
      attention: true,
      code: "state_unavailable",
      reason: msg(locale, "block.stateUnavailable"),
    };
  }
  if (!spec || typeof spec !== "object") {
    return {
      attention: true,
      code: "target_unavailable",
      reason: msg(locale, "block.targetUnavailable"),
    };
  }
  const { repo, sourceKind, blockedBy, activeRun } = spec;
  if (!repo || !sourceKind) {
    return {
      attention: true,
      code: "target_incomplete",
      reason: msg(locale, "block.targetIncomplete"),
    };
  }
  if (!Array.isArray(blockedBy) || activeRun === undefined) {
    return {
      attention: true,
      code: "prereqs_unverified",
      reason: msg(locale, "block.launchPrereqsUnverified"),
    };
  }
  if (vm.stale) {
    return {
      attention: true,
      code: "state_stale",
      reason: msg(locale, "block.stateStale"),
    };
  }
  if (vm.hcDown) {
    return {
      attention: true,
      code: "hc_unavailable",
      reason: msg(locale, "block.hcUnavailable"),
    };
  }
  if (isSourceDown(vm.state, repo, sourceKind)) {
    return {
      attention: true,
      code: "source_error",
      reason: msg(locale, "block.sourceError"),
    };
  }
  if (blockedBy.length > 0) {
    return {
      attention: true,
      code: "open_dependency",
      reason: msg(locale, "block.openDependency", { count: blockedBy.length }),
    };
  }
  if (isRunActive(activeRun, vm.liveIds, !vm.hcDown)) {
    return {
      attention: false,
      code: "already_running",
      reason: msg(locale, "block.alreadyRunning"),
    };
  }
  const cap = vm.state.capacity;
  if ((cap?.active ?? 0) >= (cap?.max_active ?? 0)) {
    return {
      attention: false,
      code: "machine_cap_reached",
      reason: msg(locale, "block.machineCapReached", {
        active: cap?.active ?? 0,
        max: cap?.max_active ?? 0,
      }),
    };
  }
  const repoCap = cap?.repos?.[repo];
  if (repoCap && repoCap.active >= repoCap.max_active) {
    return {
      attention: false,
      code: "repo_cap_reached",
      reason: msg(locale, "block.repoCapReached", {
        active: repoCap.active,
        max: repoCap.max_active,
        repo: shortRepo(repo),
      }),
    };
  }
  return null;
}

export function launchBlockReason(
  vm,
  spec,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return launchBlockDetail(vm, spec, locale)?.reason ?? null;
}

export function ticketLaunchBlockDetail(
  vm,
  ticket,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!ticket) {
    return {
      attention: true,
      code: "ticket_not_found",
      reason: msg(locale, "block.ticketNotFound"),
    };
  }
  return launchBlockDetail(
    vm,
    {
      repo: ticket.repo,
      sourceKind: "tracker",
      blockedBy: ticket.blocked_by,
      activeRun: findActiveRun(vm, [ticket.work_id], ticket.run_id),
    },
    locale,
  );
}

export function ticketLaunchBlockReason(
  vm,
  ticket,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return ticketLaunchBlockDetail(vm, ticket, locale)?.reason ?? null;
}

export function fixLaunchBlockDetail(
  vm,
  ticket,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!ticket?.pr) {
    return {
      attention: true,
      code: "pr_to_fix_not_found",
      reason: msg(locale, "block.prToFixNotFound"),
    };
  }
  const prWorkId = prWorkIdForTicket(ticket);
  if (!prWorkId || !ticket.pr.head_sha) {
    return {
      attention: true,
      code: "pr_incomplete",
      reason: msg(locale, "block.prIncomplete"),
    };
  }
  const linkedMyPr = findLinkedMyPrForTicket(vm?.state, ticket);
  return launchBlockDetail(
    vm,
    {
      repo: ticket.repo,
      sourceKind: "forge",
      blockedBy: [],
      activeRun: findActiveRun(
        vm,
        [prWorkId, ticket.work_id],
        linkedMyPr?.run_id ?? ticket.run_id,
      ),
    },
    locale,
  );
}

export function fixLaunchBlockReason(
  vm,
  ticket,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return fixLaunchBlockDetail(vm, ticket, locale)?.reason ?? null;
}

export function myPrFixLaunchBlockDetail(
  vm,
  pr,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!pr) {
    return {
      attention: true,
      code: "pr_to_fix_not_found",
      reason: msg(locale, "block.prToFixNotFound"),
    };
  }
  if (!pr.work_id || !pr.head_sha) {
    return {
      attention: true,
      code: "pr_incomplete",
      reason: msg(locale, "block.prIncomplete"),
    };
  }
  const linkedTicket = findLinkedTicketForPr(vm?.state, pr.work_id);
  return launchBlockDetail(
    vm,
    {
      repo: pr.repo,
      sourceKind: "forge",
      blockedBy: [],
      activeRun: findActiveRun(
        vm,
        [pr.work_id, linkedTicket?.work_id],
        pr.run_id ?? linkedTicket?.run_id ?? null,
      ),
    },
    locale,
  );
}

export function myPrFixLaunchBlockReason(
  vm,
  pr,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return myPrFixLaunchBlockDetail(vm, pr, locale)?.reason ?? null;
}

export function reviewLaunchBlockDetail(
  vm,
  review,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!review) {
    return {
      attention: true,
      code: "pr_not_found",
      reason: msg(locale, "block.prNotFound"),
    };
  }
  return launchBlockDetail(
    vm,
    {
      repo: review.repo,
      sourceKind: "forge",
      blockedBy: [],
      activeRun: findActiveRun(vm, [review.work_id], review.run_id),
    },
    locale,
  );
}

export function reviewLaunchBlockReason(
  vm,
  review,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return reviewLaunchBlockDetail(vm, review, locale)?.reason ?? null;
}

export function resolveQueueLaunch(
  vm,
  entry,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!vm || !entry)
    return {
      kind: null,
      target: null,
      blockAttention: true,
      blockCode: "target_not_found",
      blockReason: msg(locale, "block.targetNotFound"),
    };
  if (entry.kind === "ticket") {
    const ticket =
      (vm.state.tickets ?? []).find((item) => item.work_id === entry.work_id) ??
      null;
    if (!ticket)
      return {
        kind: "ticket",
        target: null,
        blockAttention: true,
        blockCode: "ticket_not_found",
        blockReason: msg(locale, "block.ticketNotFound"),
      };
    const detail = ticketLaunchBlockDetail(vm, ticket, locale);
    return {
      kind: "ticket",
      target: ticket,
      blockAttention: Boolean(detail?.attention),
      blockCode: detail?.code ?? null,
      blockReason: detail?.reason ?? null,
    };
  }
  if (entry.kind === "review") {
    const review =
      (vm.state.reviews ?? []).find((item) => item.work_id === entry.work_id) ??
      null;
    if (!review)
      return {
        kind: "review",
        target: null,
        blockAttention: true,
        blockCode: "pr_not_found",
        blockReason: msg(locale, "block.prNotFound"),
      };
    const detail = reviewLaunchBlockDetail(vm, review, locale);
    return {
      kind: "review",
      target: review,
      blockAttention: Boolean(detail?.attention),
      blockCode: detail?.code ?? null,
      blockReason: detail?.reason ?? null,
    };
  }
  if (entry.kind === "fix") {
    const myPr =
      (vm.state.my_pull_requests ?? []).find(
        (item) => item.work_id === entry.work_id,
      ) ?? null;
    if (myPr) {
      const detail = myPrFixLaunchBlockDetail(vm, myPr, locale);
      return {
        kind: "fix",
        targetKind: "pr",
        target: myPr,
        blockAttention: Boolean(detail?.attention),
        blockCode: detail?.code ?? null,
        blockReason: detail?.reason ?? null,
      };
    }
    const ticket =
      (vm.state.tickets ?? []).find(
        (item) =>
          item.work_id === entry.work_id ||
          (item.pr && prWorkIdForTicket(item) === entry.work_id),
      ) ?? null;
    if (!ticket?.pr)
      return {
        kind: "fix",
        target: null,
        blockAttention: true,
        blockCode: "pr_to_fix_not_found",
        blockReason: msg(locale, "block.prToFixNotFound"),
      };
    const detail = fixLaunchBlockDetail(vm, ticket, locale);
    return {
      kind: "fix",
      targetKind: "ticket",
      target: ticket,
      blockAttention: Boolean(detail?.attention),
      blockCode: detail?.code ?? null,
      blockReason: detail?.reason ?? null,
    };
  }
  return {
    kind: null,
    target: null,
    blockAttention: true,
    blockCode: "unknown_target_kind",
    blockReason: msg(locale, "block.unknownTargetKind"),
  };
}

export function queueFixHasCodexFindings(state, entry) {
  if (!state || !entry || entry.kind !== "fix") return false;
  return (state.my_pull_requests ?? []).some(
    (item) =>
      item?.work_id === entry.work_id && item.codex_review === "findings",
  );
}

export function isCodexOnlyFix(state, entry) {
  if (!state || !entry || entry.kind !== "fix") return false;
  const myPr = (state.my_pull_requests ?? []).find(
    (item) => item?.work_id === entry.work_id,
  );
  return Boolean(
    myPr &&
    myPr.mergeable !== "conflicting" &&
    myPr.codex_review === "findings",
  );
}

export function queueEntryKindLabel(state, entry, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  if (!entry) return msg(lang, "queue.item");
  if (entry.kind === "ticket") return msg(lang, "launch.type.ticket");
  if (entry.kind === "review") return msg(lang, "launch.type.review");
  if (entry.kind === "fix") {
    return isCodexOnlyFix(state, entry)
      ? msg(lang, "launch.type.codexFix")
      : msg(lang, "launch.type.conflictFix");
  }
  return msg(lang, "queue.item");
}

export function isQueueEntryAutoAllowed(state, entry) {
  if (!state || !entry) return false;
  const repoCap = state.capacity?.repos?.[entry.repo];
  if (!repoCap) return false;
  if (entry.kind === "ticket") {
    return Boolean(repoCap.auto_tickets);
  }
  if (entry.kind === "review") {
    return (
      Boolean(repoCap.auto_review) &&
      !repoCap.public &&
      repoCap.trusted !== false
    );
  }
  if (entry.kind === "fix") {
    const autoRebase =
      Boolean(repoCap.auto_rebase) && repoCap.trusted !== false;
    const autoCodexFix =
      Boolean(repoCap.auto_merge) &&
      repoCap.forge === "github" &&
      queueFixHasCodexFindings(state, entry);
    return autoRebase || autoCodexFix;
  }
  return false;
}

export function launchManualReason(state, spec, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  const { kind = null, repo = null, typeCode = null } = spec ?? {};
  const repoCap = state?.capacity?.repos?.[repo];
  if (!kind || !repoCap) return null;
  if (kind === "review") {
    if (repoCap.public || repoCap.trusted === false) {
      return msg(lang, "queue.manualReason.autoReviewLocked");
    }
    return msg(lang, "queue.manualReason.autoReviewOff");
  }
  if (kind === "ticket") {
    return msg(lang, "queue.manualReason.autoTicketsOff");
  }
  if (kind === "fix") {
    if (typeCode === "fix") {
      return null;
    }
    if (typeCode === "codex_fix") {
      return typeof repoCap.forge === "string" && repoCap.forge !== "github"
        ? msg(lang, "queue.manualReason.autoMergeUnavailable")
        : msg(lang, "queue.manualReason.autoMergeOff");
    }
    if (repoCap.trusted === false) {
      return msg(lang, "queue.manualReason.autoRebaseLocked");
    }
    return msg(lang, "queue.manualReason.autoRebaseOff");
  }
  return null;
}

export function queueManualReason(state, entry, locale = DEFAULT_LOCALE) {
  if (!entry) return null;
  const typeCode =
    entry.kind === "fix"
      ? isCodexOnlyFix(state, entry)
        ? "codex_fix"
        : "conflict_fix"
      : entry.kind;
  return launchManualReason(
    state,
    { kind: entry.kind, repo: entry.repo, typeCode },
    locale,
  );
}

export function describeQueueEntry(
  vm,
  entry,
  resolved,
  busyConfig = null,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  const lang = normalizeLocale(locale);
  const state = vm?.state ?? null;
  const kindLabel = queueEntryKindLabel(state, entry, lang);
  const manualBlock = resolved?.blockReason ?? null;
  const blockedAttention =
    Boolean(manualBlock) && resolved?.blockAttention !== false;
  const autoAllowed = isQueueEntryAutoAllowed(state, entry);
  let modeLabel;
  let manualReason = null;
  let autoReady = false;
  let blocked = false;
  let tooltip;

  if (manualBlock) {
    modeLabel = msg(lang, "queue.launchDisabled", { reason: manualBlock });
    blocked = true;
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else if (!autoAllowed) {
    modeLabel = msg(lang, "launch.mode.manual");
    manualReason = queueManualReason(state, entry, lang);
    tooltip = manualReason
      ? `${kindLabel} · ${modeLabel} (${manualReason})`
      : `${kindLabel} · ${modeLabel}`;
  } else if (state?.paused) {
    modeLabel = msg(lang, "queue.autoPaused");
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else if (!entry?.launchable) {
    const isPausedWait =
      entry?.wait?.code === "paused" ||
      entry?.wait_reason === "Paused" ||
      entry?.wait_reason === "Pause active";
    modeLabel =
      isPausedWait && busyConfig === "cfg:paused"
        ? msg(lang, "header.confirming")
        : formatQueueWait(entry, lang);
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else {
    modeLabel = msg(lang, "queue.readyAuto");
    autoReady = true;
    tooltip = `${kindLabel} · ${modeLabel}`;
  }

  return {
    autoReady,
    blocked,
    blockedAttention,
    kindLabel,
    manualReason,
    modeLabel,
    subtitle: `${shortRepo(entry?.repo)} · ${kindLabel} · ${modeLabel}`,
    tooltip,
  };
}

export function drawerLaunchBlockDetail(
  vm,
  drawer,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!drawer) return null;
  if (!vm) {
    return {
      attention: true,
      code: "state_unavailable",
      reason: msg(locale, "block.stateUnavailable"),
    };
  }
  if (drawer.kind === "ticket") {
    const ticket =
      (vm.state.tickets ?? []).find((item) => item.work_id === drawer.workId) ??
      null;
    return ticketLaunchBlockDetail(vm, ticket, locale);
  }
  if (drawer.kind === "review") {
    const review =
      (vm.state.reviews ?? []).find((item) => item.work_id === drawer.workId) ??
      null;
    return reviewLaunchBlockDetail(vm, review, locale);
  }
  if (drawer.kind === "fix") {
    const myPr =
      (vm.state.my_pull_requests ?? []).find(
        (item) => item.work_id === drawer.workId,
      ) ?? null;
    if (myPr) return myPrFixLaunchBlockDetail(vm, myPr, locale);
    const ticket =
      (vm.state.tickets ?? []).find(
        (item) =>
          item.pr &&
          (prWorkIdForTicket(item) === drawer.workId ||
            item.work_id === drawer.sourceWorkId),
      ) ?? null;
    return fixLaunchBlockDetail(vm, ticket, locale);
  }
  return {
    attention: true,
    code: "unknown_target_kind",
    reason: msg(locale, "block.unknownTargetKind"),
  };
}

export function drawerLaunchBlockReason(
  vm,
  drawer,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return drawerLaunchBlockDetail(vm, drawer, locale)?.reason ?? null;
}

export function defaultProductConfirmNote(
  item,
  action,
  optionKey,
  locale = DEFAULT_LOCALE,
) {
  if (action !== "decide") return "";
  const proposal = item?.proposal;
  const suggested =
    typeof proposal?.suggested_answer === "string"
      ? proposal.suggested_answer
      : "";
  const proposalMatchesOption =
    suggested.trim().length > 0 &&
    (proposal.option_key ? optionKey === proposal.option_key : !optionKey);
  if (proposalMatchesOption) return suggested;
  return optionKey
    ? msg(locale, "product.optionSelected", { key: optionKey })
    : "";
}

export function templateDisplayName(template) {
  const raw = cleanText(template);
  if (!raw) return "";
  const known = TEMPLATE_LABELS[raw.toLowerCase()];
  if (known) return known;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function launchConfirmLabel(
  template,
  busy = false,
  locale = DEFAULT_LOCALE,
) {
  if (busy) return msg(locale, "launch.launching");
  const name = templateDisplayName(template);
  return name
    ? msg(locale, "launch.launchAgent", { agent: name })
    : msg(locale, "launch.launch");
}

export function promptPreviewFallbackLabel(locale = DEFAULT_LOCALE) {
  return msg(locale, "launch.promptFallback");
}

export function createLaunchDrawer(spec, defaultPromptPath) {
  return {
    ...spec,
    branch: spec.branch ?? spec.target?.branch ?? null,
    modeLabel: spec.modeLabel ?? null,
    template: spec.template || "agy",
    typeLabel: spec.typeLabel ?? null,
    promptPath: defaultPromptPath,
    promptExpanded: false,
    previewStatus: "loading",
    preview: null,
    previewError: null,
  };
}

export function promptPreviewArgs(spec) {
  if (!spec?.kind || !spec?.workId) return null;
  const args = ["preview-prompt", "--kind", spec.kind, "--id", spec.workId];
  if (typeof spec.branch === "string" && spec.branch.length > 0) {
    args.push("--branch", spec.branch);
  }
  return args;
}

export function parsePromptPreviewOutput(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) return null;
  try {
    const data = JSON.parse(stdout);
    if (
      !data ||
      typeof data !== "object" ||
      data.v !== 1 ||
      typeof data.prompt !== "string" ||
      data.prompt.length === 0
    ) {
      return null;
    }
    return {
      branch:
        typeof data.branch === "string" && data.branch.length > 0
          ? data.branch
          : null,
      entrySkill:
        typeof data.entry_skill === "string" && data.entry_skill.length > 0
          ? data.entry_skill
          : null,
      prompt: data.prompt,
      sourcePath:
        typeof data.source_path === "string" && data.source_path.length > 0
          ? data.source_path
          : null,
    };
  } catch {
    return null;
  }
}

export function applyPromptPreviewResult(drawer, result) {
  if (!drawer || !result) return drawer;
  return {
    ...drawer,
    branch: result.branch ?? drawer.branch ?? null,
    promptPath: result.sourcePath ?? drawer.promptPath,
    previewStatus: "ready",
    preview: result.prompt,
    previewError: null,
  };
}

export function applyPromptPreviewFallback(
  drawer,
  fallbackText,
  errorMessage = null,
) {
  if (!drawer) return drawer;
  return {
    ...drawer,
    previewStatus: "fallback",
    preview: buildPromptPreview(fallbackText, drawer.kind, drawer.target),
    previewError: errorMessage ? oneLine(errorMessage, 140) : null,
  };
}

export function buildPromptPreview(templateText, kind, target) {
  const base =
    templateText ??
    (kind === "review"
      ? "Review pull request #{{pr.number}} in {{repo}} at commit `{{pr.head_sha}}`.\nTitle: {{pr.title}} ({{pr.url}})."
      : kind === "fix"
        ? "Fix pull request #{{pr.number}} in {{repo}} on branch {{branch}} (`{{pr.head_sha}}`).\nChecks: {{ci.failing_checks}}."
        : "Implement {{ticket.key}} in {{repo}} on branch {{branch}}.\nTitle: {{ticket.title}} ({{ticket.url}}).");
  const vars = {
    repo: target.repo ?? "",
    branch: target.branch ?? "auto",
    "ticket.key": target.key ?? "",
    "ticket.title": target.title ?? "",
    "ticket.url": target.url ?? "",
    "pr.number": target.number != null ? String(target.number) : "",
    "pr.title": target.title ?? "",
    "pr.url": target.url ?? "",
    "pr.head_sha": target.head_sha ?? "",
    "ci.failing_checks": target.failing_checks ?? "see forge",
    result_path: "~/.local/state/herdr-cockpit/runs/<run_id>.json",
    verdict_path: "~/.local/state/herdr-cockpit/verdicts/<run_id>.json",
  };
  return base.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match,
  );
}

export const DEFAULT_FULL_AUTO_BLOCKERS = formatFullAutoBlockers(
  null,
  DEFAULT_LOCALE,
);

export function hasDatedSource(option) {
  return Boolean(
    option?.recommended &&
    typeof option.source_date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(option.source_date),
  );
}

export function validProposalFor(item) {
  const proposal = item?.proposal;
  if (!proposal || typeof proposal !== "object") return null;
  if (proposal.fingerprint && proposal.fingerprint !== item.fingerprint)
    return null;
  if (item.repo && proposal.repo && proposal.repo !== item.repo) return null;
  return proposal;
}

export function pruneFailureInfo(item) {
  const info = item?.prune_failure;
  if (
    !info ||
    typeof info !== "object" ||
    typeof info.path !== "string" ||
    info.path.length === 0
  ) {
    return null;
  }
  const reason =
    typeof info.reason === "string" && info.reason.trim().length > 0
      ? cleanText(info.reason)
      : formatBodyText(item.body);
  return {
    path: info.path,
    reason,
  };
}

export function interventionBadgeLabel() {
  return null;
}

export function agentInterventionOptions(item) {
  const raw = item?.agentOptions ?? item?.options;
  if (!Array.isArray(raw)) return [];
  const options = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const label = cleanText(entry.label);
    const value = cleanText(entry.value ?? entry.label);
    if (!label || !value) continue;
    const key = typeof entry.key === "string" ? cleanText(entry.key) : "";
    options.push(key ? { key, label, value } : { label, value });
  }
  return options;
}

export function agentOptionAnswer(option) {
  if (!option || typeof option !== "object") return "";
  return cleanText(option.value ?? option.label);
}

export function agentQuestionText(item) {
  const body = formatBodyText(item?.body);
  if (body.length > 0 && !isRedundantRunBody(item)) return body;
  return "";
}

function resolveAgentWorkKey(item, runByTerminal, workIndex) {
  const reasonKey = cleanText(item?.reason?.work_key);
  if (reasonKey && reasonKey !== item?.terminal_id) return reasonKey;
  const run = item?.terminal_id ? runByTerminal.get(item.terminal_id) : null;
  if (!run?.work_id) return null;
  return workIndex.get(run.work_id)?.key ?? shortKeyFromWorkId(run.work_id);
}

export function formatAgentInterventionTitle(item, workKey = null) {
  let base = cleanText(item?.title);
  if (item?.terminal_id) {
    const escapedTerm = String(item.terminal_id).replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
    base = base
      .replace(new RegExp(`^${escapedTerm}(?:\\s*[·:\\-–—]\\s*|\\s+)`), "")
      .trim();
  }
  base = base
    .replace(
      /\s*\(((?:github|bitbucket|linear):[^)\s]+)\)/g,
      (_m, ref) => ` · ${formatWorkRef(ref, item?.repo)}`,
    )
    .replace(
      /(?:github|bitbucket):[^/\s]+\/[^/\s]+\/(?:issues|pull|pull-requests)\/\d+/g,
      (ref) => formatWorkRef(ref, item?.repo),
    );
  const key = cleanText(workKey);
  if (!key) return base;
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^${escapedKey}(?:\\s*[·:\\-–—]|$)`).test(base)) {
    return base;
  }
  return base ? `${key} · ${base}` : key;
}

export function isArbitrableItem(item, repo = null) {
  if (!item || item.delivery === "applied") return false;
  if (repo !== null && item.repo !== repo) return false;
  return item.origin === "product" || item.category === "decision";
}

export function closeActionBlockReason(
  vm,
  busyAction,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (vm?.hcDown) return msg(locale, "block.hcUnavailable");
  if (busyAction) return msg(locale, "block.actionInProgress");
  return null;
}

export function arbitrateBlockDetail(
  vm,
  repo,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  if (!vm) {
    return {
      attention: true,
      code: "state_unavailable",
      reason: msg(locale, "block.stateUnavailable"),
    };
  }
  if (vm.stale) {
    return {
      attention: true,
      code: "state_stale",
      reason: msg(locale, "block.stateStale"),
    };
  }
  if (vm.hcDown) {
    return {
      attention: true,
      code: "hc_unavailable",
      reason: msg(locale, "block.hcUnavailable"),
    };
  }
  if (!repo) {
    return {
      attention: true,
      code: "select_repo",
      reason: msg(locale, "block.selectRepo"),
    };
  }
  const activeRepos = vm.state.arbitrator?.active_repos ?? [];
  if (activeRepos.includes(repo)) {
    return {
      attention: true,
      code: "arbitrator_active",
      reason: msg(locale, "block.arbitratorActive", { repo: shortRepo(repo) }),
    };
  }
  const hasArbitrable = vm.interventions.some((item) =>
    isArbitrableItem(item, repo),
  );
  const cap = vm.state.capacity;
  if ((cap?.active ?? 0) >= (cap?.max_active ?? 0)) {
    return {
      attention: !hasArbitrable,
      code: "machine_cap_reached",
      reason: msg(locale, "block.machineCapReached", {
        active: cap?.active ?? 0,
        max: cap?.max_active ?? 0,
      }),
    };
  }
  if (!hasArbitrable) {
    const hasNonArbitrableOpen = vm.interventions.some(
      (item) =>
        item.repo === repo &&
        item.delivery !== "applied" &&
        CATEGORY_META[item.category]?.actionable,
    );
    if (hasNonArbitrableOpen) {
      return {
        attention: true,
        code: "only_non_arbitrable_open",
        reason: msg(locale, "block.onlyNonArbitrableOpen", {
          repo: shortRepo(repo),
        }),
      };
    }
    return {
      attention: true,
      code: "no_arbitrable_open",
      reason: msg(locale, "block.noArbitrableOpen", { repo: shortRepo(repo) }),
    };
  }
  return null;
}

export function arbitrateBlockReason(
  vm,
  repo,
  locale = vm?.locale ?? DEFAULT_LOCALE,
) {
  return arbitrateBlockDetail(vm, repo, locale)?.reason ?? null;
}

export function buildViewModel(
  state,
  liveTerminals,
  nowMs,
  localDeliveries = {},
  locale = DEFAULT_LOCALE,
) {
  if (!state) return null;
  const lang = normalizeLocale(locale);
  const liveMap = new Map();
  for (const term of liveTerminals ?? []) {
    if (term && term.state !== "finished" && typeof term.address === "string") {
      liveMap.set(term.address, term);
    }
  }
  const liveIds = new Set(liveMap.keys());
  const hcSource = state.sources?.hc ?? {
    ok: false,
    observed_at: null,
    error: msg(lang, "state.hcUnknown"),
  };
  const hcDown = hcSource.ok === false;
  const inboxSource = state.sources?.inbox ?? {
    ok: false,
    observed_at: null,
    error: null,
  };
  const generatedMs = Date.parse(state.generated_at ?? "");
  const ageMs = Number.isFinite(generatedMs)
    ? Math.max(0, nowMs - generatedMs)
    : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(generatedMs) || ageMs > STALE_MS;

  const runs = runById(state);
  const runByTerminal = new Map();
  for (const run of state.runs ?? []) {
    if (run && run.terminal_id && !runByTerminal.has(run.terminal_id)) {
      runByTerminal.set(run.terminal_id, run);
    }
  }
  const workIndex = buildWorkIndex(state);
  const pinnedIds = new Set(
    (state.queue ?? [])
      .filter((entry) => entry.pinned)
      .map((entry) => entry.work_id),
  );
  const interventions = (state.interventions ?? []).map((item) => {
    const term = item.terminal_id ? liveMap.get(item.terminal_id) : null;
    const termStatus = normalizeTerminalStatus(term?.status);
    const localDel = localDeliveries[item.fingerprint];
    const delivery = mergeDeliveryState(item.delivery, localDel);
    const blockedTerminal =
      termStatus === "blocked" ||
      termStatus === "auth" ||
      termStatus === "trust" ||
      termStatus === "error";
    const proposal = validProposalFor(item);
    const pruneFailure = pruneFailureInfo(item);
    const localized = formatInterventionSummary(item, lang);
    const workKey =
      item.origin === "agent" && !pruneFailure
        ? resolveAgentWorkKey(item, runByTerminal, workIndex)
        : null;
    const agentOptions =
      item.origin === "agent" ? agentInterventionOptions(item) : [];
    const title =
      item.origin === "agent" && !pruneFailure
        ? formatAgentInterventionTitle(
            { ...item, title: localized.title },
            workKey,
          )
        : localized.title;
    return {
      ...item,
      agentOptions,
      body: localized.body,
      title,
      workKey,
      delivery,
      proposal,
      pruneFailure,
      canOpenFolder: Boolean(pruneFailure && pruneFailure.path.startsWith("/")),
      terminalMissing: Boolean(
        item.terminal_id && !hcDown && !liveIds.has(item.terminal_id),
      ),
      blockedTerminal,
      canInlineReply: Boolean(
        item.origin === "agent" &&
        item.terminal_id &&
        !hcDown &&
        liveIds.has(item.terminal_id) &&
        !blockedTerminal &&
        delivery !== "applied" &&
        delivery !== "sent",
      ),
      canDecideProduct: Boolean(
        item.origin === "product" &&
        item.product &&
        typeof item.product.id === "string" &&
        typeof item.product.revision === "string" &&
        delivery !== "applied",
      ),
    };
  });
  const openActionableInterventionTerminals = new Set(
    interventions
      .filter(
        (item) =>
          item.terminal_id &&
          item.delivery !== "applied" &&
          Boolean(CATEGORY_META[item.category]?.actionable),
      )
      .map((item) => item.terminal_id),
  );
  const lostRuns = (state.runs ?? [])
    .filter(
      (r) =>
        isLostRun(r, liveIds, !hcDown) &&
        !(
          r.terminal_id &&
          openActionableInterventionTerminals.has(r.terminal_id)
        ),
    )
    .map((r) => {
      const work = workIndex.get(r.work_id);
      return {
        ...r,
        workKey: work?.key ?? shortKeyFromWorkId(r.work_id),
        workTitle: work?.title ?? null,
      };
    });

  const actionableInterventions = interventions.filter(
    (item) =>
      CATEGORY_META[item.category]?.actionable && item.delivery !== "applied",
  ).length;
  const launchWorkIds = new Set();
  for (const entry of state.queue ?? []) {
    if (!entry?.work_id || launchWorkIds.has(entry.work_id)) continue;
    let entryActive = false;
    if (entry.kind === "ticket") {
      const ticket = (state.tickets ?? []).find(
        (item) => item.work_id === entry.work_id,
      );
      entryActive = Boolean(
        findActiveRunIn(
          state,
          runs,
          liveIds,
          !hcDown,
          [entry.work_id],
          ticket?.run_id ?? null,
        ),
      );
    } else if (entry.kind === "review") {
      const review = (state.reviews ?? []).find(
        (item) => item.work_id === entry.work_id,
      );
      entryActive = Boolean(
        findActiveRunIn(
          state,
          runs,
          liveIds,
          !hcDown,
          [entry.work_id],
          review?.run_id ?? null,
        ),
      );
    } else if (entry.kind === "fix") {
      const myPr = (state.my_pull_requests ?? []).find(
        (item) => item.work_id === entry.work_id,
      );
      const linkedTicket =
        findLinkedTicketForPr(state, entry.work_id) ??
        (state.tickets ?? []).find(
          (item) =>
            item.work_id === entry.work_id ||
            (item.pr && prWorkIdForTicket(item) === entry.work_id),
        ) ??
        null;
      const prWorkId =
        myPr?.work_id ??
        (linkedTicket ? prWorkIdForTicket(linkedTicket) : null) ??
        entry.work_id;
      entryActive = Boolean(
        findActiveRunIn(
          state,
          runs,
          liveIds,
          !hcDown,
          [prWorkId, linkedTicket?.work_id],
          myPr?.run_id ?? linkedTicket?.run_id ?? null,
        ),
      );
      if (!entryActive) launchWorkIds.add(prWorkId);
      continue;
    } else {
      entryActive = Boolean(
        findActiveRunIn(state, runs, liveIds, !hcDown, [entry.work_id], null),
      );
    }
    if (!entryActive) launchWorkIds.add(entry.work_id);
  }
  for (const pr of state.my_pull_requests ?? []) {
    if (!pr?.work_id || launchWorkIds.has(pr.work_id) || !isPrFixable(pr))
      continue;
    const linkedTicket = findLinkedTicketForPr(state, pr.work_id);
    if (
      findActiveRunIn(
        state,
        runs,
        liveIds,
        !hcDown,
        [pr.work_id, linkedTicket?.work_id],
        pr.run_id ?? linkedTicket?.run_id ?? null,
      )
    )
      continue;
    launchWorkIds.add(pr.work_id);
  }
  for (const ticket of state.tickets ?? []) {
    if (
      !ticket?.pr ||
      ticket.pr.state === "merged" ||
      ticket.pr.state === "closed"
    )
      continue;
    const prWorkId = prWorkIdForTicket(ticket);
    if (!prWorkId || launchWorkIds.has(prWorkId)) continue;
    if (!isPrFixable(effectiveTicketPr(state, ticket))) continue;
    const linkedMyPr = findLinkedMyPrForTicket(state, ticket);
    if (
      findActiveRunIn(
        state,
        runs,
        liveIds,
        !hcDown,
        [prWorkId, ticket.work_id],
        linkedMyPr?.run_id ?? ticket.run_id,
      )
    )
      continue;
    launchWorkIds.add(prWorkId);
  }
  for (const review of state.reviews ?? []) {
    if (
      !review?.work_id ||
      launchWorkIds.has(review.work_id) ||
      !isReviewActionable(review)
    )
      continue;
    if (
      findActiveRunIn(
        state,
        runs,
        liveIds,
        !hcDown,
        [review.work_id],
        review.run_id,
      )
    )
      continue;
    launchWorkIds.add(review.work_id);
  }
  for (const ticket of state.tickets ?? []) {
    if (
      !ticket?.work_id ||
      launchWorkIds.has(ticket.work_id) ||
      ticket.state !== "ready"
    )
      continue;
    if (
      findActiveRunIn(
        state,
        runs,
        liveIds,
        !hcDown,
        [ticket.work_id],
        ticket.run_id,
      )
    )
      continue;
    launchWorkIds.add(ticket.work_id);
  }

  const failedSources = [];
  if (hcDown)
    failedSources.push({
      id: "hc",
      kind: "hc",
      iconKey: "hc",
      label: "Herdr Core (hc)",
      ...hcSource,
    });
  if (inboxSource.ok === false && inboxSource.error) {
    failedSources.push({
      id: "inbox",
      kind: "inbox",
      iconKey: "inbox",
      label: "inbox.md",
      ...inboxSource,
    });
  }
  for (const [repo, entry] of Object.entries(state.sources?.repos ?? {})) {
    const repoForge =
      (state.reviews ?? []).find((r) => r.repo === repo)?.forge ??
      (state.my_pull_requests ?? []).find((pr) => pr.repo === repo)?.forge;
    const repoTracker = (state.tickets ?? []).find(
      (tk) => tk.repo === repo,
    )?.tracker;
    if (entry?.forge?.ok === false) {
      const iconKey =
        repoForge ??
        (String(entry.forge.error ?? "").includes("bkt")
          ? "bitbucket"
          : "github");
      failedSources.push({
        id: `forge:${repo}`,
        kind: "forge",
        iconKey,
        repo,
        label: `Forge · ${shortRepo(repo)}`,
        ...entry.forge,
      });
    }
    if (entry?.tracker?.ok === false) {
      const iconKey =
        repoTracker ??
        (String(entry.tracker.error ?? "").includes("linear")
          ? "linear"
          : "github");
      failedSources.push({
        id: `tracker:${repo}`,
        kind: "tracker",
        iconKey,
        repo,
        label: `Tracker · ${shortRepo(repo)}`,
        ...entry.tracker,
      });
    }
    if (entry?.triage?.ok === false) {
      failedSources.push({
        id: `triage:${repo}`,
        kind: "triage",
        iconKey: "github",
        repo,
        label: `Triage · ${shortRepo(repo)}`,
        ...entry.triage,
      });
    }
  }

  const arbitrator = {
    full_auto_available: Boolean(state.arbitrator?.full_auto_available),
    full_auto_blockers: formatFullAutoBlockers(state.arbitrator, lang),
    active_repos: Array.isArray(state.arbitrator?.active_repos)
      ? state.arbitrator.active_repos
      : [],
  };
  const arbitratableRepos = [
    ...new Set([
      ...Object.keys(state.capacity?.repos ?? {}),
      ...interventions.map((item) => item.repo).filter(Boolean),
    ]),
  ];

  const triage = Array.isArray(state.triage) ? state.triage : [];

  return {
    locale: lang,
    state,
    activity: Array.isArray(state.activity) ? state.activity : [],
    stale,
    ageLabel: formatAge(state.generated_at, nowMs, lang),
    hcSource,
    hcDown,
    inboxSource,
    failedSources,
    runs,
    pinnedIds,
    lostRuns,
    liveIds,
    interventions,
    triage,
    feedback: buildFeedbackViewModel(state),
    arbitrator,
    arbitratableRepos,
    counts: {
      launch: launchWorkIds.size,
      yours: actionableInterventions + lostRuns.length,
    },
  };
}

export function pickNextFocusTarget(vm) {
  if (!vm) return null;
  if (!vm.hcDown) {
    for (const category of CATEGORY_ORDER) {
      if (!CATEGORY_META[category].actionable) continue;
      const match = vm.interventions.find(
        (item) =>
          item.category === category &&
          item.delivery !== "applied" &&
          item.terminal_id &&
          vm.liveIds.has(item.terminal_id),
      );
      if (match)
        return {
          kind: "terminal",
          terminal: match.terminal_id,
          tab: "yours",
        };
    }
  }
  if (vm.counts.yours > 0) return { kind: "tab", tab: "yours" };
  if (!vm.hcDown) {
    const activeRun = (vm.state.runs ?? []).find(
      (r) =>
        r.terminal_id &&
        vm.liveIds.has(r.terminal_id) &&
        (r.state === "active" || r.state === "launching"),
    );
    if (activeRun)
      return {
        kind: "terminal",
        terminal: activeRun.terminal_id,
        tab: "launch",
      };
  }
  if (vm.counts.launch > 0) return { kind: "tab", tab: "launch" };
  return { kind: "tab", tab: "yours" };
}

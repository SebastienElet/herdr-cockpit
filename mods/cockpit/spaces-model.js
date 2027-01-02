import {
  STALE_MS,
  cleanText,
  formatInterventionTitle,
  mergeDeliveryState,
  normalizeTerminalStatus,
  prWorkIdForTicket,
  pruneFailureInfo,
  shortKeyFromWorkId,
  shortRepo,
  stripKeyPrefix,
} from "./model.js";
import { normalizeLocale } from "./i18n.js";

export const LAUNCH_TOLERANCE_MS = 2 * 60 * 1000;
export const SIDEBAR_NODE_ID = "sidebar";
export const SIDEBAR_MARGIN_NODE_ID = "sheet-left-margin";
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const SIDEBAR_EXPANDED_MIN_PX = 160;
export const SPACES_DEFAULT_LOCALE = "fr";

const ACTIONABLE_CATEGORIES = new Set([
  "decision",
  "human_action",
  "validation",
]);
const OPEN_RUN_STATES = new Set(["active", "launching", "reserved"]);
const BLOCKED_TERMINAL_STATUSES = new Set([
  "blocked",
  "auth",
  "trust",
  "error",
]);
const IDLE_TERMINAL_STATUSES = new Set(["done", "idle"]);
const RESTORABLE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "finished",
  "closed",
  "uncertain",
  "lost",
  "to_resume",
]);

const WORKTREE_CONVENTION_RE =
  /(?:^|\/)(?:\.herdr\/worktrees|worktrees)\/([^/]+)\/([^/]+)(?:\/.*)?$/;
const GITHUB_ISSUE_NUM_RE = /^github:[^/]+\/[^/]+\/issues\/([1-9][0-9]*)$/;
const PULL_NUM_RE =
  /^(?:github|bitbucket):[^/]+\/[^/]+\/(?:pull|pull-requests)\/([1-9][0-9]*)$/;
const HASH_ISSUE_NUM_RE = /^#([1-9][0-9]*)$/;
const LINEAR_WORK_ID_RE = /^linear:([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;
const LINEAR_KEY_RE = /^([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;
const BARE_CLI_RE =
  /^(?:agy|antigravity|codex|claude|claude-code|pi|opencode|aider|zsh|bash|fish|sh|tmux|nvim|vim|hx|ssh|node|bun)$/i;
const CLI_WITH_ARGS_RE =
  /^(?:agy|antigravity|codex|claude|claude-code|pi|opencode|aider|zsh|bash|fish|sh|tmux|nvim|vim|hx|ssh)\s+(?:~|\/|\.{1,2}\/|-[A-Za-z0-9-]|[^\s]+\/[^\s]*)/i;
const PATH_PREFIX_RE = /^(?:~(?:\/|$)|\/|\.{1,2}\/|[A-Za-z]:\\)/;
const USER_HOST_RE = /^[^\s@]+@[^\s@]+/;
const LEADING_DECORATION_RE =
  /^(?:\[\s*[!.]\s*\]\s*|[✋⏳]\uFE0F?\s+|[^\p{L}\p{N}~./\-@#[\]]+\s*)+/u;
const EMOJI_RE =
  /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

function nonEmpty(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizePath(value, homeDir = null) {
  const raw = nonEmpty(value);
  if (!raw) return null;
  let expanded = raw;
  const baseHome = nonEmpty(homeDir)?.replace(/\/+$/, "") ?? null;
  if (baseHome) {
    if (expanded === "~") expanded = baseHome;
    else if (expanded.startsWith("~/")) {
      expanded = `${baseHome}/${expanded.slice(2)}`;
    }
  }
  return expanded.length > 1 ? expanded.replace(/\/+$/, "") : expanded;
}

function pathBasename(value) {
  const normalized = normalizePath(value);
  if (!normalized) return null;
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? nonEmpty(normalized.slice(slash + 1)) : normalized;
}

function parseIsoMs(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function finiteMs(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function machineOfAddress(address) {
  const text = nonEmpty(address);
  if (!text) return null;
  const slash = text.indexOf("/");
  return slash > 0 ? text.slice(0, slash) : null;
}

export function locationKey(machine, cwd) {
  return JSON.stringify([nonEmpty(machine) ?? null, normalizePath(cwd)]);
}

export function placeOfSpace(space, paneList) {
  if (!space) return null;
  const tabs = new Set(
    (Array.isArray(space.tabs) ? space.tabs : [])
      .map((tab) => tab?.id)
      .filter(Boolean),
  );
  if (tabs.size > 0 && Array.isArray(paneList)) {
    for (const pane of paneList) {
      if (pane && tabs.has(pane.tab) && nonEmpty(pane.cwd)) {
        return pane.cwd;
      }
    }
  }
  return nonEmpty(space.folder);
}

export function resolveSpaceLocations(sp, ps, homeDir = null) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of Array.isArray(sp) ? sp : []) {
    if (!s || typeof s.id !== "string") continue;
    for (const tab of Array.isArray(s.tabs) ? s.tabs : []) {
      if (tab?.id) spaceByTab.set(tab.id, s.id);
    }
  }
  for (const pane of Array.isArray(ps) ? ps : []) {
    const id = spaceByTab.get(pane?.tab);
    if (id && nonEmpty(pane?.cwd) && !cwdBySpace.has(id)) {
      cwdBySpace.set(id, pane.cwd);
    }
  }
  const locations = (Array.isArray(sp) ? sp : []).map((s) => {
    const machine = nonEmpty(s?.machine) ?? null;
    const rawCwd = cwdBySpace.get(s?.id) ?? nonEmpty(s?.folder);
    const cwd = normalizePath(rawCwd, homeDir);
    return {
      cwd,
      key: JSON.stringify([machine, cwd]),
      machine,
      rawCwd,
    };
  });
  return { locations, spaceByTab };
}

export function parseWorktreeConventionPath(path) {
  const normalized = normalizePath(path);
  if (!normalized) return null;
  const match = WORKTREE_CONVENTION_RE.exec(normalized);
  if (!match) return null;
  return {
    repoShort: match[1],
    slug: match[2],
  };
}

export function isSidebarMode(modProps) {
  return (
    modProps?.mode === "sidebar" ||
    modProps?.view === "sidebar" ||
    modProps?.mode === "spaces" ||
    modProps?.view === "spaces" ||
    modProps?.part === "spaces"
  );
}

export function resolveSpacesLocale(explicitLocale) {
  const raw = nonEmpty(explicitLocale);
  return raw ? normalizeLocale(raw) : SPACES_DEFAULT_LOCALE;
}

export function findLayoutNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (!Array.isArray(node.children)) return null;
  for (const child of node.children) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return null;
}

export function isExpandedSidebarWidth(width) {
  return (
    typeof width === "number" &&
    Number.isFinite(width) &&
    width >= SIDEBAR_EXPANDED_MIN_PX
  );
}

export function sidebarWidthKey(layoutName) {
  return JSON.stringify(["sidebar.width", layoutName]);
}

export function resolveSidebarRailState(layoutRoot, options = {}) {
  const isPreview = Boolean(options?.isPreview);
  const isOverlay = Boolean(options?.isOverlay);
  const measuredWidth =
    typeof options?.measuredWidth === "number" &&
    Number.isFinite(options.measuredWidth) &&
    options.measuredWidth > 0
      ? options.measuredWidth
      : null;
  const sidebarNode = findLayoutNode(layoutRoot, SIDEBAR_NODE_ID);
  const dockedInSidebar = Boolean(sidebarNode) && !isPreview && !isOverlay;
  const layoutWidth =
    dockedInSidebar &&
    typeof sidebarNode?.size?.px === "number" &&
    Number.isFinite(sidebarNode.size.px)
      ? sidebarNode.size.px
      : null;
  const sidebarWidth = layoutWidth ?? measuredWidth ?? DEFAULT_SIDEBAR_WIDTH;
  const narrow = !isExpandedSidebarWidth(sidebarWidth);
  const canExpand = dockedInSidebar && (narrow || Boolean(sidebarNode?.hidden));
  return {
    canExpand,
    narrow,
    sidebarWidth,
  };
}

export function resolveExpandSidebarCommands(
  layoutRoot,
  readShared = (_key) => undefined,
) {
  const sidebarNode = findLayoutNode(layoutRoot, SIDEBAR_NODE_ID);
  if (!sidebarNode) return [];
  const currentWidth = sidebarNode.size?.px;
  const hidden = Boolean(sidebarNode.hidden);
  if (!hidden && isExpandedSidebarWidth(currentWidth)) return [];
  const layoutName = readShared("layout");
  const clonedFrom = layoutRoot?.cloned_from?.name;
  const candidates = [
    currentWidth,
    readShared(sidebarWidthKey(layoutName)),
    clonedFrom ? readShared(sidebarWidthKey(clonedFrom)) : null,
    readShared("sidebar.width"),
  ];
  const targetWidth =
    candidates.find((candidate) => isExpandedSidebarWidth(candidate)) ??
    DEFAULT_SIDEBAR_WIDTH;
  const resize = {
    args: { id: SIDEBAR_NODE_ID, px: targetWidth },
    command: "layout.resize",
  };
  if (!hidden) return [resize];
  const show = {
    args: { id: SIDEBAR_NODE_ID },
    command: "layout.show",
  };
  if (findLayoutNode(layoutRoot, SIDEBAR_MARGIN_NODE_ID)) {
    return [
      resize,
      show,
      {
        args: { id: SIDEBAR_MARGIN_NODE_ID },
        command: "layout.hide",
      },
    ];
  }
  return [resize, show];
}

export function isCommandLikeTitle(value) {
  const raw = cleanText(value);
  if (!raw) return true;
  const stripped = raw.replace(LEADING_DECORATION_RE, "").trim();
  if (!stripped) return true;
  if (PATH_PREFIX_RE.test(stripped)) return true;
  if (USER_HOST_RE.test(stripped)) return true;
  if (BARE_CLI_RE.test(stripped)) return true;
  if (CLI_WITH_ARGS_RE.test(stripped)) return true;
  return false;
}

export function leadingEmoji(name) {
  if (typeof name !== "string") return null;
  return EMOJI_RE.exec(name)?.[0] ?? null;
}

function formatTitledWork(key, rawTitle) {
  const cleanRaw = cleanText(rawTitle);
  const cleanKey = nonEmpty(key);
  if (!cleanKey) return cleanRaw;
  if (!cleanRaw) return cleanKey;
  const stripped = stripKeyPrefix(cleanRaw, cleanKey);
  if (!stripped || stripped === cleanKey) return cleanKey;
  return `${cleanKey} ${stripped}`;
}

function compareRunsNewestFirst(left, right) {
  const leftUpdated = parseIsoMs(left?.updated_at) ?? -1;
  const rightUpdated = parseIsoMs(right?.updated_at) ?? -1;
  if (leftUpdated !== rightUpdated) return rightUpdated - leftUpdated;
  const leftAttempt =
    typeof left?.attempt === "number" && Number.isFinite(left.attempt)
      ? left.attempt
      : 0;
  const rightAttempt =
    typeof right?.attempt === "number" && Number.isFinite(right.attempt)
      ? right.attempt
      : 0;
  if (leftAttempt !== rightAttempt) return rightAttempt - leftAttempt;
  const leftStarted = parseIsoMs(left?.started_at) ?? -1;
  const rightStarted = parseIsoMs(right?.started_at) ?? -1;
  if (leftStarted !== rightStarted) return rightStarted - leftStarted;
  return String(right?.run_id ?? "").localeCompare(String(left?.run_id ?? ""));
}

function resolvePendingStops(pendingStops, rawRuns) {
  const suppressedFingerprints = new Set();
  const suppressedTerminals = new Set();
  const abandonedRunIds = new Set();
  const restoredRunStates = new Map();

  const findRun = (terminalId, runId) => {
    if (runId) {
      const byId = rawRuns.find((run) => run && run.run_id === runId);
      if (byId) return byId;
    }
    if (!terminalId) return null;
    return rawRuns.find((run) => run && run.terminal_id === terminalId) ?? null;
  };

  for (const entry of Array.isArray(pendingStops) ? pendingStops : []) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.status === "undoing") {
      const stagedRunId =
        nonEmpty(entry.staged?.run_id) ?? nonEmpty(entry.runId);
      const prevState = nonEmpty(entry.staged?.previous_state);
      if (stagedRunId && prevState && RESTORABLE_RUN_STATES.has(prevState)) {
        restoredRunStates.set(stagedRunId, prevState);
      }
      continue;
    }
    if (nonEmpty(entry.fingerprint)) {
      suppressedFingerprints.add(entry.fingerprint);
    }
    if (nonEmpty(entry.terminalId)) {
      suppressedTerminals.add(entry.terminalId);
    }
    const targetRun = findRun(
      nonEmpty(entry.terminalId),
      nonEmpty(entry.staged?.run_id) ?? nonEmpty(entry.runId),
    );
    if (targetRun) {
      if (!(entry.kind === "interrupt" && targetRun.state === "closed")) {
        abandonedRunIds.add(targetRun.run_id);
      }
    }
  }

  const effectiveRuns = rawRuns
    .filter((run) => run && typeof run.run_id === "string")
    .map((run) => {
      if (abandonedRunIds.has(run.run_id)) {
        return { ...run, state: "abandoned" };
      }
      if (run.state === "abandoned" && restoredRunStates.has(run.run_id)) {
        return { ...run, state: restoredRunStates.get(run.run_id) };
      }
      return run;
    });

  return {
    effectiveRuns,
    suppressedFingerprints,
    suppressedTerminals,
  };
}

function workIdBranchPrefixes(workId, key = null) {
  const prefixes = [];
  const w = nonEmpty(workId);
  const k = nonEmpty(key);
  const ghIssue = w ? GITHUB_ISSUE_NUM_RE.exec(w) : null;
  if (ghIssue) prefixes.push(`issue-${ghIssue[1]}`);
  const hashIssue = k ? HASH_ISSUE_NUM_RE.exec(k) : null;
  if (hashIssue && !prefixes.includes(`issue-${hashIssue[1]}`)) {
    prefixes.push(`issue-${hashIssue[1]}`);
  }
  const linearWork = w ? LINEAR_WORK_ID_RE.exec(w) : null;
  if (linearWork) prefixes.push(linearWork[1].toLowerCase());
  const linearKey = k ? LINEAR_KEY_RE.exec(k) : null;
  if (linearKey && !prefixes.includes(linearKey[1].toLowerCase())) {
    prefixes.push(linearKey[1].toLowerCase());
  }
  const prMatch = w ? PULL_NUM_RE.exec(w) : null;
  if (prMatch) {
    prefixes.push(`pr-${prMatch[1]}`);
    prefixes.push(`review-pr-${prMatch[1]}`);
  }
  return prefixes;
}

function branchMatchesPrefix(branch, prefix) {
  if (!branch || !prefix) return false;
  const b = branch.toLowerCase();
  const p = prefix.toLowerCase();
  return b === p || b.startsWith(`${p}-`);
}

function branchMatchesWorkId(branch, workId, key = null) {
  const cleanBranch = nonEmpty(branch);
  if (!cleanBranch || cleanBranch === "main" || cleanBranch === "master") {
    return false;
  }
  return workIdBranchPrefixes(workId, key).some((prefix) =>
    branchMatchesPrefix(cleanBranch, prefix),
  );
}

function pickNewestPullRequest(candidates) {
  if (candidates.length === 0) return null;
  const sorted = [...candidates];
  sorted.sort((left, right) => {
    const diff =
      (parseIsoMs(right.updated_at) ?? -1) -
      (parseIsoMs(left.updated_at) ?? -1);
    return diff !== 0
      ? diff
      : String(left.work_id).localeCompare(String(right.work_id));
  });
  return sorted[0] ?? null;
}

function buildPrRef(ticketPr, myPr, prWorkId) {
  const source = myPr ?? ticketPr;
  if (!source) return null;
  const number = myPr?.number ?? ticketPr?.number;
  if (typeof number !== "number") return null;
  return {
    ci: nonEmpty(myPr?.ci ?? ticketPr?.ci),
    head_ref: nonEmpty(myPr?.head_ref),
    head_sha: nonEmpty(myPr?.head_sha ?? ticketPr?.head_sha),
    mergeable: nonEmpty(myPr?.mergeable ?? ticketPr?.mergeable),
    number,
    review: nonEmpty(myPr?.review ?? ticketPr?.review),
    state: nonEmpty(ticketPr?.state) ?? (myPr ? "open" : null),
    title: nonEmpty(myPr?.title),
    unresolved_threads:
      typeof (myPr?.unresolved_threads ?? ticketPr?.unresolved_threads) ===
      "number"
        ? (myPr?.unresolved_threads ?? ticketPr?.unresolved_threads)
        : null,
    url: nonEmpty(myPr?.url ?? ticketPr?.url),
    work_id: myPr?.work_id ?? prWorkId ?? null,
  };
}

function normalizeGitMap(rawGit, homeDir) {
  const map = new Map();
  if (!rawGit || typeof rawGit !== "object") return map;
  for (const [key, value] of Object.entries(rawGit)) {
    map.set(key, value);
    try {
      const parsed = JSON.parse(key);
      if (Array.isArray(parsed) && parsed.length === 2) {
        const normKey = JSON.stringify([
          nonEmpty(parsed[0]) ?? null,
          normalizePath(parsed[1], homeDir),
        ]);
        if (!map.has(normKey)) map.set(normKey, value);
      }
    } catch {
      continue;
    }
  }
  return map;
}

function isHomeRoot(path, homeDir) {
  const normHome = normalizePath(homeDir);
  return Boolean(normHome && path && path === normHome);
}

function lookupConfiguredRepos(state, homeDir) {
  const byCheckout = new Map();
  const byShortName = new Map();
  const checkoutByRepo = new Map();
  for (const [repo, cap] of Object.entries(state?.capacity?.repos ?? {})) {
    const checkout = normalizePath(cap?.checkout, homeDir);
    if (checkout) {
      byCheckout.set(checkout, repo);
      checkoutByRepo.set(repo, checkout);
    }
    const short = shortRepo(repo);
    if (!byShortName.has(short)) {
      byShortName.set(short, repo);
    }
  }
  return { byCheckout, byShortName, checkoutByRepo };
}

function buildContext(input) {
  const state = input?.state ?? null;
  const locale = resolveSpacesLocale(input?.locale);
  const homeDir = normalizePath(input?.homeDir);
  const generatedMs = parseIsoMs(state?.generated_at);
  const nowMs = finiteMs(input?.nowMs) ?? generatedMs ?? Date.now();
  const stale =
    Boolean(state) &&
    (generatedMs === null || Math.max(0, nowMs - generatedMs) > STALE_MS);
  const hcDown =
    input?.hcAvailable === false ||
    (state !== null && state.sources?.hc?.ok === false);

  const rawSpaces = Array.isArray(input?.spaces) ? input.spaces : [];
  const rawPanes = Array.isArray(input?.panes) ? input.panes : [];
  const rawAgents = Array.isArray(input?.agents) ? input.agents : [];
  const rawTerminals = Array.isArray(input?.terminals) ? input.terminals : [];
  const gitMap = normalizeGitMap(input?.gitByLocation, homeDir);
  const reposIndex = lookupConfiguredRepos(state, homeDir);

  const { locations, spaceByTab } = resolveSpaceLocations(
    rawSpaces,
    rawPanes,
    homeDir,
  );

  const paneByTerminal = new Map();
  for (const pane of rawPanes) {
    if (nonEmpty(pane?.terminal)) {
      paneByTerminal.set(pane.terminal, pane);
    }
  }

  const agentByAddress = new Map();
  for (const raw of rawAgents) {
    const addr = nonEmpty(raw?.address);
    if (!addr || agentByAddress.has(addr)) continue;
    agentByAddress.set(addr, {
      address: addr,
      app: nonEmpty(raw.app),
      focused: Boolean(raw.focused),
      pane: nonEmpty(raw.pane),
      paneName: nonEmpty(raw.pane_name),
      pinned: Boolean(raw.pinned),
      programName: nonEmpty(raw.program?.name),
      since: finiteMs(raw.since),
      space: nonEmpty(raw.space),
      spaceName: nonEmpty(raw.space_name),
      status: normalizeTerminalStatus(raw.status),
      tab: nonEmpty(raw.tab),
      tabName: nonEmpty(raw.tab_name),
      title: nonEmpty(raw.title),
    });
  }

  const terminalByAddress = new Map();
  const terminalAddressesByWorkId = new Map();
  for (const term of rawTerminals) {
    const addr = nonEmpty(term?.address);
    if (!addr) continue;
    terminalByAddress.set(addr, term);
    const labelWorkId = nonEmpty(term.labels?.["work.id"]);
    if (labelWorkId) {
      const list = terminalAddressesByWorkId.get(labelWorkId) ?? [];
      list.push(addr);
      terminalAddressesByWorkId.set(labelWorkId, list);
    }
  }

  const rawRuns = Array.isArray(state?.runs) ? state.runs : [];
  const { effectiveRuns, suppressedFingerprints, suppressedTerminals } =
    resolvePendingStops(input?.pendingStops, rawRuns);

  const runById = new Map();
  const runsByWorkId = new Map();
  for (const run of effectiveRuns) {
    runById.set(run.run_id, run);
    if (nonEmpty(run.work_id)) {
      const list = runsByWorkId.get(run.work_id) ?? [];
      list.push(run);
      runsByWorkId.set(run.work_id, list);
    }
  }

  const localDeliveries = input?.localDeliveries ?? {};
  const openInterventions = [];
  for (const item of Array.isArray(state?.interventions)
    ? state.interventions
    : []) {
    if (!item || typeof item.fingerprint !== "string") continue;
    const delivery = mergeDeliveryState(
      item.delivery,
      localDeliveries[item.fingerprint],
    );
    if (delivery === "applied") continue;
    if (!ACTIONABLE_CATEGORIES.has(item.category)) continue;
    if (suppressedFingerprints.has(item.fingerprint)) continue;
    if (
      item.origin === "agent" &&
      item.terminal_id &&
      suppressedTerminals.has(item.terminal_id)
    ) {
      continue;
    }
    openInterventions.push({
      ...item,
      delivery,
      pruneFailure: pruneFailureInfo(item),
    });
  }

  const myPullRequests = [];
  const myPrByWorkId = new Map();
  for (const pr of Array.isArray(state?.my_pull_requests)
    ? state.my_pull_requests
    : []) {
    if (pr && typeof pr.work_id === "string") {
      myPullRequests.push(pr);
      myPrByWorkId.set(pr.work_id, pr);
    }
  }

  const queueTitleByWorkId = new Map();
  for (const entry of Array.isArray(state?.queue) ? state.queue : []) {
    if (entry && typeof entry.work_id === "string" && nonEmpty(entry.title)) {
      queueTitleByWorkId.set(entry.work_id, entry.title);
    }
  }

  const runTerminalIds = new Set(
    effectiveRuns.map((run) => nonEmpty(run.terminal_id)).filter(Boolean),
  );
  const interventionTerminalIds = new Set(
    openInterventions.map((item) => nonEmpty(item.terminal_id)).filter(Boolean),
  );

  return {
    agentByAddress,
    effectiveRuns,
    focused: input?.focused ?? null,
    gitMap,
    hcDown,
    homeDir,
    interventionTerminalIds,
    locale,
    locations,
    myPrByWorkId,
    myPullRequests,
    nowMs,
    openInterventions,
    paneByTerminal,
    queueTitleByWorkId,
    rawSpaces,
    reposIndex,
    runById,
    runTerminalIds,
    runsByWorkId,
    spaceByTab,
    stale,
    state,
    suppressedTerminals,
    terminalAddressesByWorkId,
    terminalByAddress,
  };
}

function resolveWorktreeMetadata(ctx, machine, cwd, spaceBranch, git) {
  if (git) {
    const repoName = nonEmpty(git.name) ?? pathBasename(cwd);
    const repo =
      machine === null
        ? (ctx.reposIndex.byCheckout.get(cwd) ??
          (repoName
            ? (ctx.reposIndex.byShortName.get(repoName) ?? null)
            : null))
        : null;
    return {
      branch: nonEmpty(git.branch) ?? nonEmpty(spaceBranch),
      git,
      linked: Boolean(git.linked),
      repo,
      repoKey: git.repo,
      repoName,
    };
  }
  const convention = parseWorktreeConventionPath(cwd);
  if (convention) {
    const repo =
      machine === null
        ? (ctx.reposIndex.byShortName.get(convention.repoShort) ?? null)
        : null;
    const mainCheckout = repo ? ctx.reposIndex.checkoutByRepo.get(repo) : null;
    return {
      branch: nonEmpty(spaceBranch) ?? convention.slug,
      git: null,
      linked: true,
      repo,
      repoKey: mainCheckout
        ? JSON.stringify([machine, mainCheckout])
        : JSON.stringify([machine, `repo:${convention.repoShort}`]),
      repoName: convention.repoShort,
    };
  }
  const configuredRepo =
    machine === null && cwd
      ? (ctx.reposIndex.byCheckout.get(cwd) ?? null)
      : null;
  if (configuredRepo) {
    return {
      branch: nonEmpty(spaceBranch),
      git: null,
      linked: false,
      repo: configuredRepo,
      repoKey: JSON.stringify([machine, cwd]),
      repoName: shortRepo(configuredRepo),
    };
  }
  return {
    branch: nonEmpty(spaceBranch),
    git: null,
    linked: false,
    repo: null,
    repoKey: cwd ? JSON.stringify([machine, cwd]) : null,
    repoName: pathBasename(cwd),
  };
}

function createBucket(id, machine, worktree, meta, orderIndex) {
  return {
    agentTerminals: new Map(), // address -> { address, isSubAgent, agent, terminal, pane }
    branch: meta.branch,
    git: meta.git,
    id,
    interventions: [],
    linked: meta.linked,
    machine,
    orderIndex,
    prs: [],
    repo: meta.repo,
    repoKey: meta.repoKey,
    repoName: meta.repoName,
    runs: [],
    space: null,
    spaceIds: [],
    spaces: [],
    tickets: [],
    workIds: new Set(),
    worktree,
  };
}

function isAgentTerminal(ctx, address, term, visited = new Set()) {
  if (!address || visited.has(address)) return false;
  visited.add(address);
  if (ctx.agentByAddress.has(address)) return true;
  if (ctx.runTerminalIds.has(address)) return true;
  if (ctx.interventionTerminalIds.has(address)) return true;
  if (!term) return false;
  if (term.program?.agent === true) return true;
  if (
    nonEmpty(term.labels?.["work.id"]) ||
    nonEmpty(term.labels?.["work.run"])
  ) {
    return true;
  }
  if (normalizeTerminalStatus(term.status) !== null) return true;
  const parent = nonEmpty(term.parent);
  if (parent) {
    return isAgentTerminal(
      ctx,
      parent,
      ctx.terminalByAddress.get(parent) ?? null,
      visited,
    );
  }
  return false;
}

function effectiveTerminalStatus(ctx, address) {
  if (!address || ctx.suppressedTerminals.has(address)) return null;
  const agent = ctx.agentByAddress.get(address);
  if (agent) return agent.status;
  const term = ctx.terminalByAddress.get(address);
  if (term) {
    if (term.state === "finished") return null;
    const status = normalizeTerminalStatus(term.status);
    if (status) return status;
  }
  const pane = ctx.paneByTerminal.get(address);
  return normalizeTerminalStatus(pane?.status);
}

function isTerminalLive(ctx, address) {
  if (!address || ctx.suppressedTerminals.has(address)) return false;
  if (ctx.agentByAddress.has(address)) return true;
  const term = ctx.terminalByAddress.get(address);
  if (term) return term.state !== "finished";
  return ctx.paneByTerminal.has(address);
}

function resolveTerminalDirectBucket(
  ctx,
  address,
  bucketBySpaceId,
  bucketByLocKey,
) {
  const agent = ctx.agentByAddress.get(address) ?? null;
  const term = ctx.terminalByAddress.get(address) ?? null;
  const pane = ctx.paneByTerminal.get(address) ?? null;

  if (agent?.space && bucketBySpaceId.has(agent.space)) {
    return bucketBySpaceId.get(agent.space);
  }
  const labelSpace = nonEmpty(term?.labels?.["herdr.space"]);
  if (labelSpace && bucketBySpaceId.has(labelSpace)) {
    return bucketBySpaceId.get(labelSpace);
  }
  if (pane?.tab) {
    const tabSpaceId = ctx.spaceByTab.get(pane.tab);
    if (tabSpaceId && bucketBySpaceId.has(tabSpaceId)) {
      return bucketBySpaceId.get(tabSpaceId);
    }
  }
  const cwd = normalizePath(term?.cwd ?? term?.where ?? pane?.cwd, ctx.homeDir);
  if (cwd) {
    const machine = machineOfAddress(address);
    const key = JSON.stringify([machine, cwd]);
    if (bucketByLocKey.has(key)) {
      return bucketByLocKey.get(key);
    }
  }
  return null;
}

function resolveTerminalAncestor(ctx, address) {
  let current = address;
  const visited = new Set([address]);
  let hasParent = false;
  for (;;) {
    const term = ctx.terminalByAddress.get(current);
    const parent = nonEmpty(term?.parent);
    if (!parent || visited.has(parent)) break;
    visited.add(parent);
    hasParent = true;
    current = parent;
  }
  return { ancestor: current, isSubAgent: hasParent };
}

function buildBucketsFromSpaces(ctx) {
  const buckets = [];
  const bucketByLocKey = new Map();
  const bucketBySpaceId = new Map();

  for (let i = 0; i < ctx.rawSpaces.length; i += 1) {
    const rawSpace = ctx.rawSpaces[i];
    if (!rawSpace || typeof rawSpace.id !== "string" || !rawSpace.id) continue;
    const loc = ctx.locations[i];
    const machine = loc.machine;
    const cwd = loc.cwd;
    const locKey = cwd ? loc.key : `space:${rawSpace.id}`;
    const git = cwd ? (ctx.gitMap.get(loc.key) ?? null) : null;
    const meta = resolveWorktreeMetadata(
      ctx,
      machine,
      cwd,
      rawSpace.branch,
      git,
    );

    let bucket = bucketByLocKey.get(locKey);
    if (!bucket) {
      bucket = createBucket(rawSpace.id, machine, cwd, meta, i);
      buckets.push(bucket);
      bucketByLocKey.set(locKey, bucket);
    } else {
      if (!bucket.git && meta.git) {
        bucket.git = meta.git;
        bucket.linked = meta.linked;
        bucket.repoKey = meta.repoKey;
        bucket.repoName = meta.repoName ?? bucket.repoName;
      }
      if (!bucket.branch && meta.branch) bucket.branch = meta.branch;
      if (!bucket.repo && meta.repo) bucket.repo = meta.repo;
    }

    bucket.spaces.push(rawSpace);
    bucket.spaceIds.push(rawSpace.id);
    bucketBySpaceId.set(rawSpace.id, bucket);
    if (!bucket.space || (!bucket.space.active && rawSpace.active)) {
      bucket.space = rawSpace;
      bucket.id = rawSpace.id;
    }
  }

  const mainByRepoName = new Map();
  for (const bucket of buckets) {
    if (bucket.linked) continue;
    const names = new Set(
      [
        bucket.repoName,
        bucket.repo ? shortRepo(bucket.repo) : null,
        nonEmpty(bucket.space?.name),
      ].filter(Boolean),
    );
    for (const name of names) {
      const key = JSON.stringify([bucket.machine, name.toLowerCase()]);
      if (!mainByRepoName.has(key)) mainByRepoName.set(key, bucket);
    }
  }
  for (const bucket of buckets) {
    if (!bucket.linked || !bucket.repoName) continue;
    const main = mainByRepoName.get(
      JSON.stringify([bucket.machine, bucket.repoName.toLowerCase()]),
    );
    if (main) {
      if (main.repoKey) bucket.repoKey = main.repoKey;
      if (!bucket.repo && main.repo) bucket.repo = main.repo;
    }
  }

  return { bucketByLocKey, bucketBySpaceId, buckets };
}

function attachTerminalsAndAgents(ctx, stateBuckets) {
  const { bucketByLocKey, bucketBySpaceId, buckets } = stateBuckets;
  const allAddresses = new Set([
    ...ctx.agentByAddress.keys(),
    ...ctx.terminalByAddress.keys(),
  ]);

  const bucketByTerminal = new Map();
  const deferredSubAgents = [];

  for (const addr of allAddresses) {
    const term = ctx.terminalByAddress.get(addr) ?? null;
    if (!isAgentTerminal(ctx, addr, term)) continue;
    const { ancestor, isSubAgent } = resolveTerminalAncestor(ctx, addr);
    if (isSubAgent) {
      deferredSubAgents.push({ address: addr, ancestor });
      continue;
    }
    let bucket = resolveTerminalDirectBucket(
      ctx,
      addr,
      bucketBySpaceId,
      bucketByLocKey,
    );
    if (!bucket) {
      const status = effectiveTerminalStatus(ctx, addr);
      const activeSignal =
        status === "working" ||
        (status !== null && BLOCKED_TERMINAL_STATUSES.has(status)) ||
        ctx.interventionTerminalIds.has(addr);
      const cwd = normalizePath(
        term?.cwd ?? term?.where ?? ctx.paneByTerminal.get(addr)?.cwd,
        ctx.homeDir,
      );
      if (activeSignal && cwd) {
        const machine = machineOfAddress(addr);
        const locKey = JSON.stringify([machine, cwd]);
        const git = ctx.gitMap.get(locKey) ?? null;
        const meta = resolveWorktreeMetadata(ctx, machine, cwd, null, git);
        bucket = createBucket(
          `wt:${machine ?? "local"}:${cwd}`,
          machine,
          cwd,
          meta,
          buckets.length,
        );
        buckets.push(bucket);
        bucketByLocKey.set(locKey, bucket);
      }
    }
    if (!bucket) continue;
    bucketByTerminal.set(addr, bucket);
    bucket.agentTerminals.set(addr, {
      address: addr,
      agent: ctx.agentByAddress.get(addr) ?? null,
      isSubAgent: false,
      pane: ctx.paneByTerminal.get(addr) ?? null,
      terminal: term,
    });
    const labelWorkId = nonEmpty(term?.labels?.["work.id"]);
    if (labelWorkId) bucket.workIds.add(labelWorkId);
    const labelRepo = nonEmpty(term?.labels?.["work.repo"]);
    if (!bucket.repo && labelRepo) bucket.repo = labelRepo;
  }

  for (const { address, ancestor } of deferredSubAgents) {
    const bucket =
      bucketByTerminal.get(ancestor) ??
      resolveTerminalDirectBucket(
        ctx,
        address,
        bucketBySpaceId,
        bucketByLocKey,
      );
    if (!bucket) continue;
    bucketByTerminal.set(address, bucket);
    const term = ctx.terminalByAddress.get(address) ?? null;
    bucket.agentTerminals.set(address, {
      address,
      agent: ctx.agentByAddress.get(address) ?? null,
      isSubAgent: true,
      pane: ctx.paneByTerminal.get(address) ?? null,
      terminal: term,
    });
  }

  return bucketByTerminal;
}

function collectReservedPrWorkIds(ctx, tickets) {
  const reserved = new Set();
  for (const ticket of tickets) {
    if (!ticket || typeof ticket.work_id !== "string") continue;
    const explicitPrWorkId = prWorkIdForTicket(ticket);
    if (explicitPrWorkId) reserved.add(explicitPrWorkId);
    if (ctx.myPrByWorkId.has(ticket.work_id)) {
      reserved.add(ticket.work_id);
    }
  }
  return reserved;
}

function collectObservedBranchesForWork(
  ctx,
  workId,
  explicitRunId,
  bucketByTerminal,
) {
  const branches = new Set();
  const runs = [...(ctx.runsByWorkId.get(workId) ?? [])];
  if (explicitRunId) {
    const explicitRun = ctx.runById.get(explicitRunId);
    if (explicitRun && !runs.some((r) => r.run_id === explicitRun.run_id)) {
      runs.push(explicitRun);
    }
  }
  const terminalIds = new Set(ctx.terminalAddressesByWorkId.get(workId) ?? []);
  for (const run of runs) {
    if (nonEmpty(run.terminal_id)) terminalIds.add(run.terminal_id);
  }
  const addBranch = (value) => {
    const clean = nonEmpty(value);
    if (clean && clean !== "main" && clean !== "master") branches.add(clean);
  };
  for (const addr of terminalIds) {
    const bucket = bucketByTerminal.get(addr);
    if (bucket?.branch) addBranch(bucket.branch);
    const term = ctx.terminalByAddress.get(addr);
    const cwd = normalizePath(term?.cwd ?? term?.where, ctx.homeDir);
    const conv = parseWorktreeConventionPath(cwd);
    if (conv) addBranch(conv.slug);
  }
  return branches;
}

function findLinkedMyPullRequest(
  ctx,
  ticket,
  explicitPrWorkId,
  consumedPrWorkIds,
  reservedPrWorkIds,
  bucketByTerminal,
) {
  if (explicitPrWorkId) {
    const explicit = ctx.myPrByWorkId.get(explicitPrWorkId) ?? null;
    if (explicit && !consumedPrWorkIds.has(explicit.work_id)) return explicit;
    const sameWorkId = ctx.myPrByWorkId.get(ticket.work_id) ?? null;
    if (
      sameWorkId &&
      !consumedPrWorkIds.has(sameWorkId.work_id) &&
      sameWorkId.number === ticket.pr?.number
    ) {
      return sameWorkId;
    }
    return null;
  }
  const sameWorkId = ctx.myPrByWorkId.get(ticket.work_id) ?? null;
  if (sameWorkId && !consumedPrWorkIds.has(sameWorkId.work_id)) {
    return sameWorkId;
  }
  const repo = nonEmpty(ticket.repo);
  if (!repo) return null;
  const eligible = ctx.myPullRequests.filter((pr) => {
    if (
      consumedPrWorkIds.has(pr.work_id) ||
      reservedPrWorkIds.has(pr.work_id)
    ) {
      return false;
    }
    if (nonEmpty(pr.repo) !== repo) return false;
    const headRef = nonEmpty(pr.head_ref);
    return Boolean(headRef && headRef !== "main" && headRef !== "master");
  });
  if (eligible.length === 0) return null;
  const observedBranches = collectObservedBranchesForWork(
    ctx,
    ticket.work_id,
    ticket.run_id,
    bucketByTerminal,
  );
  if (observedBranches.size > 0) {
    const observedMatches = eligible.filter((pr) =>
      observedBranches.has(nonEmpty(pr.head_ref)),
    );
    const picked = pickNewestPullRequest(observedMatches);
    if (picked) return picked;
  }
  const prefixMatches = eligible.filter((pr) =>
    branchMatchesWorkId(pr.head_ref, ticket.work_id, ticket.key),
  );
  return pickNewestPullRequest(prefixMatches);
}

function bucketMatchesRepo(bucket, repo) {
  const cleanRepo = nonEmpty(repo);
  if (!cleanRepo) return true;
  if (bucket.repo) return bucket.repo === cleanRepo;
  const targetShort = shortRepo(cleanRepo).toLowerCase();
  if (bucket.repoName && bucket.repoName.toLowerCase() === targetShort) {
    return true;
  }
  const conv = parseWorktreeConventionPath(bucket.worktree);
  return Boolean(conv && conv.repoShort.toLowerCase() === targetShort);
}

function findBucketForWork(ctx, buckets, bucketByTerminal, spec) {
  const { workIds, runs, repo, headRef, keys } = spec;
  for (const run of runs) {
    const addr = nonEmpty(run?.terminal_id);
    if (addr && bucketByTerminal.has(addr)) {
      return bucketByTerminal.get(addr);
    }
  }
  for (const workId of workIds) {
    for (const addr of ctx.terminalAddressesByWorkId.get(workId) ?? []) {
      if (bucketByTerminal.has(addr)) {
        return bucketByTerminal.get(addr);
      }
    }
  }
  for (const workId of workIds) {
    const byWork = buckets.find((bucket) => bucket.workIds.has(workId));
    if (byWork) return byWork;
  }

  const ordered = [
    ...buckets.filter((bucket) => bucket.linked),
    ...buckets.filter((bucket) => !bucket.linked),
  ];
  const branchRef =
    nonEmpty(headRef) && headRef !== "main" && headRef !== "master"
      ? nonEmpty(headRef)
      : null;
  if (branchRef) {
    const byBranch = ordered.find(
      (bucket) =>
        bucketMatchesRepo(bucket, repo) &&
        bucket.branch &&
        bucket.branch.toLowerCase() === branchRef.toLowerCase(),
    );
    if (byBranch) return byBranch;
  }
  for (const workId of workIds) {
    const byPrefix = ordered.find(
      (bucket) =>
        bucketMatchesRepo(bucket, repo) &&
        branchMatchesWorkId(bucket.branch, workId, keys[0] ?? null),
    );
    if (byPrefix) return byPrefix;
  }
  const keySet = new Set(keys.map((k) => nonEmpty(k)).filter(Boolean));
  if (keySet.size > 0) {
    const byKey = ordered.find(
      (bucket) =>
        bucketMatchesRepo(bucket, repo) &&
        bucket.spaces.some((space) => keySet.has(nonEmpty(space.name))),
    );
    if (byKey) return byKey;
  }
  return null;
}

function attachRunsToBucket(bucket, runs) {
  const existing = new Set(bucket.runs.map((run) => run.run_id));
  for (const run of runs) {
    if (!run || existing.has(run.run_id)) continue;
    existing.add(run.run_id);
    bucket.runs.push(run);
  }
  bucket.runs.sort(compareRunsNewestFirst);
}

function collectLinkedRunsForWork(ctx, workIds, explicitRunIds) {
  const seen = new Set();
  const runs = [];
  const add = (run) => {
    if (!run || seen.has(run.run_id)) return;
    seen.add(run.run_id);
    runs.push(run);
  };
  for (const runId of explicitRunIds) {
    if (runId) add(ctx.runById.get(runId));
  }
  for (const workId of workIds) {
    if (!workId) continue;
    for (const run of ctx.runsByWorkId.get(workId) ?? []) {
      add(run);
    }
  }
  runs.sort(compareRunsNewestFirst);
  return runs;
}

function attachWorkEntities(ctx, buckets, bucketByTerminal) {
  const tickets = Array.isArray(ctx.state?.tickets) ? ctx.state.tickets : [];
  const reservedPrWorkIds = collectReservedPrWorkIds(ctx, tickets);
  const consumedPrWorkIds = new Set();
  const consumedRunIds = new Set();

  for (const ticket of tickets) {
    if (!ticket || typeof ticket.work_id !== "string") continue;
    const explicitPrWorkId = prWorkIdForTicket(ticket);
    const linkedMyPr = findLinkedMyPullRequest(
      ctx,
      ticket,
      explicitPrWorkId,
      consumedPrWorkIds,
      reservedPrWorkIds,
      bucketByTerminal,
    );
    const prWorkId = explicitPrWorkId ?? nonEmpty(linkedMyPr?.work_id) ?? null;
    const prRef = buildPrRef(ticket.pr, linkedMyPr, prWorkId);
    const workIds =
      prWorkId && prWorkId !== ticket.work_id
        ? [ticket.work_id, prWorkId]
        : [ticket.work_id];
    const runs = collectLinkedRunsForWork(ctx, workIds, [
      ticket.run_id,
      linkedMyPr?.run_id,
    ]);
    const bucket = findBucketForWork(ctx, buckets, bucketByTerminal, {
      headRef: prRef?.head_ref ?? null,
      keys: [ticket.key, prRef ? `PR #${prRef.number}` : null],
      repo: ticket.repo,
      runs,
      workIds,
    });
    if (!bucket) continue;
    bucket.tickets.push({
      key: nonEmpty(ticket.key) ?? shortKeyFromWorkId(ticket.work_id),
      priority: nonEmpty(ticket.priority),
      state: ticket.state,
      title: cleanText(ticket.title),
      url: nonEmpty(ticket.url),
      work_id: ticket.work_id,
    });
    if (prRef) {
      bucket.prs.push(prRef);
      consumedPrWorkIds.add(ticket.work_id);
      if (prWorkId) consumedPrWorkIds.add(prWorkId);
      if (linkedMyPr?.work_id) consumedPrWorkIds.add(linkedMyPr.work_id);
    }
    for (const workId of workIds) bucket.workIds.add(workId);
    attachRunsToBucket(bucket, runs);
    for (const run of runs) consumedRunIds.add(run.run_id);
  }

  for (const pr of ctx.myPullRequests) {
    if (consumedPrWorkIds.has(pr.work_id)) continue;
    const key =
      typeof pr.number === "number"
        ? `PR #${pr.number}`
        : shortKeyFromWorkId(pr.work_id);
    const runs = collectLinkedRunsForWork(ctx, [pr.work_id], [pr.run_id]);
    const bucket = findBucketForWork(ctx, buckets, bucketByTerminal, {
      headRef: nonEmpty(pr.head_ref),
      keys: [key],
      repo: pr.repo,
      runs,
      workIds: [pr.work_id],
    });
    if (!bucket) continue;
    const prRef = buildPrRef(null, pr, pr.work_id);
    if (prRef) bucket.prs.push(prRef);
    bucket.workIds.add(pr.work_id);
    consumedPrWorkIds.add(pr.work_id);
    attachRunsToBucket(bucket, runs);
    for (const run of runs) consumedRunIds.add(run.run_id);
  }

  for (const review of Array.isArray(ctx.state?.reviews)
    ? ctx.state.reviews
    : []) {
    if (!review || typeof review.work_id !== "string") continue;
    const key =
      typeof review.number === "number"
        ? `PR #${review.number}`
        : shortKeyFromWorkId(review.work_id);
    const runs = collectLinkedRunsForWork(
      ctx,
      [review.work_id],
      [review.run_id],
    );
    const bucket = findBucketForWork(ctx, buckets, bucketByTerminal, {
      headRef: null,
      keys: [key],
      repo: review.repo,
      runs,
      workIds: [review.work_id],
    });
    if (!bucket) continue;
    bucket.prs.push({
      ci: nonEmpty(review.ci),
      head_ref: null,
      head_sha: nonEmpty(review.head_sha),
      mergeable: nonEmpty(review.mergeable),
      number: review.number,
      review: nonEmpty(review.verdict?.value),
      state: "open",
      title: cleanText(review.title) || null,
      unresolved_threads:
        typeof review.unresolved_threads === "number"
          ? review.unresolved_threads
          : null,
      url: nonEmpty(review.url),
      work_id: review.work_id,
    });
    bucket.workIds.add(review.work_id);
    attachRunsToBucket(bucket, runs);
    for (const run of runs) consumedRunIds.add(run.run_id);
  }

  for (const run of ctx.effectiveRuns) {
    if (consumedRunIds.has(run.run_id)) continue;
    const workId = nonEmpty(run.work_id);
    if (!workId) continue;
    const key = shortKeyFromWorkId(workId);
    const bucket = findBucketForWork(ctx, buckets, bucketByTerminal, {
      headRef: null,
      keys: [key],
      repo: run.repo,
      runs: [run],
      workIds: [workId],
    });
    if (!bucket) continue;
    bucket.workIds.add(workId);
    attachRunsToBucket(bucket, [run]);
    consumedRunIds.add(run.run_id);
  }

  for (const item of ctx.openInterventions) {
    const termId = nonEmpty(item.terminal_id);
    const prunePath = normalizePath(item.pruneFailure?.path, ctx.homeDir);
    let bucket = termId ? (bucketByTerminal.get(termId) ?? null) : null;
    if (!bucket && prunePath) {
      bucket =
        buckets.find(
          (candidate) =>
            candidate.machine === null && candidate.worktree === prunePath,
        ) ?? null;
    }
    if (!bucket && nonEmpty(item.reason?.work_key)) {
      const workKey = nonEmpty(item.reason.work_key);
      bucket =
        buckets.find(
          (candidate) =>
            candidate.machine === null &&
            bucketMatchesRepo(candidate, item.repo) &&
            (candidate.tickets.some((t) => t.key === workKey) ||
              candidate.prs.some((p) => `PR #${p.number}` === workKey) ||
              candidate.runs.some(
                (r) => shortKeyFromWorkId(r.work_id) === workKey,
              ) ||
              branchMatchesWorkId(candidate.branch, null, workKey)),
        ) ?? null;
    }
    if (bucket) {
      bucket.interventions.push(item);
    }
  }
}

function classifyBucketActivity(ctx, bucket) {
  const entries = [...bucket.agentTerminals.values()];
  const liveEntries = entries.filter((entry) =>
    isTerminalLive(ctx, entry.address),
  );
  const statuses = new Map(
    liveEntries.map((entry) => [
      entry.address,
      effectiveTerminalStatus(ctx, entry.address),
    ]),
  );
  const hasSuppressed = entries.some((entry) =>
    ctx.suppressedTerminals.has(entry.address),
  );

  const hasBlockedLive = liveEntries.some((entry) => {
    const status = statuses.get(entry.address);
    return status !== null && BLOCKED_TERMINAL_STATUSES.has(status);
  });

  const hasBlockedSpace =
    !hasSuppressed &&
    liveEntries.length === 0 &&
    bucket.spaces.some((space) => {
      const spaceStatus = normalizeTerminalStatus(space.status);
      if (spaceStatus && BLOCKED_TERMINAL_STATUSES.has(spaceStatus)) {
        return true;
      }
      return (Array.isArray(space.tabs) ? space.tabs : []).some((tab) => {
        const tabStatus = normalizeTerminalStatus(tab?.status);
        return tabStatus && BLOCKED_TERMINAL_STATUSES.has(tabStatus);
      });
    });

  const isWaiting =
    bucket.interventions.length > 0 || hasBlockedLive || hasBlockedSpace;

  const hasWorkingLive = liveEntries.some(
    (entry) => statuses.get(entry.address) === "working",
  );

  const newestOpenRun =
    bucket.runs.find((run) => OPEN_RUN_STATES.has(run.state)) ?? null;
  let withinLaunchTolerance = false;
  if (newestOpenRun && !hasWorkingLive) {
    const runTermId = nonEmpty(newestOpenRun.terminal_id);
    const runSuppressed = Boolean(
      runTermId && ctx.suppressedTerminals.has(runTermId),
    );
    const runTerm = runTermId
      ? (ctx.terminalByAddress.get(runTermId) ?? null)
      : null;
    const runTermFinished = runTerm?.state === "finished";
    const runStatus = runTermId
      ? effectiveTerminalStatus(ctx, runTermId)
      : null;
    const alreadyIdle =
      runTermFinished ||
      (runStatus !== null && IDLE_TERMINAL_STATUSES.has(runStatus));
    if (!runSuppressed && !alreadyIdle) {
      const startedMs =
        parseIsoMs(newestOpenRun.started_at) ??
        parseIsoMs(newestOpenRun.updated_at);
      if (startedMs !== null) {
        const ageMs = ctx.nowMs - startedMs;
        withinLaunchTolerance = ageMs >= 0 && ageMs <= LAUNCH_TOLERANCE_MS;
      }
    }
  }

  const indicator = isWaiting
    ? "waiting"
    : hasWorkingLive || withinLaunchTolerance
      ? "working"
      : "none";

  const interventionTermIds = new Set(
    bucket.interventions
      .map((item) => nonEmpty(item.terminal_id))
      .filter(Boolean),
  );

  const scoreEntry = (entry) => {
    const status = statuses.get(entry.address);
    if (
      (status !== null && BLOCKED_TERMINAL_STATUSES.has(status)) ||
      interventionTermIds.has(entry.address)
    ) {
      return 5;
    }
    if (newestOpenRun?.terminal_id === entry.address) return 4;
    if (status === "working") return 3;
    if (entry.agent) return 2;
    return 1;
  };

  const pickBest = (candidates) => {
    if (candidates.length === 0) return null;
    const sorted = [...candidates];
    sorted.sort((left, right) => {
      const diff = scoreEntry(right) - scoreEntry(left);
      if (diff !== 0) return diff;
      return left.address.localeCompare(right.address);
    });
    return sorted[0] ?? null;
  };

  const mainLive = liveEntries.filter((entry) => !entry.isSubAgent);
  const subLive = liveEntries.filter((entry) => entry.isSubAgent);
  const primaryEntry = pickBest(mainLive) ?? pickBest(subLive) ?? null;

  let clickAction = null;
  if (primaryEntry && !ctx.hcDown) {
    const hasPane = Boolean(primaryEntry.agent?.pane || primaryEntry.pane);
    const command =
      primaryEntry.isSubAgent && !hasPane ? "agent.focus" : "pane.focus";
    clickAction = {
      args: { terminal: primaryEntry.address },
      command,
    };
  } else if (bucket.space?.id) {
    clickAction = {
      args: { id: bucket.space.id },
      command: "space.select",
    };
  }

  return {
    clickAction,
    indicator,
    primaryTerminalId: primaryEntry?.address ?? null,
    terminalIds: entries.map((entry) => entry.address),
  };
}

function resolveBucketTitle(ctx, bucket) {
  const primaryTicket = bucket.tickets[0] ?? null;
  const primaryPr = bucket.prs[0] ?? null;
  const titledRun =
    bucket.runs.find((run) => nonEmpty(run.title)) ?? bucket.runs[0] ?? null;

  if (primaryTicket && nonEmpty(primaryTicket.title)) {
    return formatTitledWork(primaryTicket.key, primaryTicket.title);
  }
  if (primaryPr && nonEmpty(primaryPr.title)) {
    const prKey = `PR #${primaryPr.number}`;
    return formatTitledWork(prKey, primaryPr.title);
  }
  if (titledRun && nonEmpty(titledRun.title)) {
    const runKey = shortKeyFromWorkId(titledRun.work_id);
    return formatTitledWork(runKey, titledRun.title);
  }
  if (titledRun) {
    const queueTitle = ctx.queueTitleByWorkId.get(titledRun.work_id);
    if (nonEmpty(queueTitle)) {
      const runKey = shortKeyFromWorkId(titledRun.work_id);
      return formatTitledWork(runKey, queueTitle);
    }
  }
  const intervention = bucket.interventions[0] ?? null;
  if (intervention) {
    const formatted = cleanText(formatInterventionTitle(intervention, null));
    if (formatted && !isCommandLikeTitle(formatted)) return formatted;
  }

  const rawSpaceName = nonEmpty(bucket.space?.name);
  if (rawSpaceName && !isCommandLikeTitle(rawSpaceName)) {
    return rawSpaceName;
  }
  if (bucket.linked) {
    if (nonEmpty(bucket.branch)) return bucket.branch;
    const conv = parseWorktreeConventionPath(bucket.worktree);
    if (conv) return conv.slug;
  }
  if (nonEmpty(bucket.repoName)) return bucket.repoName;
  const base = pathBasename(bucket.worktree);
  if (base) return base;
  return bucket.space?.id ?? bucket.id;
}

function isBucketFocused(ctx, bucket, primaryTerminalId) {
  if (bucket.spaces.some((space) => Boolean(space.active))) return true;
  const focused = ctx.focused;
  if (!focused || typeof focused !== "object") return false;
  if (nonEmpty(focused.space) && bucket.spaceIds.includes(focused.space)) {
    return true;
  }
  const focusedTerminal =
    nonEmpty(focused.terminal) ??
    nonEmpty(focused.shown) ??
    nonEmpty(focused.agent);
  if (
    focusedTerminal &&
    (focusedTerminal === primaryTerminalId ||
      bucket.agentTerminals.has(focusedTerminal))
  ) {
    return true;
  }
  return false;
}

function buildRowFromBucket(ctx, bucket, tree) {
  const activity = classifyBucketActivity(ctx, bucket);
  const title = resolveBucketTitle(ctx, bucket);
  const rawName = nonEmpty(bucket.space?.name) ?? title;
  const emoji = !tree ? leadingEmoji(rawName) : null;
  const displayTitle =
    emoji && title === rawName
      ? rawName.slice(emoji.length).trimStart()
      : title;
  const homeSpace = rawName === "~" || isHomeRoot(bucket.worktree, ctx.homeDir);
  const canQuickLaunch =
    !tree &&
    bucket.machine === null &&
    !homeSpace &&
    Boolean(bucket.repo || bucket.worktree);

  return {
    active: isBucketFocused(ctx, bucket, activity.primaryTerminalId),
    branch: bucket.branch,
    canQuickLaunch,
    clickAction: activity.clickAction,
    emoji,
    git: bucket.git,
    id: bucket.id,
    indicator: activity.indicator,
    interventions: bucket.interventions,
    machine: bucket.machine,
    orderIndex: bucket.orderIndex,
    pr: bucket.prs[0] ?? null,
    primaryTerminalId: activity.primaryTerminalId,
    projectName: bucket.repoName ?? displayTitle,
    repo: bucket.repo,
    repoKey: bucket.repoKey,
    runs: bucket.runs,
    space: bucket.space,
    spaceId: bucket.space?.id ?? null,
    spaceIds: bucket.spaceIds,
    synthetic: false,
    terminalIds: activity.terminalIds,
    ticket: bucket.tickets[0] ?? null,
    title: displayTitle,
    tree,
    worktree: bucket.worktree,
  };
}

function buildSyntheticProjectRow(ctx, worktreeBucket) {
  const projectName =
    worktreeBucket.repoName ??
    (worktreeBucket.repo ? shortRepo(worktreeBucket.repo) : null) ??
    "Projet";
  const checkout =
    worktreeBucket.machine === null && worktreeBucket.repo
      ? (ctx.reposIndex.checkoutByRepo.get(worktreeBucket.repo) ?? null)
      : null;
  const canQuickLaunch =
    worktreeBucket.machine === null && Boolean(worktreeBucket.repo || checkout);
  const id = `project:${worktreeBucket.machine ?? "local"}:${worktreeBucket.repo ?? projectName}`;

  return {
    active: false,
    branch: null,
    canQuickLaunch,
    clickAction: null,
    emoji: null,
    git: null,
    id,
    indicator: "none",
    interventions: [],
    machine: worktreeBucket.machine,
    orderIndex: worktreeBucket.orderIndex,
    pr: null,
    primaryTerminalId: null,
    projectName,
    repo: worktreeBucket.repo,
    repoKey: worktreeBucket.repoKey,
    runs: [],
    space: null,
    spaceId: null,
    spaceIds: [],
    synthetic: true,
    terminalIds: [],
    ticket: null,
    title: projectName,
    tree: false,
    worktree: checkout,
  };
}

function buildTreeRows(ctx, buckets) {
  const mainsByRepoKey = new Map();
  for (const bucket of buckets) {
    if (
      !bucket.linked &&
      bucket.repoKey &&
      !mainsByRepoKey.has(bucket.repoKey)
    ) {
      mainsByRepoKey.set(bucket.repoKey, bucket);
    }
  }

  const childrenByParentKey = new Map();
  const orphanWorktreeGroups = new Map();
  for (const bucket of buckets) {
    if (!bucket.linked) continue;
    if (bucket.repoKey && mainsByRepoKey.has(bucket.repoKey)) {
      const list = childrenByParentKey.get(bucket.repoKey) ?? [];
      list.push(bucket);
      childrenByParentKey.set(bucket.repoKey, list);
    } else {
      const groupKey =
        bucket.repoKey ??
        JSON.stringify([bucket.machine, bucket.repoName ?? bucket.id]);
      const list = orphanWorktreeGroups.get(groupKey) ?? [];
      list.push(bucket);
      orphanWorktreeGroups.set(groupKey, list);
    }
  }

  const rows = [];
  const placedRepos = new Set();
  const placedOrphanGroups = new Set();

  for (const bucket of buckets) {
    if (bucket.linked) {
      if (bucket.repoKey && mainsByRepoKey.has(bucket.repoKey)) continue;
      const groupKey =
        bucket.repoKey ??
        JSON.stringify([bucket.machine, bucket.repoName ?? bucket.id]);
      if (placedOrphanGroups.has(groupKey)) continue;
      placedOrphanGroups.add(groupKey);
      const groupBuckets = orphanWorktreeGroups.get(groupKey) ?? [bucket];
      rows.push(buildSyntheticProjectRow(ctx, groupBuckets[0]));
      for (const child of groupBuckets) {
        rows.push(buildRowFromBucket(ctx, child, true));
      }
      continue;
    }

    rows.push(buildRowFromBucket(ctx, bucket, false));
    if (bucket.repoKey && !placedRepos.has(bucket.repoKey)) {
      placedRepos.add(bucket.repoKey);
      for (const child of childrenByParentKey.get(bucket.repoKey) ?? []) {
        rows.push(buildRowFromBucket(ctx, child, true));
      }
    }
  }

  return rows;
}

export function buildSpacesModel(input = {}) {
  const ctx = buildContext(input);
  const stateBuckets = buildBucketsFromSpaces(ctx);
  const bucketByTerminal = attachTerminalsAndAgents(ctx, stateBuckets);
  attachWorkEntities(ctx, stateBuckets.buckets, bucketByTerminal);
  const rows = buildTreeRows(ctx, stateBuckets.buckets);

  return {
    hcDown: ctx.hcDown,
    locale: ctx.locale,
    nowMs: ctx.nowMs,
    rows,
    stale: ctx.stale,
  };
}

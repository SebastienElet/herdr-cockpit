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

export const UNIFIED_GROUP_ORDER = ["waiting", "running", "done"];

const ACTIONABLE_CATEGORIES = new Set([
  "decision",
  "human_action",
  "validation",
]);
const ACTIVE_RUN_STATES = new Set(["active", "launching", "reserved"]);
const STOPPED_RUN_STATES = new Set(["abandoned", "to_resume"]);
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

const COPY = {
  en: {
    groups: {
      waiting: "Waiting for you",
      running: "In progress",
      done: "Done",
    },
    otherSpaces: "Other spaces",
    status: {
      waiting: "Waiting for you",
      waiting_decision: "Decision needed",
      waiting_validation: "Validation needed",
      waiting_lost: "Terminal lost",
      fixing: "Fixing",
      running: "In progress",
      stopped: "Stopped",
      done: "Done",
    },
  },
  fr: {
    groups: {
      waiting: "T'attend",
      running: "En cours",
      done: "Terminé",
    },
    otherSpaces: "Autres espaces",
    status: {
      waiting: "T'attend",
      waiting_decision: "Décision attendue",
      waiting_validation: "Validation attendue",
      waiting_lost: "Terminal introuvable",
      fixing: "Correction en cours",
      running: "En cours",
      stopped: "Arrêté",
      done: "Terminé",
    },
  },
};

export function resolveUnifiedLocale(locale) {
  const normalized = String(locale ?? "")
    .trim()
    .toLowerCase();
  return normalized === "fr" ||
    normalized.startsWith("fr-") ||
    normalized.startsWith("fr_")
    ? "fr"
    : "en";
}

export function formatUnifiedAge(ageMs, locale = "en") {
  if (typeof ageMs !== "number" || !Number.isFinite(ageMs)) return "—";
  const lang = resolveUnifiedLocale(locale);
  const diffSec = Math.max(0, Math.floor(ageMs / 1000));
  if (diffSec < 60) {
    return lang === "fr" ? `${diffSec} s` : `${diffSec}s`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return lang === "fr" ? `${diffMin} min` : `${diffMin}m`;
  }
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) {
    return lang === "fr" ? `${diffH} h` : `${diffH}h`;
  }
  const diffD = Math.floor(diffH / 24);
  return lang === "fr" ? `${diffD} j` : `${diffD}d`;
}

export function formatOtherSpacesSummary(spaces, maxVisible = 4) {
  const names = (Array.isArray(spaces) ? spaces : [])
    .map((space) => cleanText(space?.name))
    .filter(Boolean);
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  const limit = Math.max(1, Math.floor(maxVisible));
  const visible = names.slice(0, limit);
  const tail =
    visible.length > 1
      ? `${visible[0]} · ${visible.slice(1).join(", ")}`
      : visible[0];
  return names.length > limit ? `${tail}…` : tail;
}

function nonEmpty(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePath(value) {
  const text = nonEmpty(value);
  if (!text) return null;
  return text.length > 1 ? text.replace(/\/+$/, "") : text;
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

function formatTitledWork(key, rawTitle) {
  const cleanRaw = cleanText(rawTitle);
  const cleanKey = nonEmpty(key);
  if (!cleanKey) return cleanRaw;
  if (!cleanRaw) return cleanKey;
  const stripped = stripKeyPrefix(cleanRaw, cleanKey);
  if (!stripped || stripped === cleanKey) return cleanKey;
  return `${cleanKey} ${stripped}`;
}

function normalizeSpace(space) {
  if (!space || typeof space.id !== "string" || space.id.length === 0) {
    return null;
  }
  return {
    id: space.id,
    index:
      typeof space.index === "number" && Number.isFinite(space.index)
        ? space.index
        : null,
    name: nonEmpty(space.name) ?? pathBasename(space.folder) ?? space.id,
    folder: normalizePath(space.folder),
    branch: nonEmpty(space.branch),
    active: Boolean(space.active),
    machine: nonEmpty(space.machine),
    status: nonEmpty(space.status),
  };
}

function normalizeAgent(agent) {
  if (
    !agent ||
    typeof agent.address !== "string" ||
    agent.address.length === 0
  ) {
    return null;
  }
  return {
    address: agent.address,
    status: normalizeTerminalStatus(agent.status),
    since: finiteMs(agent.since),
    app: nonEmpty(agent.app),
    programName: nonEmpty(agent.program?.name),
    title: nonEmpty(agent.title),
    paneName: nonEmpty(agent.pane_name),
    space: nonEmpty(agent.space),
    tab: nonEmpty(agent.tab),
    pane: nonEmpty(agent.pane),
    focused: Boolean(agent.focused),
    pinned: Boolean(agent.pinned),
    spaceName: nonEmpty(agent.space_name),
    tabName: nonEmpty(agent.tab_name),
  };
}

function toPublicAgent(agent) {
  if (!agent) return null;
  return {
    address: agent.address,
    status: agent.status,
    since: agent.since,
    app: agent.app,
    programName: agent.programName,
    title: agent.title,
    paneName: agent.paneName,
    space: agent.space,
    tab: agent.tab,
    pane: agent.pane,
    focused: agent.focused,
    pinned: agent.pinned,
  };
}

function toPublicIntervention(item) {
  return {
    fingerprint: item.fingerprint,
    category: item.category,
    origin: item.origin,
    delivery: item.delivery,
    title: item.title,
    terminal_id: item.terminal_id ?? null,
    observed_at: item.observed_at ?? null,
  };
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

function buildInputContext(input) {
  const state = input?.state ?? null;
  const locale = resolveUnifiedLocale(input?.locale);
  const copy = COPY[locale];
  const generatedMs = parseIsoMs(state?.generated_at);
  const nowMs = finiteMs(input?.nowMs) ?? generatedMs ?? Date.now();
  const stale =
    !state ||
    generatedMs === null ||
    Math.max(0, nowMs - generatedMs) > STALE_MS;
  const hcDown =
    input?.hcAvailable === false ||
    (state !== null && state.sources?.hc?.ok === false);

  const rawSpaces = Array.isArray(input?.spaces) ? input.spaces : [];
  const spaceList = [];
  const spaceById = new Map();
  const spaceByFolder = new Map();
  const rawSpaceById = new Map();
  for (const raw of rawSpaces) {
    const space = normalizeSpace(raw);
    if (!space || spaceById.has(space.id)) continue;
    spaceList.push(space);
    spaceById.set(space.id, space);
    rawSpaceById.set(space.id, raw);
    if (space.folder && !spaceByFolder.has(space.folder)) {
      spaceByFolder.set(space.folder, space);
    }
  }

  const rawAgents = Array.isArray(input?.agents) ? input.agents : [];
  const agentList = [];
  const agentByAddress = new Map();
  const spaceIdsWithAgents = new Set();
  for (const raw of rawAgents) {
    const agent = normalizeAgent(raw);
    if (!agent || agentByAddress.has(agent.address)) continue;
    agentList.push(agent);
    agentByAddress.set(agent.address, agent);
    if (agent.space) spaceIdsWithAgents.add(agent.space);
  }

  const rawTerminals = Array.isArray(input?.terminals) ? input.terminals : [];
  const terminalByAddress = new Map();
  const terminalAddressesByWorkId = new Map();
  const liveIds = new Set(agentByAddress.keys());
  for (const term of rawTerminals) {
    if (
      !term ||
      typeof term.address !== "string" ||
      term.address.length === 0
    ) {
      continue;
    }
    terminalByAddress.set(term.address, term);
    if (term.state !== "finished") {
      liveIds.add(term.address);
    }
    const labelWorkId = nonEmpty(term.labels?.["work.id"]);
    if (labelWorkId) {
      const list = terminalAddressesByWorkId.get(labelWorkId) ?? [];
      list.push(term.address);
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
    if (typeof run.work_id === "string" && run.work_id.length > 0) {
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

  return {
    state,
    locale,
    copy,
    nowMs,
    stale,
    hcDown,
    spaceList,
    spaceById,
    spaceByFolder,
    rawSpaceById,
    spaceIdsWithAgents,
    agentList,
    agentByAddress,
    terminalByAddress,
    terminalAddressesByWorkId,
    liveIds,
    effectiveRuns,
    runById,
    runsByWorkId,
    suppressedTerminals,
    openInterventions,
    myPullRequests,
    myPrByWorkId,
    queueTitleByWorkId,
  };
}

function collectLinkedRuns(ctx, workIds, explicitRunIds) {
  const seen = new Set();
  const runs = [];
  const push = (run) => {
    if (!run || seen.has(run.run_id)) return;
    seen.add(run.run_id);
    runs.push(run);
  };
  for (const runId of explicitRunIds) {
    if (runId) push(ctx.runById.get(runId));
  }
  for (const workId of workIds) {
    if (!workId) continue;
    for (const run of ctx.runsByWorkId.get(workId) ?? []) {
      push(run);
    }
  }
  runs.sort(compareRunsNewestFirst);
  return runs;
}

function collectLinkedTerminalIds(ctx, workIds, runs) {
  const ids = new Set();
  for (const run of runs) {
    if (nonEmpty(run.terminal_id)) ids.add(run.terminal_id);
  }
  for (const workId of workIds) {
    for (const addr of ctx.terminalAddressesByWorkId.get(workId) ?? []) {
      ids.add(addr);
    }
  }
  return ids;
}

function collectLinkedAgents(ctx, terminalIds) {
  const agents = [];
  for (const addr of terminalIds) {
    const agent = ctx.agentByAddress.get(addr);
    if (agent) agents.push(agent);
  }
  return agents;
}

function collectLinkedInterventions(
  ctx,
  terminalIds,
  folderPaths,
  consumedInterventionFps,
) {
  const linked = [];
  for (const item of ctx.openInterventions) {
    if (consumedInterventionFps.has(item.fingerprint)) continue;
    const matchesTerminal = Boolean(
      item.terminal_id && terminalIds.has(item.terminal_id),
    );
    const prunePath = normalizePath(item.pruneFailure?.path);
    const matchesFolder = Boolean(prunePath && folderPaths.has(prunePath));
    if (matchesTerminal || matchesFolder) {
      linked.push(item);
    }
  }
  return linked;
}

function findMatchingSpace(ctx, spec, claimedSpaceIds) {
  const {
    primaryAgent,
    linkedAgents,
    terminalIds,
    interventions,
    repo,
    keys,
    headRef,
  } = spec;
  const candidates = [];
  if (primaryAgent?.space) candidates.push(primaryAgent.space);
  for (const agent of linkedAgents) {
    if (agent.space) candidates.push(agent.space);
  }
  for (const addr of terminalIds) {
    const term = ctx.terminalByAddress.get(addr);
    const spaceLabel = nonEmpty(term?.labels?.["herdr.space"]);
    if (spaceLabel) candidates.push(spaceLabel);
  }
  for (const spaceId of candidates) {
    const found = ctx.spaceById.get(spaceId);
    if (found) return found;
  }

  for (const addr of terminalIds) {
    const term = ctx.terminalByAddress.get(addr);
    const folder = normalizePath(term?.cwd ?? term?.where);
    if (folder && ctx.spaceByFolder.has(folder)) {
      return ctx.spaceByFolder.get(folder);
    }
  }
  for (const item of interventions) {
    const prunePath = normalizePath(item.pruneFailure?.path);
    if (prunePath && ctx.spaceByFolder.has(prunePath)) {
      return ctx.spaceByFolder.get(prunePath);
    }
  }

  const repoShort = repo ? shortRepo(repo) : null;
  const keySet = new Set(keys.filter(Boolean));
  const branchRef =
    headRef && headRef !== "main" && headRef !== "master" ? headRef : null;
  for (const space of ctx.spaceList) {
    if (ctx.spaceIdsWithAgents.has(space.id) || claimedSpaceIds.has(space.id)) {
      continue;
    }
    const raw = ctx.rawSpaceById.get(space.id);
    if (
      branchRef &&
      space.branch === branchRef &&
      (!repoShort || (space.folder ?? "").includes(repoShort))
    ) {
      return space;
    }
    if (
      raw?.named &&
      keySet.has(space.name) &&
      (!repoShort || (space.folder ?? "").includes(repoShort))
    ) {
      return space;
    }
  }
  return null;
}

function resolveWorktree(
  ctx,
  space,
  primaryTerminalId,
  terminalIds,
  interventions,
) {
  if (space?.folder) return space.folder;
  if (primaryTerminalId) {
    const primaryTerm = ctx.terminalByAddress.get(primaryTerminalId);
    const primaryPath = normalizePath(primaryTerm?.cwd ?? primaryTerm?.where);
    if (primaryPath) return primaryPath;
  }
  for (const addr of terminalIds) {
    const term = ctx.terminalByAddress.get(addr);
    const folder = normalizePath(term?.cwd ?? term?.where);
    if (folder) return folder;
  }
  for (const item of interventions) {
    const prunePath = normalizePath(item.pruneFailure?.path);
    if (prunePath) return prunePath;
  }
  return null;
}

function earliestIsoMs(items, field) {
  let earliest = null;
  for (const item of items) {
    const ms = parseIsoMs(item?.[field]);
    if (ms !== null && (earliest === null || ms < earliest)) {
      earliest = ms;
    }
  }
  return earliest;
}

function classifyTrackedWork(ctx, spec) {
  const { runs, linkedAgents, terminalIds, interventions, fallbackUpdatedAt } =
    spec;
  const activeFixRun =
    runs.find(
      (run) => run.kind === "fix" && ACTIVE_RUN_STATES.has(run.state),
    ) ?? null;
  const activeRun =
    activeFixRun ??
    runs.find((run) => ACTIVE_RUN_STATES.has(run.state)) ??
    null;
  const latestRun = runs[0] ?? null;

  const activeLiveAgents = linkedAgents.filter(
    (agent) => !ctx.suppressedTerminals.has(agent.address),
  );
  const blockedAgent =
    activeLiveAgents.find(
      (agent) => agent.status && BLOCKED_TERMINAL_STATUSES.has(agent.status),
    ) ?? null;
  const workingAgent =
    activeLiveAgents.find((agent) => agent.status === "working") ?? null;

  let blockedTerminalId = blockedAgent?.address ?? null;
  let workingTerminalId = workingAgent?.address ?? null;
  if (!blockedTerminalId || !workingTerminalId) {
    for (const addr of terminalIds) {
      if (ctx.suppressedTerminals.has(addr)) continue;
      const term = ctx.terminalByAddress.get(addr);
      if (!term || term.state === "finished") continue;
      const status = normalizeTerminalStatus(term.status);
      if (
        !blockedTerminalId &&
        status &&
        BLOCKED_TERMINAL_STATUSES.has(status)
      ) {
        blockedTerminalId = addr;
      }
      if (!workingTerminalId && status === "working") {
        workingTerminalId = addr;
      }
    }
  }

  const isActiveRunLost = Boolean(
    !ctx.hcDown &&
    activeRun &&
    (activeRun.state === "active" || activeRun.state === "launching") &&
    activeRun.terminal_id &&
    !ctx.liveIds.has(activeRun.terminal_id) &&
    !ctx.suppressedTerminals.has(activeRun.terminal_id),
  );
  const isLatestRunLostOrUncertain = Boolean(
    !activeRun &&
    latestRun &&
    (latestRun.state === "lost" || latestRun.state === "uncertain"),
  );

  const activeRunAgent =
    activeRun?.terminal_id &&
    !ctx.suppressedTerminals.has(activeRun.terminal_id)
      ? (ctx.agentByAddress.get(activeRun.terminal_id) ?? null)
      : null;
  const activeRunTerm =
    activeRun?.terminal_id &&
    !ctx.suppressedTerminals.has(activeRun.terminal_id)
      ? (ctx.terminalByAddress.get(activeRun.terminal_id) ?? null)
      : null;
  const activeRunTermStatus =
    activeRunAgent?.status ?? normalizeTerminalStatus(activeRunTerm?.status);

  const isTerminalReachable = (addr) =>
    Boolean(
      addr &&
      !ctx.suppressedTerminals.has(addr) &&
      (ctx.hcDown || ctx.liveIds.has(addr)),
    );

  const hasWaiting =
    interventions.length > 0 ||
    Boolean(blockedTerminalId) ||
    isActiveRunLost ||
    isLatestRunLostOrUncertain;

  if (hasWaiting) {
    const hasDecision = interventions.some(
      (item) => item.category === "decision",
    );
    const hasValidation = interventions.some(
      (item) => item.category === "validation",
    );
    const statusCode = hasDecision
      ? "waiting_decision"
      : hasValidation
        ? "waiting_validation"
        : interventions.length > 0 || blockedTerminalId
          ? "waiting"
          : "waiting_lost";

    const interventionTerminal =
      interventions.find((item) => isTerminalReachable(item.terminal_id))
        ?.terminal_id ??
      interventions.find((item) => nonEmpty(item.terminal_id))?.terminal_id ??
      null;
    const terminalId =
      interventionTerminal ??
      blockedTerminalId ??
      (isTerminalReachable(activeRun?.terminal_id)
        ? activeRun.terminal_id
        : null);
    const primaryAgent =
      (terminalId ? ctx.agentByAddress.get(terminalId) : null) ??
      blockedAgent ??
      activeRunAgent ??
      activeLiveAgents[0] ??
      null;
    const sinceMs =
      earliestIsoMs(interventions, "observed_at") ??
      blockedAgent?.since ??
      parseIsoMs(activeRun?.updated_at ?? latestRun?.updated_at) ??
      parseIsoMs(fallbackUpdatedAt);

    return {
      group: "waiting",
      statusCode,
      isFixing: Boolean(activeFixRun && !isActiveRunLost),
      terminalId,
      primaryAgent,
      activeRun,
      sinceMs,
    };
  }

  const activeRunIsRunning = Boolean(
    activeRun &&
    (ctx.hcDown ||
      !activeRunTermStatus ||
      !IDLE_TERMINAL_STATUSES.has(activeRunTermStatus)),
  );
  if (workingTerminalId || activeRunIsRunning) {
    const isFixing = Boolean(activeFixRun && activeRunIsRunning);
    const terminalId = isFixing
      ? (activeFixRun.terminal_id ?? workingTerminalId ?? null)
      : (activeRun?.terminal_id ?? workingTerminalId ?? null);
    const primaryAgent =
      (terminalId ? ctx.agentByAddress.get(terminalId) : null) ??
      workingAgent ??
      activeRunAgent ??
      activeLiveAgents[0] ??
      null;
    const sinceMs =
      parseIsoMs((isFixing ? activeFixRun : activeRun)?.started_at) ??
      primaryAgent?.since ??
      parseIsoMs((isFixing ? activeFixRun : activeRun)?.updated_at) ??
      parseIsoMs(fallbackUpdatedAt);

    return {
      group: "running",
      statusCode: isFixing ? "fixing" : "running",
      isFixing,
      terminalId,
      primaryAgent,
      activeRun: isFixing ? activeFixRun : activeRun,
      sinceMs,
    };
  }

  const hasSuppressedLinkedTerminal = [...terminalIds].some((addr) =>
    ctx.suppressedTerminals.has(addr),
  );
  const isStopped = Boolean(
    hasSuppressedLinkedTerminal ||
    (latestRun && STOPPED_RUN_STATES.has(latestRun.state)),
  );
  const primaryAgent =
    activeLiveAgents[0] ??
    (latestRun?.terminal_id &&
    !ctx.suppressedTerminals.has(latestRun.terminal_id)
      ? (ctx.agentByAddress.get(latestRun.terminal_id) ?? null)
      : null);
  const terminalId =
    primaryAgent?.address ??
    (isTerminalReachable(latestRun?.terminal_id)
      ? latestRun.terminal_id
      : null);
  const sinceMs =
    primaryAgent?.since ??
    parseIsoMs(latestRun?.updated_at) ??
    parseIsoMs(fallbackUpdatedAt);

  return {
    group: "done",
    statusCode: isStopped ? "stopped" : "done",
    isFixing: false,
    terminalId,
    primaryAgent,
    activeRun: null,
    sinceMs,
  };
}

function finalizeItem(ctx, raw) {
  const ageMs =
    raw.sinceMs !== null && Number.isFinite(ctx.nowMs)
      ? Math.max(0, ctx.nowMs - raw.sinceMs)
      : null;
  return {
    id: raw.id,
    workIds: raw.workIds,
    kind: raw.kind,
    tracked: raw.tracked,
    key: raw.key,
    title: raw.title,
    rawTitle: raw.rawTitle,
    project: raw.project,
    repo: raw.repo,
    worktree: raw.worktree,
    spaceId: raw.space?.id ?? raw.spaceId ?? null,
    space: raw.space,
    agent: toPublicAgent(raw.agent),
    terminalId: raw.terminalId,
    sinceMs: raw.sinceMs,
    ageMs,
    ageLabel: formatUnifiedAge(ageMs, ctx.locale),
    group: raw.group,
    groupLabel: ctx.copy.groups[raw.group],
    statusCode: raw.statusCode,
    status: ctx.copy.status[raw.statusCode],
    isFixing: raw.isFixing,
    liveStatusAvailable: !ctx.hcDown,
    ticket: raw.ticket,
    pr: raw.pr,
    runs: raw.runs,
    activeRun: raw.activeRun,
    interventions: raw.interventions.map(toPublicIntervention),
  };
}

function buildPrRef(ticketPr, myPr, prWorkId) {
  const source = myPr ?? ticketPr;
  if (!source) return null;
  const number = myPr?.number ?? ticketPr?.number;
  if (typeof number !== "number") return null;
  return {
    work_id: myPr?.work_id ?? prWorkId ?? null,
    number,
    title: nonEmpty(myPr?.title),
    url: nonEmpty(myPr?.url ?? ticketPr?.url),
    ci: nonEmpty(myPr?.ci ?? ticketPr?.ci),
    review: nonEmpty(myPr?.review ?? ticketPr?.review),
    mergeable: nonEmpty(myPr?.mergeable ?? ticketPr?.mergeable),
    unresolved_threads:
      typeof (myPr?.unresolved_threads ?? ticketPr?.unresolved_threads) ===
      "number"
        ? (myPr?.unresolved_threads ?? ticketPr?.unresolved_threads)
        : null,
    codex_review: nonEmpty(myPr?.codex_review),
    head_ref: nonEmpty(myPr?.head_ref),
    head_sha: nonEmpty(myPr?.head_sha ?? ticketPr?.head_sha),
    state: nonEmpty(ticketPr?.state) ?? (myPr ? "open" : null),
  };
}

function collectFolderPaths(ctx, terminalIds, linkedAgents) {
  const folders = new Set();
  for (const agent of linkedAgents) {
    const space = agent.space ? ctx.spaceById.get(agent.space) : null;
    if (space?.folder) folders.add(space.folder);
  }
  for (const addr of terminalIds) {
    const term = ctx.terminalByAddress.get(addr);
    const folder = normalizePath(term?.cwd ?? term?.where);
    if (folder) folders.add(folder);
  }
  return folders;
}

function compareGroupItems(groupId) {
  return (left, right) => {
    const leftMs = left.sinceMs;
    const rightMs = right.sinceMs;
    if (leftMs !== null && rightMs !== null && leftMs !== rightMs) {
      return groupId === "done" ? rightMs - leftMs : leftMs - rightMs;
    }
    if (leftMs !== null && rightMs === null) return -1;
    if (leftMs === null && rightMs !== null) return 1;
    return left.id.localeCompare(right.id);
  };
}

function sortGroupItems(items, groupId) {
  const matched = items.filter((item) => item.group === groupId);
  matched.sort(compareGroupItems(groupId));
  return matched;
}

function inferRunKind(run) {
  if (run?.kind === "arbitrate") return "arbitrate";
  if (run?.kind === "review") return "review";
  if (run?.kind === "fix") return "pr";
  return "ticket";
}

function findTabTiming(rawSpace, tabId) {
  if (!rawSpace || !Array.isArray(rawSpace.tabs) || !tabId) return null;
  const tab = rawSpace.tabs.find((entry) => entry && entry.id === tabId);
  if (!tab) return null;
  return finiteMs(tab.working_since) ?? finiteMs(tab.changed_at);
}

function assembleTrackedItem(ctx, tracker, spec) {
  const {
    id,
    workIds,
    kind,
    key,
    rawTitle,
    repo,
    explicitRunIds,
    presetRuns,
    includeWithoutActivity,
    spaceKeys,
    headRef,
    fallbackUpdatedAt,
    ticket,
    pr,
  } = spec;
  const runs =
    presetRuns ?? collectLinkedRuns(ctx, workIds, explicitRunIds ?? []);
  const terminalIds = collectLinkedTerminalIds(ctx, workIds, runs);
  const linkedAgents = collectLinkedAgents(ctx, terminalIds);
  const preliminarySpace = findMatchingSpace(
    ctx,
    {
      primaryAgent: linkedAgents[0] ?? null,
      linkedAgents,
      terminalIds,
      interventions: [],
      repo,
      keys: spaceKeys,
      headRef,
    },
    tracker.claimedSpaceIds,
  );
  const folderPaths = collectFolderPaths(ctx, terminalIds, linkedAgents);
  if (preliminarySpace?.folder) folderPaths.add(preliminarySpace.folder);
  const interventions = collectLinkedInterventions(
    ctx,
    terminalIds,
    folderPaths,
    tracker.consumedInterventionFps,
  );
  const hasLiveTerminal = [...terminalIds].some((addr) => {
    if (ctx.suppressedTerminals.has(addr)) return false;
    const term = ctx.terminalByAddress.get(addr);
    return Boolean(term && term.state !== "finished");
  });
  if (
    !includeWithoutActivity &&
    runs.length === 0 &&
    interventions.length === 0 &&
    linkedAgents.length === 0 &&
    !hasLiveTerminal
  ) {
    return null;
  }

  const classified = classifyTrackedWork(ctx, {
    runs,
    linkedAgents,
    terminalIds,
    interventions,
    fallbackUpdatedAt,
  });
  const space =
    findMatchingSpace(
      ctx,
      {
        primaryAgent: classified.primaryAgent,
        linkedAgents,
        terminalIds,
        interventions,
        repo,
        keys: spaceKeys,
        headRef,
      },
      tracker.claimedSpaceIds,
    ) ?? preliminarySpace;
  const worktree = resolveWorktree(
    ctx,
    space,
    classified.terminalId,
    terminalIds,
    interventions,
  );
  for (const run of runs) tracker.consumedRunIds.add(run.run_id);
  for (const agent of linkedAgents) {
    tracker.consumedAgentAddresses.add(agent.address);
  }
  for (const item of interventions) {
    tracker.consumedInterventionFps.add(item.fingerprint);
  }
  const resolvedSpaceId = space?.id ?? classified.primaryAgent?.space ?? null;
  if (resolvedSpaceId) tracker.claimedSpaceIds.add(resolvedSpaceId);

  return finalizeItem(ctx, {
    id,
    workIds,
    kind,
    tracked: true,
    key,
    title: formatTitledWork(key, rawTitle),
    rawTitle: rawTitle || key || id,
    project: repo ? shortRepo(repo) : null,
    repo: nonEmpty(repo),
    worktree,
    spaceId: resolvedSpaceId,
    space,
    agent: classified.primaryAgent,
    terminalId: classified.terminalId,
    sinceMs: classified.sinceMs,
    group: classified.group,
    statusCode: classified.statusCode,
    isFixing: classified.isFixing,
    ticket,
    pr,
    runs,
    activeRun: classified.activeRun,
    interventions,
  });
}

const GITHUB_ISSUE_NUM_RE = /^github:[^/]+\/[^/]+\/issues\/([1-9][0-9]*)$/;
const HASH_ISSUE_NUM_RE = /^#([1-9][0-9]*)$/;
const LINEAR_WORK_ID_RE = /^linear:([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;
const LINEAR_KEY_RE = /^([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;

function ticketBranchPrefix(ticket) {
  const key = nonEmpty(ticket?.key);
  const workId = nonEmpty(ticket?.work_id);
  const ghWorkMatch = workId ? GITHUB_ISSUE_NUM_RE.exec(workId) : null;
  if (ghWorkMatch) return `issue-${ghWorkMatch[1]}`;
  const ghKeyMatch = key ? HASH_ISSUE_NUM_RE.exec(key) : null;
  if (ghKeyMatch) return `issue-${ghKeyMatch[1]}`;
  const linearWorkMatch = workId ? LINEAR_WORK_ID_RE.exec(workId) : null;
  if (linearWorkMatch) return linearWorkMatch[1].toLowerCase();
  const linearKeyMatch = key ? LINEAR_KEY_RE.exec(key) : null;
  if (linearKeyMatch) return linearKeyMatch[1].toLowerCase();
  return null;
}

function branchMatchesTicketPrefix(branch, prefix) {
  if (!branch || !prefix) return false;
  const normalizedBranch = branch.toLowerCase();
  const normalizedPrefix = prefix.toLowerCase();
  return (
    normalizedBranch === normalizedPrefix ||
    normalizedBranch.startsWith(`${normalizedPrefix}-`)
  );
}

function collectTicketObservedBranches(ctx, ticket) {
  const branches = new Set();
  const runs = collectLinkedRuns(ctx, [ticket.work_id], [ticket.run_id]);
  const terminalIds = collectLinkedTerminalIds(ctx, [ticket.work_id], runs);
  const addBranch = (value) => {
    const clean = nonEmpty(value);
    if (clean && clean !== "main" && clean !== "master") {
      branches.add(clean);
    }
  };
  for (const addr of terminalIds) {
    const agent = ctx.agentByAddress.get(addr);
    if (agent?.space) {
      addBranch(ctx.spaceById.get(agent.space)?.branch);
    }
    const term = ctx.terminalByAddress.get(addr);
    const spaceLabel = nonEmpty(term?.labels?.["herdr.space"]);
    if (spaceLabel) {
      addBranch(ctx.spaceById.get(spaceLabel)?.branch);
    }
    const folder = normalizePath(term?.cwd ?? term?.where);
    if (folder) {
      addBranch(ctx.spaceByFolder.get(folder)?.branch);
      if (folder.includes("/worktrees/")) {
        addBranch(pathBasename(folder));
      }
    }
  }
  return branches;
}

function pickNewestPullRequest(candidates) {
  if (candidates.length === 0) return null;
  const sorted = candidates.toSorted((left, right) => {
    const diff =
      (parseIsoMs(right.updated_at) ?? -1) -
      (parseIsoMs(left.updated_at) ?? -1);
    return diff !== 0
      ? diff
      : String(left.work_id).localeCompare(String(right.work_id));
  });
  return sorted[0] ?? null;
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

function findLinkedMyPullRequest(
  ctx,
  ticket,
  explicitPrWorkId,
  consumedPrWorkIds,
  reservedPrWorkIds,
) {
  if (explicitPrWorkId) {
    const explicit = ctx.myPrByWorkId.get(explicitPrWorkId) ?? null;
    if (explicit && !consumedPrWorkIds.has(explicit.work_id)) {
      return explicit;
    }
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
  const observedBranches = collectTicketObservedBranches(ctx, ticket);
  if (observedBranches.size > 0) {
    const observedMatches = eligible.filter((pr) =>
      observedBranches.has(nonEmpty(pr.head_ref)),
    );
    const picked = pickNewestPullRequest(observedMatches);
    if (picked) return picked;
  }
  const prefix = ticketBranchPrefix(ticket);
  if (!prefix) return null;
  const prefixMatches = eligible.filter((pr) =>
    branchMatchesTicketPrefix(nonEmpty(pr.head_ref), prefix),
  );
  return pickNewestPullRequest(prefixMatches);
}

export function buildUnifiedWorkModel(input = {}) {
  const ctx = buildInputContext(input);
  const tickets = Array.isArray(ctx.state?.tickets) ? ctx.state.tickets : [];
  const reservedPrWorkIds = collectReservedPrWorkIds(ctx, tickets);
  const consumedPrWorkIds = new Set();
  const tracker = {
    consumedRunIds: new Set(),
    consumedInterventionFps: new Set(),
    consumedAgentAddresses: new Set(),
    claimedSpaceIds: new Set(),
  };
  const items = [];

  for (const ticket of tickets) {
    if (!ticket || typeof ticket.work_id !== "string") continue;
    const explicitPrWorkId = prWorkIdForTicket(ticket);
    const linkedMyPr = findLinkedMyPullRequest(
      ctx,
      ticket,
      explicitPrWorkId,
      consumedPrWorkIds,
      reservedPrWorkIds,
    );
    const prWorkId = explicitPrWorkId ?? nonEmpty(linkedMyPr?.work_id) ?? null;
    const prRef = buildPrRef(ticket.pr, linkedMyPr, prWorkId);
    const key = nonEmpty(ticket.key) ?? shortKeyFromWorkId(ticket.work_id);
    const rawTitle = cleanText(ticket.title);
    const workIds =
      prWorkId && prWorkId !== ticket.work_id
        ? [ticket.work_id, prWorkId]
        : [ticket.work_id];
    const entry = assembleTrackedItem(ctx, tracker, {
      id: ticket.work_id,
      workIds,
      kind: "ticket",
      key,
      rawTitle,
      repo: ticket.repo,
      explicitRunIds: [ticket.run_id, linkedMyPr?.run_id],
      presetRuns: null,
      includeWithoutActivity:
        ticket.pr !== null || linkedMyPr !== null || ticket.state === "started",
      spaceKeys: [ticket.key, prRef ? `PR #${prRef.number}` : null],
      headRef: prRef?.head_ref ?? null,
      fallbackUpdatedAt: linkedMyPr?.updated_at ?? ticket.updated_at,
      ticket: {
        work_id: ticket.work_id,
        key,
        title: rawTitle,
        state: ticket.state,
        url: nonEmpty(ticket.url),
        priority: nonEmpty(ticket.priority),
      },
      pr: prRef,
    });
    if (entry) {
      consumedPrWorkIds.add(ticket.work_id);
      if (prWorkId) consumedPrWorkIds.add(prWorkId);
      if (linkedMyPr?.work_id) consumedPrWorkIds.add(linkedMyPr.work_id);
      items.push(entry);
    }
  }

  for (const pr of Array.isArray(ctx.state?.my_pull_requests)
    ? ctx.state.my_pull_requests
    : []) {
    if (!pr || typeof pr.work_id !== "string") continue;
    if (consumedPrWorkIds.has(pr.work_id)) continue;
    const key =
      typeof pr.number === "number"
        ? `PR #${pr.number}`
        : shortKeyFromWorkId(pr.work_id);
    const entry = assembleTrackedItem(ctx, tracker, {
      id: pr.work_id,
      workIds: [pr.work_id],
      kind: "pr",
      key,
      rawTitle: cleanText(pr.title),
      repo: pr.repo,
      explicitRunIds: [pr.run_id],
      presetRuns: null,
      includeWithoutActivity: false,
      spaceKeys: [key],
      headRef: nonEmpty(pr.head_ref),
      fallbackUpdatedAt: pr.updated_at,
      ticket: null,
      pr: buildPrRef(null, pr, pr.work_id),
    });
    if (entry) {
      consumedPrWorkIds.add(pr.work_id);
      items.push(entry);
    }
  }

  for (const review of Array.isArray(ctx.state?.reviews)
    ? ctx.state.reviews
    : []) {
    if (!review || typeof review.work_id !== "string") continue;
    const key =
      typeof review.number === "number"
        ? `PR #${review.number}`
        : shortKeyFromWorkId(review.work_id);
    const rawTitle = cleanText(review.title);
    const entry = assembleTrackedItem(ctx, tracker, {
      id: review.work_id,
      workIds: [review.work_id],
      kind: "review",
      key,
      rawTitle,
      repo: review.repo,
      explicitRunIds: [review.run_id],
      presetRuns: null,
      includeWithoutActivity: false,
      spaceKeys: [key],
      headRef: null,
      fallbackUpdatedAt: review.updated_at,
      ticket: null,
      pr: {
        work_id: review.work_id,
        number: review.number,
        title: rawTitle || null,
        url: nonEmpty(review.url),
        ci: nonEmpty(review.ci),
        review: nonEmpty(review.verdict?.value),
        mergeable: nonEmpty(review.mergeable),
        unresolved_threads:
          typeof review.unresolved_threads === "number"
            ? review.unresolved_threads
            : null,
        codex_review: null,
        head_ref: null,
        head_sha: nonEmpty(review.head_sha),
        state: "open",
      },
    });
    if (entry) items.push(entry);
  }

  const remainingRunsByWork = new Map();
  for (const run of ctx.effectiveRuns) {
    if (tracker.consumedRunIds.has(run.run_id)) continue;
    const workId = nonEmpty(run.work_id);
    if (!workId) continue;
    const list = remainingRunsByWork.get(workId) ?? [];
    list.push(run);
    remainingRunsByWork.set(workId, list);
  }
  for (const [workId, workRuns] of remainingRunsByWork.entries()) {
    workRuns.sort(compareRunsNewestFirst);
    const latestRun = workRuns[0];
    const key = shortKeyFromWorkId(workId);
    const entry = assembleTrackedItem(ctx, tracker, {
      id: workId,
      workIds: [workId],
      kind: inferRunKind(latestRun),
      key,
      rawTitle: cleanText(ctx.queueTitleByWorkId.get(workId) ?? ""),
      repo: latestRun?.repo ?? null,
      explicitRunIds: [],
      presetRuns: workRuns,
      includeWithoutActivity: true,
      spaceKeys: [key],
      headRef: null,
      fallbackUpdatedAt: latestRun?.updated_at ?? null,
      ticket: null,
      pr: null,
    });
    if (entry) items.push(entry);
  }

  for (const agent of ctx.agentList) {
    if (tracker.consumedAgentAddresses.has(agent.address)) continue;
    const terminal = ctx.terminalByAddress.get(agent.address) ?? null;
    const space =
      (agent.space ? ctx.spaceById.get(agent.space) : null) ??
      (nonEmpty(terminal?.labels?.["herdr.space"])
        ? ctx.spaceById.get(terminal.labels["herdr.space"])
        : null) ??
      null;
    const folderPaths = new Set();
    if (space?.folder) folderPaths.add(space.folder);
    const termFolder = normalizePath(terminal?.cwd ?? terminal?.where);
    if (termFolder) folderPaths.add(termFolder);

    const terminalIds = new Set([agent.address]);
    const interventions = collectLinkedInterventions(
      ctx,
      terminalIds,
      folderPaths,
      tracker.consumedInterventionFps,
    );
    const suppressed = ctx.suppressedTerminals.has(agent.address);
    const effectiveStatus = suppressed
      ? null
      : (agent.status ?? normalizeTerminalStatus(terminal?.status));

    let group = "done";
    let statusCode = suppressed ? "stopped" : "done";
    if (!suppressed) {
      if (
        interventions.length > 0 ||
        (effectiveStatus && BLOCKED_TERMINAL_STATUSES.has(effectiveStatus))
      ) {
        group = "waiting";
        statusCode = interventions.some((item) => item.category === "decision")
          ? "waiting_decision"
          : interventions.some((item) => item.category === "validation")
            ? "waiting_validation"
            : "waiting";
      } else if (
        effectiveStatus === "working" ||
        effectiveStatus === "idle" ||
        effectiveStatus === null
      ) {
        group = "running";
        statusCode = "running";
      }
    }

    const rawSpace = space ? ctx.rawSpaceById.get(space.id) : null;
    const sinceMs =
      (group === "waiting"
        ? earliestIsoMs(interventions, "observed_at")
        : null) ??
      agent.since ??
      findTabTiming(rawSpace, agent.tab);
    const repo = nonEmpty(terminal?.labels?.["work.repo"]);
    const worktree = space?.folder ?? termFolder ?? null;
    const project =
      (repo ? shortRepo(repo) : null) ??
      space?.name ??
      agent.spaceName ??
      pathBasename(worktree) ??
      null;
    const rawTitle = cleanText(
      agent.paneName ??
        agent.title ??
        agent.tabName ??
        space?.name ??
        agent.spaceName ??
        agent.programName ??
        agent.app ??
        agent.address,
    );

    tracker.consumedAgentAddresses.add(agent.address);
    for (const item of interventions) {
      tracker.consumedInterventionFps.add(item.fingerprint);
    }
    const resolvedSpaceId = space?.id ?? agent.space ?? null;
    if (resolvedSpaceId) tracker.claimedSpaceIds.add(resolvedSpaceId);

    items.push(
      finalizeItem(ctx, {
        id: `agent:${agent.address}`,
        workIds: [`agent:${agent.address}`],
        kind: "manual",
        tracked: false,
        key: null,
        title: rawTitle,
        rawTitle,
        project,
        repo,
        worktree,
        spaceId: resolvedSpaceId,
        space,
        agent,
        terminalId: suppressed ? null : agent.address,
        sinceMs,
        group,
        statusCode,
        isFixing: false,
        ticket: null,
        pr: null,
        runs: [],
        activeRun: null,
        interventions,
      }),
    );
  }

  for (const item of ctx.openInterventions) {
    if (tracker.consumedInterventionFps.has(item.fingerprint)) continue;
    const matchesExistingWaitingRun =
      !item.terminal_id &&
      item.origin === "agent" &&
      !item.pruneFailure &&
      items.some(
        (existing) =>
          existing.group === "waiting" &&
          existing.repo === item.repo &&
          existing.key &&
          cleanText(item.title).includes(existing.key),
      );
    if (matchesExistingWaitingRun) {
      tracker.consumedInterventionFps.add(item.fingerprint);
      continue;
    }

    const isProduct = item.origin === "product";
    const key = isProduct ? nonEmpty(item.product?.id) : null;
    const rawTitle = cleanText(formatInterventionTitle(item, key));
    const title = key ? formatTitledWork(key, rawTitle) : rawTitle;
    const prunePath = normalizePath(item.pruneFailure?.path);
    const term = nonEmpty(item.terminal_id)
      ? (ctx.terminalByAddress.get(item.terminal_id) ?? null)
      : null;
    const termSpaceId = nonEmpty(term?.labels?.["herdr.space"]);
    const termPath = normalizePath(term?.cwd ?? term?.where);
    const space =
      (termSpaceId ? (ctx.spaceById.get(termSpaceId) ?? null) : null) ??
      (prunePath ? (ctx.spaceByFolder.get(prunePath) ?? null) : null) ??
      (termPath ? (ctx.spaceByFolder.get(termPath) ?? null) : null);
    if (space?.id) tracker.claimedSpaceIds.add(space.id);
    const statusCode =
      item.category === "decision"
        ? "waiting_decision"
        : item.category === "validation"
          ? "waiting_validation"
          : "waiting";
    const id = key ? `product:${key}` : `intervention:${item.fingerprint}`;

    tracker.consumedInterventionFps.add(item.fingerprint);
    items.push(
      finalizeItem(ctx, {
        id,
        workIds: [id],
        kind: isProduct ? "decision" : "intervention",
        tracked: true,
        key,
        title,
        rawTitle,
        project: item.repo
          ? shortRepo(item.repo)
          : nonEmpty(item.product?.project),
        repo: nonEmpty(item.repo),
        worktree: space?.folder ?? prunePath ?? null,
        spaceId: space?.id ?? null,
        space,
        agent: null,
        terminalId: nonEmpty(item.terminal_id),
        sinceMs: parseIsoMs(item.observed_at),
        group: "waiting",
        statusCode,
        isFixing: false,
        ticket: null,
        pr: null,
        runs: [],
        activeRun: null,
        interventions: [item],
      }),
    );
  }

  for (const space of ctx.spaceList) {
    if (tracker.claimedSpaceIds.has(space.id)) continue;
    let blockedTerminal = null;
    for (const term of ctx.terminalByAddress.values()) {
      if (term.state === "finished") continue;
      if (ctx.suppressedTerminals.has(term.address)) continue;
      const termStatus = normalizeTerminalStatus(term.status);
      if (!termStatus || !BLOCKED_TERMINAL_STATUSES.has(termStatus)) continue;
      const termSpaceId = nonEmpty(term.labels?.["herdr.space"]);
      const termPath = normalizePath(term.cwd ?? term.where);
      if (
        termSpaceId === space.id ||
        (space.folder && termPath === space.folder)
      ) {
        blockedTerminal = term;
        break;
      }
    }
    const rawSpace = ctx.rawSpaceById.get(space.id) ?? null;
    const blockedTab = Array.isArray(rawSpace?.tabs)
      ? (rawSpace.tabs.find((tab) => {
          const tabStatus = normalizeTerminalStatus(tab?.status);
          return tabStatus && BLOCKED_TERMINAL_STATUSES.has(tabStatus);
        }) ?? null)
      : null;
    const spaceStatus = normalizeTerminalStatus(space.status);
    const isSpaceBlocked = Boolean(
      blockedTerminal ||
      blockedTab ||
      (spaceStatus && BLOCKED_TERMINAL_STATUSES.has(spaceStatus)),
    );
    if (!isSpaceBlocked) continue;

    tracker.claimedSpaceIds.add(space.id);
    const sinceMs =
      finiteMs(blockedTab?.changed_at) ??
      finiteMs(blockedTab?.working_since) ??
      null;
    items.push(
      finalizeItem(ctx, {
        id: `space:${space.id}`,
        workIds: [`space:${space.id}`],
        kind: "manual",
        tracked: false,
        key: null,
        title: space.name,
        rawTitle: space.name,
        project: space.name,
        repo: null,
        worktree: space.folder,
        spaceId: space.id,
        space,
        agent: null,
        terminalId: blockedTerminal?.address ?? null,
        sinceMs,
        group: "waiting",
        statusCode: "waiting",
        isFixing: false,
        ticket: null,
        pr: null,
        runs: [],
        activeRun: null,
        interventions: [],
      }),
    );
  }

  const byGroup = {
    waiting: sortGroupItems(items, "waiting"),
    running: sortGroupItems(items, "running"),
    done: sortGroupItems(items, "done"),
  };
  const groups = UNIFIED_GROUP_ORDER.map((id) => ({
    id,
    label: ctx.copy.groups[id],
    count: byGroup[id].length,
    items: byGroup[id],
  }));
  const orderedItems = [
    ...byGroup.waiting,
    ...byGroup.running,
    ...byGroup.done,
  ];
  const otherSpaceItems = ctx.spaceList.filter(
    (space) => !tracker.claimedSpaceIds.has(space.id),
  );

  return {
    locale: ctx.locale,
    hcDown: ctx.hcDown,
    stale: ctx.stale,
    items: orderedItems,
    groups,
    byGroup,
    counts: {
      waiting: byGroup.waiting.length,
      running: byGroup.running.length,
      done: byGroup.done.length,
      total: orderedItems.length,
      otherSpaces: otherSpaceItems.length,
    },
    otherSpaces: {
      label: ctx.copy.otherSpaces,
      count: otherSpaceItems.length,
      summary: formatOtherSpacesSummary(otherSpaceItems),
      items: otherSpaceItems,
    },
  };
}

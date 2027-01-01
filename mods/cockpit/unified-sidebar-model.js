import { DEFAULT_LOCALE, msg, normalizeLocale } from "./i18n.js";
import { UNIFIED_GROUP_ORDER, buildUnifiedWorkModel } from "./unified-model.js";

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const WHITESPACE_RE = /\s+/g;

export function isSidebarMode(modProps) {
  return modProps?.mode === "sidebar" || modProps?.view === "sidebar";
}

export function normalizeSearchText(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFD")
    .replace(COMBINING_MARKS_RE, "")
    .toLowerCase()
    .replace(WHITESPACE_RE, " ")
    .trim();
}

function nonEmpty(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function searchableHaystack(item) {
  const parts = [
    item?.title,
    item?.rawTitle,
    item?.key,
    item?.project,
    item?.repo,
    item?.space?.name,
    typeof item?.pr?.number === "number" ? `#${item.pr.number}` : null,
  ];
  return normalizeSearchText(parts.filter(Boolean).join(" "));
}

export function matchesSidebarQuery(item, query) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return true;
  const tokens = normalized.split(" ");
  const haystack = searchableHaystack(item);
  return tokens.every((token) => haystack.includes(token));
}

export function resolveWorkItemClickAction(item, options = {}) {
  const hcDown = Boolean(options?.hcDown);
  const terminalId = nonEmpty(item?.terminalId);
  if (terminalId && !hcDown) {
    return {
      args: { terminal: terminalId },
      command: "pane.focus",
    };
  }
  const spaceId = nonEmpty(item?.spaceId);
  if (spaceId) {
    return {
      args: { id: spaceId },
      command: "space.select",
    };
  }
  return null;
}

function itemMatchesFocusedTerminal(item, focused) {
  if (item?.agent?.focused) return true;
  if (!focused || typeof focused !== "object") return false;
  const targetTerminals = new Set(
    [
      nonEmpty(focused.terminal),
      nonEmpty(focused.shown),
      nonEmpty(focused.agent),
    ].filter(Boolean),
  );
  if (targetTerminals.size > 0) {
    if (nonEmpty(item?.terminalId) && targetTerminals.has(item.terminalId)) {
      return true;
    }
    if (
      nonEmpty(item?.agent?.address) &&
      targetTerminals.has(item.agent.address)
    ) {
      return true;
    }
    for (const run of Array.isArray(item?.runs) ? item.runs : []) {
      if (nonEmpty(run?.terminal_id) && targetTerminals.has(run.terminal_id)) {
        return true;
      }
    }
  }
  const focusedPane = nonEmpty(focused.pane);
  if (focusedPane && nonEmpty(item?.agent?.pane) === focusedPane) {
    return true;
  }
  return false;
}

function resolveActiveWorkItemId(items, focused, spaces) {
  for (const item of items) {
    if (itemMatchesFocusedTerminal(item, focused)) {
      return item.id;
    }
  }
  const activeSpaceId =
    nonEmpty(focused?.space) ??
    (Array.isArray(spaces)
      ? nonEmpty(spaces.find((space) => space && space.active)?.id)
      : null);
  if (!activeSpaceId) return null;
  const inActiveSpace = items.filter((item) => item.spaceId === activeSpaceId);
  return inActiveSpace.length === 1 ? inActiveSpace[0].id : null;
}

function buildRowTooltip(row, locale, hcDown) {
  const parts = [row.title, row.detailText];
  if (row.ageText) parts.push(row.ageText);
  if (!row.clickable) {
    parts.push(msg(locale, hcDown ? "sidebar.hcDown" : "sidebar.noTerminal"));
  }
  return parts.filter(Boolean).join(" · ");
}

function buildSidebarRow(item, options) {
  const { activeItemId, hcDown, locale } = options;
  const title = nonEmpty(item.title) ?? nonEmpty(item.key) ?? item.id;
  const project = nonEmpty(item.project);
  const statusText = nonEmpty(item.status) ?? item.statusCode;
  const detailText = project ? `${project} · ${statusText}` : statusText;
  const ageText =
    typeof item.ageMs === "number" && Number.isFinite(item.ageMs)
      ? item.ageLabel
      : "";
  const active = item.id === activeItemId;
  const attention = item.group === "waiting";
  const clickAction = resolveWorkItemClickAction(item, { hcDown });
  const row = {
    active,
    ageText,
    attention,
    backgroundToken: active ? "selected" : null,
    clickAction,
    clickable: clickAction !== null,
    colorToken: attention ? "blocked" : "muted",
    detailText,
    group: item.group,
    id: item.id,
    isFixing: Boolean(item.isFixing),
    project,
    spaceId: item.spaceId ?? null,
    statusCode: item.statusCode,
    statusText,
    terminalId: item.terminalId ?? null,
    title,
    tooltip: "",
  };
  return {
    ...row,
    tooltip: buildRowTooltip(row, locale, hcDown),
  };
}

function buildAlerts(options) {
  const { hcDown, locale, parseError, parsedKind, stale } = options;
  const alerts = [];
  if (parsedKind === "invalid") {
    const base = msg(locale, "sidebar.unreadableState");
    const detail = nonEmpty(parseError);
    alerts.push({
      colorToken: "blocked",
      id: "invalid_state",
      text: detail ? `${base}: ${detail}` : base,
      tone: "attention",
    });
  }
  if (hcDown) {
    alerts.push({
      colorToken: "blocked",
      id: "hc_down",
      text: msg(locale, "sidebar.hcDown"),
      tone: "attention",
    });
  }
  if (parsedKind === "ready" && stale) {
    alerts.push({
      colorToken: "blocked",
      id: "stale",
      text: msg(locale, "sidebar.stale"),
      tone: "attention",
    });
  }
  return alerts;
}

export function buildSidebarViewModel(input = {}) {
  const locale = normalizeLocale(
    input?.locale ?? input?.unifiedModel?.locale ?? DEFAULT_LOCALE,
  );
  const unified =
    input?.unifiedModel ??
    buildUnifiedWorkModel({
      ...input,
      locale,
    });
  const parsedKind = input?.parsedKind ?? (input?.state ? "ready" : "missing");
  const rawQuery = typeof input?.query === "string" ? input.query.trim() : "";
  const isFiltered = normalizeSearchText(rawQuery).length > 0;
  const activeItemId = resolveActiveWorkItemId(
    unified.items,
    input?.focused ?? null,
    input?.spaces ?? [],
  );

  const groups = UNIFIED_GROUP_ORDER.map((groupId) => {
    const sourceGroup = unified.groups.find((entry) => entry.id === groupId);
    const label = sourceGroup?.label ?? groupId;
    const sourceItems = sourceGroup?.items ?? [];
    const filteredItems = isFiltered
      ? sourceItems.filter((item) => matchesSidebarQuery(item, rawQuery))
      : sourceItems;
    const rows = filteredItems.map((item) =>
      buildSidebarRow(item, {
        activeItemId,
        hcDown: unified.hcDown,
        locale,
      }),
    );
    const count = rows.length;
    const attention = groupId === "waiting" && count > 0;
    return {
      colorToken: attention ? "blocked" : "muted",
      count,
      heading: `${label} (${count})`,
      id: groupId,
      label,
      rows,
      tone: attention ? "attention" : "neutral",
      totalCount: sourceItems.length,
      visible: count > 0,
    };
  });

  const visibleGroups = groups.filter((group) => group.visible);
  const orderedRows = visibleGroups.flatMap((group) => group.rows);
  const visibleCount = orderedRows.length;
  const totalCount = unified.counts.total;
  const emptyKind =
    visibleCount > 0 ? "none" : isFiltered ? "no_matches" : "empty";

  return {
    activeItemId,
    alerts: buildAlerts({
      hcDown: unified.hcDown,
      locale,
      parseError: input?.parseError ?? null,
      parsedKind,
      stale: unified.stale,
    }),
    emptyKind,
    groups,
    hcDown: unified.hcDown,
    isFiltered,
    locale,
    orderedRows,
    otherSpaces: unified.otherSpaces,
    parsedKind,
    query: rawQuery,
    stale: unified.stale,
    totalCount,
    visibleCount,
    visibleGroups,
  };
}

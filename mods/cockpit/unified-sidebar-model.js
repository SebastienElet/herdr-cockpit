import { DEFAULT_LOCALE, msg, normalizeLocale } from "./i18n.js";
import {
  UNIFIED_GROUP_ORDER,
  buildUnifiedWorkModel,
  formatOtherSpacesSummary,
} from "./unified-model.js";

const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const WHITESPACE_RE = /\s+/g;
const HASH_KEY_RE = /^#\d+$/;
const LEADING_HASH_KEY_RE = /^(#\d+)\b/;
const PR_KEY_RE = /^PR\s*#(\d+)$/i;
const TRACKER_KEY_RE = /^([A-Za-z]+)-(\d+)$/;
const WORD_TOKEN_RE = /[\p{L}\p{N}]+/gu;

export const SIDEBAR_NODE_ID = "sidebar";
export const SIDEBAR_MARGIN_NODE_ID = "sheet-left-margin";
export const DEFAULT_SIDEBAR_WIDTH = 268;
export const SIDEBAR_EXPANDED_MIN_PX = 160;

export function isSidebarMode(modProps) {
  return modProps?.mode === "sidebar" || modProps?.view === "sidebar";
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

export function formatRailLabel(input = {}) {
  const key = nonEmpty(input?.key);
  if (key) {
    if (HASH_KEY_RE.test(key)) return key;
    const prMatch = PR_KEY_RE.exec(key);
    if (prMatch) return `#${prMatch[1]}`;
    const trackerMatch = TRACKER_KEY_RE.exec(key);
    if (trackerMatch) {
      return `${trackerMatch[1][0].toUpperCase()}${trackerMatch[2]}`;
    }
    if (key.length <= 4) return key;
  }
  const title = nonEmpty(input?.title);
  if (title) {
    const leadingHash = LEADING_HASH_KEY_RE.exec(title);
    if (leadingHash) return leadingHash[1];
  }
  const source = nonEmpty(input?.name) ?? title ?? nonEmpty(input?.project);
  if (!source) return "•";
  const tokens = source.match(WORD_TOKEN_RE);
  if (tokens && tokens.length >= 2) {
    return `${tokens[0][0]}${tokens[1][0]}`.toUpperCase();
  }
  if (tokens && tokens.length === 1) {
    return tokens[0].slice(0, 2).toUpperCase();
  }
  return "•";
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

function folderBasename(folder) {
  const text = nonEmpty(folder);
  if (!text) return null;
  const trimmed = text.length > 1 ? text.replace(/\/+$/, "") : text;
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? nonEmpty(trimmed.slice(slash + 1)) : trimmed;
}

function otherSpaceHaystack(space) {
  const parts = [
    space?.name,
    folderBasename(space?.folder),
    space?.branch,
    space?.machine,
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

export function matchesOtherSpaceQuery(space, query) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return true;
  const tokens = normalized.split(" ");
  const haystack = otherSpaceHaystack(space);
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

export function resolveOtherSpaceClickAction(space) {
  const spaceId = nonEmpty(space?.id);
  if (!spaceId) return null;
  return {
    args: { id: spaceId },
    command: "space.select",
  };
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

function resolveActiveSpaceId(focused, spaces) {
  return (
    nonEmpty(focused?.space) ??
    (Array.isArray(spaces)
      ? nonEmpty(spaces.find((space) => space && space.active)?.id)
      : null)
  );
}

function resolveActiveWorkItemId(items, focused, spaces) {
  for (const item of items) {
    if (itemMatchesFocusedTerminal(item, focused)) {
      return item.id;
    }
  }
  const activeSpaceId = resolveActiveSpaceId(focused, spaces);
  if (!activeSpaceId) return null;
  const inActiveSpace = items.filter((item) => item.spaceId === activeSpaceId);
  return inActiveSpace.length === 1 ? inActiveSpace[0].id : null;
}

function buildOtherSpaceRow(space, options) {
  const { activeSpaceId, hasActiveWorkItem } = options;
  const name = nonEmpty(space?.name) ?? space.id;
  const folder = nonEmpty(space?.folder);
  const branch = nonEmpty(space?.branch);
  const machine = nonEmpty(space?.machine);
  const detailParts = [machine, branch].filter(Boolean);
  const detailText = detailParts.length > 0 ? detailParts.join(" · ") : null;
  const active =
    !hasActiveWorkItem &&
    (activeSpaceId !== null
      ? space.id === activeSpaceId
      : Boolean(space.active));
  const clickAction = resolveOtherSpaceClickAction(space);
  const tooltip = [name, detailText, folder].filter(Boolean).join(" · ");
  return {
    active,
    backgroundToken: active ? "selected" : null,
    branch,
    clickAction,
    clickable: clickAction !== null,
    colorToken: "muted",
    detailText,
    folder,
    id: space.id,
    machine,
    name,
    railLabel: formatRailLabel({ name }),
    spaceId: space.id,
    tooltip,
  };
}

function buildOtherSpacesSection(unified, options) {
  const {
    activeItemId,
    activeSpaceId,
    isFiltered,
    locale,
    otherSpacesExpanded,
    rawQuery,
  } = options;
  const sourceItems = Array.isArray(unified?.otherSpaces?.items)
    ? unified.otherSpaces.items
    : [];
  const filteredItems = isFiltered
    ? sourceItems.filter((space) => matchesOtherSpaceQuery(space, rawQuery))
    : sourceItems;
  const rows = filteredItems
    .map((space) =>
      buildOtherSpaceRow(space, {
        activeSpaceId,
        hasActiveWorkItem: activeItemId !== null,
      }),
    )
    .filter((row) => row.clickable);
  const label =
    nonEmpty(unified?.otherSpaces?.label) ?? msg(locale, "sidebar.otherSpaces");
  const count = rows.length;
  const visible = count > 0;
  const expanded = isFiltered ? visible : Boolean(otherSpacesExpanded);
  return {
    arrow: expanded ? "▾" : "▸",
    colorToken: "muted",
    count,
    expanded,
    heading: `${label} (${count})`,
    items: filteredItems,
    label,
    rows,
    summary: formatOtherSpacesSummary(filteredItems),
    toggleable: !isFiltered,
    totalCount: sourceItems.length,
    visible,
  };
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
    railLabel: formatRailLabel({ key: item.key, project, title }),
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
  const activeSpaceId = resolveActiveSpaceId(
    input?.focused ?? null,
    input?.spaces ?? [],
  );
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
  const otherSpaces = buildOtherSpacesSection(unified, {
    activeItemId,
    activeSpaceId,
    isFiltered,
    locale,
    otherSpacesExpanded: Boolean(input?.otherSpacesExpanded),
    rawQuery,
  });
  const emptyKind =
    visibleCount > 0
      ? "none"
      : isFiltered
        ? otherSpaces.visible
          ? "none"
          : "no_matches"
        : "empty";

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
    otherSpaces,
    parsedKind,
    query: rawQuery,
    stale: unified.stale,
    totalCount,
    visibleCount,
    visibleGroups,
  };
}

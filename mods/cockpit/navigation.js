import { DEFAULT_LOCALE, getTabs, msg, normalizeLocale } from "./i18n.js";
import { TABS } from "./model.js";

export const COCKPIT_PANEL_ID = "cockpit";
export const SHARED_NAV_KEY = "cockpit.nav";
export const SHARED_REFRESHING_KEY = "cockpit.refreshing";
export const REFRESH_STATE_TTL_MS = 45_000;
export const SECONDARY_VIEW_IDS = ["history", "settings"];
export const LEGACY_TAB_REDIRECTS = Object.freeze({
  arbitrate: "yours",
  arbitrer: "yours",
  file: "launch",
  prs: "launch",
  queue: "launch",
  tickets: "launch",
});

export function isTabsMode(modProps) {
  return modProps?.mode === "tabs";
}

export function isStandaloneMode(modProps) {
  return Boolean(modProps?.overlay || modProps?.standalone);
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

export function isCockpitPanelVisible(root) {
  const panel = findLayoutNode(root, COCKPIT_PANEL_ID);
  return Boolean(panel && !panel.hidden);
}

export function isSharedRefreshingActive(raw, nowMs = Date.now()) {
  if (raw === true) return true;
  if (!raw || typeof raw !== "object" || raw.active !== true) return false;
  const startedAt = Number(raw.startedAt);
  if (!Number.isFinite(startedAt)) return false;
  return nowMs - startedAt >= 0 && nowMs - startedAt < REFRESH_STATE_TTL_MS;
}

export function resolveTabId(tabId, tabs = TABS) {
  if (typeof tabId !== "string" || !Array.isArray(tabs) || tabs.length === 0) {
    return null;
  }
  if (tabs.some((tab) => tab.id === tabId)) return tabId;
  const normalized = tabId.trim().toLowerCase();
  if (tabs.some((tab) => tab.id === normalized)) return normalized;
  const redirected = LEGACY_TAB_REDIRECTS[normalized];
  if (redirected && tabs.some((tab) => tab.id === redirected)) {
    return redirected;
  }
  return null;
}

export function isSecondaryViewRegistered(viewId, registeredViews) {
  return Boolean(
    typeof viewId === "string" &&
    SECONDARY_VIEW_IDS.includes(viewId) &&
    typeof registeredViews?.[viewId] === "function",
  );
}

export function availableSecondaryViews(registeredViews) {
  return SECONDARY_VIEW_IDS.filter((id) =>
    isSecondaryViewRegistered(id, registeredViews),
  );
}

export function createNavigationState(initialTab = null, tabs = TABS) {
  const validTab = resolveTabId(initialTab, tabs) ?? tabs[0]?.id ?? "yours";
  return {
    activeTab: validTab,
    secondaryView: null,
  };
}

export function readSharedNav(raw, tabs = TABS, registeredViews = null) {
  if (!raw || typeof raw !== "object") return null;
  const activeTab = resolveTabId(raw.activeTab, tabs);
  if (!activeTab) return null;
  const secondary =
    typeof raw.secondaryView === "string" &&
    SECONDARY_VIEW_IDS.includes(raw.secondaryView) &&
    (registeredViews === null ||
      isSecondaryViewRegistered(raw.secondaryView, registeredViews))
      ? raw.secondaryView
      : null;
  return {
    activeTab,
    secondaryView: secondary,
  };
}

export function resolveTabButtonAction({
  currentNav = null,
  panelVisible = false,
  tabId,
  tabs = TABS,
}) {
  const resolved = resolveTabId(tabId, tabs);
  if (!resolved) return { action: "noop" };
  const isAlreadyShowing =
    Boolean(panelVisible) &&
    currentNav?.secondaryView === null &&
    currentNav?.activeTab === resolved;
  if (isAlreadyShowing) {
    return { action: "hide" };
  }
  return {
    action: "show",
    nav: {
      activeTab: resolved,
      secondaryView: null,
    },
    needsShow: !panelVisible,
  };
}

export function selectTab(nav, tabId, tabs = TABS) {
  const resolved = resolveTabId(tabId, tabs);
  if (!resolved) return nav;
  if (nav.activeTab === resolved && nav.secondaryView === null) return nav;
  return {
    activeTab: resolved,
    secondaryView: null,
  };
}

export function stepTab(nav, delta, tabs = TABS) {
  if (!Array.isArray(tabs) || tabs.length === 0) return nav;
  const activeId = resolveTabId(nav?.activeTab, tabs);
  const current = activeId ? tabs.findIndex((tab) => tab.id === activeId) : -1;
  const base = current >= 0 ? current : 0;
  const nextIndex = (base + delta + tabs.length) % tabs.length;
  return {
    activeTab: tabs[nextIndex].id,
    secondaryView: null,
  };
}

export function openSecondaryView(nav, viewId, registeredViews) {
  if (!isSecondaryViewRegistered(viewId, registeredViews)) return nav;
  if (nav.secondaryView === viewId) return nav;
  return {
    activeTab: nav.activeTab,
    secondaryView: viewId,
  };
}

export function toggleSecondaryView(nav, viewId, registeredViews) {
  if (!isSecondaryViewRegistered(viewId, registeredViews)) return nav;
  return {
    activeTab: nav.activeTab,
    secondaryView: nav.secondaryView === viewId ? null : viewId,
  };
}

export function closeSecondaryView(nav) {
  if (nav.secondaryView === null) return nav;
  return {
    activeTab: nav.activeTab,
    secondaryView: null,
  };
}

export function resolveActiveView(
  nav,
  { secondaryViews = {}, tabRenderers = {} } = {},
) {
  if (isSecondaryViewRegistered(nav?.secondaryView, secondaryViews)) {
    return {
      id: nav.secondaryView,
      kind: "secondary",
      render: secondaryViews[nav.secondaryView],
    };
  }
  const activeTab = nav?.activeTab ?? null;
  if (activeTab && typeof tabRenderers?.[activeTab] === "function") {
    return {
      id: activeTab,
      kind: "tab",
      render: tabRenderers[activeTab],
    };
  }
  if (typeof activeTab === "string") {
    const normalized = activeTab.trim().toLowerCase();
    const redirected = LEGACY_TAB_REDIRECTS[normalized] ?? normalized;
    if (typeof tabRenderers?.[redirected] === "function") {
      return {
        id: redirected,
        kind: "tab",
        render: tabRenderers[redirected],
      };
    }
  }
  const fallbackId = Object.keys(tabRenderers ?? {}).find(
    (id) => typeof tabRenderers[id] === "function",
  );
  return {
    id: fallbackId ?? activeTab,
    kind: "tab",
    render: fallbackId ? tabRenderers[fallbackId] : null,
  };
}

function buildCapacityModel(vm, locale, registeredViews) {
  if (!vm) return null;
  const active = vm.state?.capacity?.active ?? 0;
  const maxActive = vm.state?.capacity?.max_active ?? 0;
  const atCap = active >= maxActive;
  const pct =
    maxActive > 0
      ? Math.min(100, Math.max(0, Math.round((active / maxActive) * 100)))
      : active > 0
        ? 100
        : 0;
  return {
    active,
    atCap,
    clickable: isSecondaryViewRegistered("settings", registeredViews),
    label: `${active}/${maxActive}`,
    maxActive,
    pct,
    title: msg(locale, "footer.agents"),
    tone: atCap ? "blocked" : "muted",
    tooltip: msg(locale, "header.activeAgentsTip", {
      active,
      max: maxActive,
    }),
  };
}

function buildAutoModel(vm, locale, busyConfig) {
  if (!vm) return null;
  const paused = Boolean(vm.state?.paused);
  const busy = Boolean(busyConfig);
  const pending = busyConfig === "cfg:paused";
  const state = pending
    ? paused
      ? "pausing"
      : "starting"
    : paused
      ? "paused"
      : "active";
  const label =
    state === "pausing"
      ? msg(locale, "header.pausing")
      : state === "starting"
        ? msg(locale, "header.autoStarting")
        : state === "paused"
          ? msg(locale, "header.paused")
          : msg(locale, "header.auto");
  const tooltip = busy
    ? pending
      ? msg(locale, "header.confirming")
      : msg(locale, "header.configUpdating")
    : paused
      ? msg(locale, "header.autoPausedTip")
      : msg(locale, "header.autoActiveTip");
  const tone = state === "paused" ? "dim" : "muted";
  return {
    busy,
    dotTone: tone,
    label,
    nextPaused: !paused,
    paused,
    pending,
    state,
    tone,
    tooltip,
  };
}

function buildSecondaryActions(vm, locale, activeSecondary, registeredViews) {
  if (!vm) return [];
  return availableSecondaryViews(registeredViews).map((id) => {
    if (id === "history") {
      return {
        active: activeSecondary === "history",
        icon: "history",
        id: "history",
        kind: "icon",
        label: msg(locale, "header.history"),
        tooltip: msg(locale, "header.historyTip"),
      };
    }
    return {
      active: activeSecondary === "settings",
      icon: "settings",
      id: "settings",
      kind: "icon",
      label: msg(locale, "header.settings"),
      tooltip: msg(locale, "header.settingsTip"),
    };
  });
}

export function buildTabButtonsModel({
  currentNav = null,
  locale = DEFAULT_LOCALE,
  panelVisible = false,
  refreshing = false,
  vm = null,
} = {}) {
  const loc = normalizeLocale(locale);
  const tabs = getTabs(loc);
  const nav = currentNav ?? createNavigationState(null, TABS);
  return {
    buttons: tabs.map((tab) => ({
      active:
        Boolean(panelVisible) &&
        nav.secondaryView === null &&
        nav.activeTab === tab.id,
      count: vm ? (vm.counts?.[tab.id] ?? 0) : 0,
      id: tab.id,
      label: tab.label,
    })),
    locale: loc,
    refreshing: Boolean(refreshing),
    refreshingLabel: msg(loc, "footer.refreshing"),
  };
}

export function buildFooterModel({
  activeSecondary = null,
  busyConfig = null,
  locale = DEFAULT_LOCALE,
  refreshing = false,
  registeredViews = {},
  vm = null,
} = {}) {
  const loc = normalizeLocale(locale);
  return {
    auto: buildAutoModel(vm, loc, busyConfig),
    capacity: buildCapacityModel(vm, loc, registeredViews),
    locale: loc,
    refreshing: Boolean(refreshing),
    refreshingLabel: msg(loc, "footer.refreshing"),
    secondaryActions: buildSecondaryActions(
      vm,
      loc,
      activeSecondary,
      registeredViews,
    ),
  };
}

import { DEFAULT_LOCALE, msg, normalizeLocale } from "./i18n.js";
import { TABS } from "./model.js";

export const COMPACT_HEADER_WIDTH = 340;
export const SECONDARY_VIEW_IDS = ["history", "settings"];
export const LEGACY_TAB_REDIRECTS = Object.freeze({
  arbitrate: "yours",
  arbitrer: "yours",
  file: "launch",
  prs: "launch",
  queue: "launch",
  tickets: "launch",
});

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
  return {
    active,
    atCap,
    clickable: isSecondaryViewRegistered("settings", registeredViews),
    label: `${active}/${maxActive}`,
    maxActive,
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
        id: "history",
        kind: "link",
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

export function buildHeaderModel({
  activeSecondary = null,
  busyConfig = null,
  canClose = false,
  locale = DEFAULT_LOCALE,
  refreshing = false,
  registeredViews = {},
  vm = null,
  width = 420,
} = {}) {
  const loc = normalizeLocale(locale);
  const compact = Number(width ?? 420) < COMPACT_HEADER_WIDTH;
  return {
    auto: buildAutoModel(vm, loc, busyConfig),
    capacity: buildCapacityModel(vm, loc, registeredViews),
    compact,
    refresh: {
      refreshing: Boolean(refreshing),
      tooltip: vm
        ? msg(loc, "header.refreshTip", { age: vm.ageLabel })
        : msg(loc, "header.refresh"),
    },
    secondaryActions: buildSecondaryActions(
      vm,
      loc,
      activeSecondary,
      registeredViews,
    ),
    showClose: Boolean(canClose),
    title: "Cockpit",
  };
}

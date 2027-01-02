declare module "*/mods/cockpit/navigation.js" {
  type SecondaryViewId = "history" | "settings";

  interface NavigationTab {
    readonly id: string;
    readonly label?: string | undefined;
  }

  interface NavigationState {
    readonly activeTab: string;
    readonly secondaryView: SecondaryViewId | null;
  }

  type ViewRenderer = (...args: readonly unknown[]) => unknown;

  interface SecondaryViewRegistry {
    readonly history?: ViewRenderer | null | undefined;
    readonly settings?: ViewRenderer | null | undefined;
  }

  interface ResolvedActiveView {
    readonly id: string | null;
    readonly kind: "secondary" | "tab";
    readonly render: ViewRenderer | null;
  }

  interface FooterCapacityModel {
    readonly active: number;
    readonly atCap: boolean;
    readonly clickable: boolean;
    readonly label: string;
    readonly maxActive: number;
    readonly pct: number;
    readonly title: string;
    readonly tone: "blocked" | "muted";
    readonly tooltip: string;
  }

  interface FooterAutoModel {
    readonly busy: boolean;
    readonly dotTone: "dim" | "muted";
    readonly label: string;
    readonly nextPaused: boolean;
    readonly paused: boolean;
    readonly pending: boolean;
    readonly state: "active" | "paused" | "pausing" | "starting";
    readonly tone: "dim" | "muted";
    readonly tooltip: string;
  }

  interface FooterSecondaryAction {
    readonly active: boolean;
    readonly icon: string;
    readonly id: SecondaryViewId;
    readonly kind: "icon";
    readonly label: string;
    readonly tooltip: string;
  }

  interface FooterModel {
    readonly auto: FooterAutoModel | null;
    readonly capacity: FooterCapacityModel | null;
    readonly locale: string;
    readonly refreshing: boolean;
    readonly refreshingLabel: string;
    readonly secondaryActions: readonly FooterSecondaryAction[];
  }

  interface TabButtonEntry {
    readonly active: boolean;
    readonly count: number;
    readonly id: string;
    readonly label: string;
  }

  interface TabButtonsModel {
    readonly buttons: readonly TabButtonEntry[];
    readonly locale: string;
    readonly refreshing: boolean;
    readonly refreshingLabel: string;
  }

  type TabButtonAction =
    | { readonly action: "noop" }
    | { readonly action: "hide" }
    | {
        readonly action: "show";
        readonly nav: NavigationState;
        readonly needsShow: boolean;
      };

  const COCKPIT_PANEL_ID: string;
  const SHARED_NAV_KEY: string;
  const SHARED_REFRESHING_KEY: string;
  const REFRESH_STATE_TTL_MS: number;
  const LEGACY_TAB_REDIRECTS: Readonly<Record<string, string>>;
  const SECONDARY_VIEW_IDS: readonly SecondaryViewId[];

  function isTabsMode(modProps: unknown): boolean;

  function isStandaloneMode(modProps: unknown): boolean;

  function findLayoutNode(
    node: unknown,
    id: string,
  ): Readonly<Record<string, unknown>> | null;

  function isCockpitPanelVisible(root: unknown): boolean;

  function isSharedRefreshingActive(raw: unknown, nowMs?: number): boolean;

  function resolveTabId(
    tabId: string | null | undefined,
    tabs?: readonly NavigationTab[],
  ): string | null;

  function isSecondaryViewRegistered(
    viewId: string | null | undefined,
    registeredViews?: Readonly<Record<string, unknown>> | null,
  ): boolean;

  function availableSecondaryViews(
    registeredViews?: Readonly<Record<string, unknown>> | null,
  ): readonly SecondaryViewId[];

  function createNavigationState(
    initialTab?: string | null,
    tabs?: readonly NavigationTab[],
  ): NavigationState;

  function readSharedNav(
    raw: unknown,
    tabs?: readonly NavigationTab[],
    registeredViews?: SecondaryViewRegistry | null,
  ): NavigationState | null;

  function resolveTabButtonAction(
    input: Readonly<{
      readonly currentNav?: NavigationState | null | undefined;
      readonly panelVisible?: boolean | undefined;
      readonly tabId: string;
      readonly tabs?: readonly NavigationTab[];
    }>,
  ): TabButtonAction;

  function selectTab(
    nav: NavigationState,
    tabId: string,
    tabs?: readonly NavigationTab[],
  ): NavigationState;

  function stepTab(
    nav: NavigationState,
    delta: number,
    tabs?: readonly NavigationTab[],
  ): NavigationState;

  function openSecondaryView(
    nav: NavigationState,
    viewId: string,
    registeredViews?: Readonly<Record<string, unknown>> | null,
  ): NavigationState;

  function toggleSecondaryView(
    nav: NavigationState,
    viewId: string,
    registeredViews?: Readonly<Record<string, unknown>> | null,
  ): NavigationState;

  function closeSecondaryView(nav: NavigationState): NavigationState;

  function resolveActiveView(
    nav: NavigationState,
    registries?: Readonly<{
      readonly secondaryViews?: Readonly<Record<string, unknown>> | null;
      readonly tabRenderers?: Readonly<Record<string, unknown>> | null;
    }>,
  ): ResolvedActiveView;

  function buildTabButtonsModel(
    input: Readonly<{
      readonly currentNav?: NavigationState | null | undefined;
      readonly locale?: string | null | undefined;
      readonly panelVisible?: boolean | undefined;
      readonly refreshing?: boolean | undefined;
      readonly vm?: Readonly<Record<string, unknown>> | null | undefined;
    }>,
  ): TabButtonsModel;

  function buildFooterModel(
    input: Readonly<{
      readonly activeSecondary?: string | null | undefined;
      readonly busyConfig?: string | null | undefined;
      readonly locale?: string | null | undefined;
      readonly refreshing?: boolean | undefined;
      readonly registeredViews?: SecondaryViewRegistry | null | undefined;
      readonly vm?: Readonly<Record<string, unknown>> | null | undefined;
    }>,
  ): FooterModel;

  export {
    COCKPIT_PANEL_ID,
    LEGACY_TAB_REDIRECTS,
    REFRESH_STATE_TTL_MS,
    SECONDARY_VIEW_IDS,
    SHARED_NAV_KEY,
    SHARED_REFRESHING_KEY,
    availableSecondaryViews,
    buildFooterModel,
    buildTabButtonsModel,
    closeSecondaryView,
    createNavigationState,
    findLayoutNode,
    isCockpitPanelVisible,
    isSecondaryViewRegistered,
    isSharedRefreshingActive,
    isStandaloneMode,
    isTabsMode,
    openSecondaryView,
    readSharedNav,
    resolveActiveView,
    resolveTabButtonAction,
    resolveTabId,
    selectTab,
    stepTab,
    toggleSecondaryView,
  };
}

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

  interface HeaderCapacityModel {
    readonly active: number;
    readonly atCap: boolean;
    readonly clickable: boolean;
    readonly label: string;
    readonly maxActive: number;
    readonly tone: "blocked" | "muted";
    readonly tooltip: string;
  }

  interface HeaderAutoModel {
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

  interface HeaderSecondaryAction {
    readonly active: boolean;
    readonly icon?: string | undefined;
    readonly id: SecondaryViewId;
    readonly kind: "icon" | "link";
    readonly label: string;
    readonly tooltip: string;
  }

  interface HeaderModel {
    readonly auto: HeaderAutoModel | null;
    readonly capacity: HeaderCapacityModel | null;
    readonly compact: boolean;
    readonly refresh: {
      readonly refreshing: boolean;
      readonly tooltip: string;
    };
    readonly secondaryActions: readonly HeaderSecondaryAction[];
    readonly showClose: boolean;
    readonly title: string;
  }

  const COMPACT_HEADER_WIDTH: number;
  const LEGACY_TAB_REDIRECTS: Readonly<Record<string, string>>;
  const SECONDARY_VIEW_IDS: readonly SecondaryViewId[];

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

  function buildHeaderModel(
    input: Readonly<{
      readonly activeSecondary?: string | null | undefined;
      readonly busyConfig?: string | null | undefined;
      readonly canClose?: boolean | undefined;
      readonly locale?: string | null | undefined;
      readonly refreshing?: boolean | undefined;
      readonly registeredViews?: SecondaryViewRegistry | null | undefined;
      readonly vm?: Readonly<Record<string, unknown>> | null | undefined;
      readonly width?: number | undefined;
    }>,
  ): HeaderModel;

  export {
    COMPACT_HEADER_WIDTH,
    LEGACY_TAB_REDIRECTS,
    SECONDARY_VIEW_IDS,
    availableSecondaryViews,
    buildHeaderModel,
    closeSecondaryView,
    createNavigationState,
    isSecondaryViewRegistered,
    openSecondaryView,
    resolveActiveView,
    resolveTabId,
    selectTab,
    stepTab,
    toggleSecondaryView,
  };
}

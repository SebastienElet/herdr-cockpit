declare module "*/mods/cockpit/spaces-model.js" {
  const LAUNCH_TOLERANCE_MS: number;
  const SIDEBAR_NODE_ID: string;
  const SIDEBAR_MARGIN_NODE_ID: string;
  const DEFAULT_SIDEBAR_WIDTH: number;
  const SIDEBAR_EXPANDED_MIN_PX: number;
  const SPACES_DEFAULT_LOCALE: "fr";

  interface SpacesClickAction {
    readonly command: "pane.focus" | "agent.focus" | "space.select";
    readonly args: Readonly<Record<string, unknown>>;
  }

  interface SpacesRow {
    readonly id: string;
    readonly title: string;
    readonly projectName: string;
    readonly tree: boolean;
    readonly synthetic: boolean;
    readonly active: boolean;
    readonly indicator: "waiting" | "working" | "none";
    readonly canQuickLaunch: boolean;
    readonly clickAction: SpacesClickAction | null;
    readonly machine: string | null;
    readonly repo: string | null;
    readonly repoKey: string | null;
    readonly branch: string | null;
    readonly worktree: string | null;
    readonly emoji: string | null;
    readonly git: Readonly<Record<string, unknown>> | null;
    readonly space: Readonly<Record<string, unknown>> | null;
    readonly spaceId: string | null;
    readonly spaceIds: readonly string[];
    readonly primaryTerminalId: string | null;
    readonly terminalIds: readonly string[];
    readonly ticket: Readonly<Record<string, unknown>> | null;
    readonly pr: Readonly<Record<string, unknown>> | null;
    readonly runs: readonly Readonly<Record<string, unknown>>[];
    readonly interventions: readonly Readonly<Record<string, unknown>>[];
    readonly orderIndex: number;
  }

  interface SpacesModel {
    readonly hcDown: boolean;
    readonly locale: "en" | "fr";
    readonly nowMs: number;
    readonly rows: readonly SpacesRow[];
    readonly stale: boolean;
  }

  function isSidebarMode(modProps: unknown): boolean;
  function isCommandLikeTitle(value: unknown): boolean;
  function resolveSpacesLocale(explicitLocale?: unknown): "en" | "fr";
  function normalizePath(
    value: unknown,
    homeDir?: string | null,
  ): string | null;
  function locationKey(
    machine: string | null | undefined,
    cwd: string | null | undefined,
  ): string;
  function placeOfSpace(
    space: unknown,
    paneList: readonly unknown[],
  ): string | null;
  function resolveSpaceLocations(
    sp: readonly unknown[],
    ps: readonly unknown[],
    homeDir?: string | null,
  ): {
    readonly spaceByTab: Map<string, string>;
    readonly locations: readonly {
      readonly machine: string | null;
      readonly cwd: string | null;
      readonly rawCwd: string | null;
      readonly key: string;
    }[];
  };
  function leadingEmoji(name: unknown): string | null;
  function findLayoutNode(
    node: unknown,
    id: string,
  ): Readonly<Record<string, unknown>> | null;
  function isExpandedSidebarWidth(width: unknown): boolean;
  function sidebarWidthKey(layoutName?: unknown): string;
  function resolveSidebarRailState(
    layoutRoot: unknown,
    options?: Readonly<{
      readonly isPreview?: boolean;
      readonly isOverlay?: boolean;
      readonly measuredWidth?: number | null;
    }>,
  ): {
    readonly canExpand: boolean;
    readonly narrow: boolean;
    readonly sidebarWidth: number;
  };
  function resolveExpandSidebarCommands(
    layoutRoot: unknown,
    readShared?: (key: string) => unknown,
  ): readonly {
    readonly command: string;
    readonly args: Readonly<Record<string, unknown>>;
  }[];
  function buildSpacesModel(
    input?: Readonly<Record<string, unknown>>,
  ): SpacesModel;

  export type { SpacesClickAction, SpacesModel, SpacesRow };
  export {
    DEFAULT_SIDEBAR_WIDTH,
    LAUNCH_TOLERANCE_MS,
    SIDEBAR_EXPANDED_MIN_PX,
    SIDEBAR_MARGIN_NODE_ID,
    SIDEBAR_NODE_ID,
    SPACES_DEFAULT_LOCALE,
    buildSpacesModel,
    findLayoutNode,
    isCommandLikeTitle,
    isExpandedSidebarWidth,
    isSidebarMode,
    leadingEmoji,
    locationKey,
    normalizePath,
    placeOfSpace,
    resolveExpandSidebarCommands,
    resolveSidebarRailState,
    resolveSpaceLocations,
    resolveSpacesLocale,
    sidebarWidthKey,
  };
}

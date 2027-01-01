declare module "*/mods/cockpit/unified-sidebar-model.js" {
  import type {
    UnifiedGroupId,
    UnifiedLocale,
    UnifiedModelInput,
    UnifiedStatusCode,
    UnifiedWorkModel,
  } from "*/mods/cockpit/unified-model.js";

  type SidebarTone = "attention" | "neutral";
  type SidebarColorToken = "blocked" | "muted";
  type SidebarBackgroundToken = "selected" | null;
  type SidebarEmptyKind = "none" | "empty" | "no_matches";

  type SidebarClickAction =
    | Readonly<{
        readonly command: "pane.focus";
        readonly args: Readonly<{ readonly terminal: string }>;
      }>
    | Readonly<{
        readonly command: "space.select";
        readonly args: Readonly<{ readonly id: string }>;
      }>;

  interface SidebarFocusedContext {
    readonly space?: string | null;
    readonly tab?: string | null;
    readonly pane?: string | null;
    readonly terminal?: string | null;
    readonly shown?: string | null;
    readonly agent?: string | null;
    readonly cwd?: string | null;
  }

  interface SidebarAlert {
    readonly id: "hc_down" | "stale" | "invalid_state";
    readonly tone: "attention";
    readonly colorToken: "blocked";
    readonly text: string;
  }

  interface SidebarWorkRow {
    readonly id: string;
    readonly group: UnifiedGroupId;
    readonly title: string;
    readonly project: string | null;
    readonly statusCode: UnifiedStatusCode;
    readonly statusText: string;
    readonly detailText: string;
    readonly ageText: string;
    readonly isFixing: boolean;
    readonly active: boolean;
    readonly attention: boolean;
    readonly colorToken: SidebarColorToken;
    readonly backgroundToken: SidebarBackgroundToken;
    readonly clickAction: SidebarClickAction | null;
    readonly clickable: boolean;
    readonly terminalId: string | null;
    readonly spaceId: string | null;
    readonly tooltip: string;
  }

  interface SidebarGroup {
    readonly id: UnifiedGroupId;
    readonly label: string;
    readonly count: number;
    readonly totalCount: number;
    readonly heading: string;
    readonly tone: SidebarTone;
    readonly colorToken: SidebarColorToken;
    readonly visible: boolean;
    readonly rows: readonly SidebarWorkRow[];
  }

  interface SidebarOtherSpaceRow {
    readonly id: string;
    readonly spaceId: string;
    readonly name: string;
    readonly folder: string | null;
    readonly branch: string | null;
    readonly machine: string | null;
    readonly detailText: string | null;
    readonly active: boolean;
    readonly colorToken: "muted";
    readonly backgroundToken: SidebarBackgroundToken;
    readonly clickAction: Readonly<{
      readonly command: "space.select";
      readonly args: Readonly<{ readonly id: string }>;
    }>;
    readonly clickable: true;
    readonly tooltip: string;
  }

  interface SidebarOtherSpacesSection {
    readonly label: string;
    readonly heading: string;
    readonly count: number;
    readonly totalCount: number;
    readonly visible: boolean;
    readonly expanded: boolean;
    readonly toggleable: boolean;
    readonly arrow: "▸" | "▾";
    readonly colorToken: "muted";
    readonly summary: string;
    readonly items: UnifiedWorkModel["otherSpaces"]["items"];
    readonly rows: readonly SidebarOtherSpaceRow[];
  }

  interface SidebarViewModelInput extends UnifiedModelInput {
    readonly unifiedModel?: UnifiedWorkModel | null;
    readonly query?: string | null;
    readonly focused?: SidebarFocusedContext | null;
    readonly parsedKind?: "loading" | "missing" | "invalid" | "ready" | null;
    readonly parseError?: string | null;
    readonly otherSpacesExpanded?: boolean;
  }

  interface SidebarViewModel {
    readonly locale: UnifiedLocale;
    readonly query: string;
    readonly isFiltered: boolean;
    readonly hcDown: boolean;
    readonly stale: boolean;
    readonly parsedKind: "loading" | "missing" | "invalid" | "ready";
    readonly alerts: readonly SidebarAlert[];
    readonly groups: readonly SidebarGroup[];
    readonly visibleGroups: readonly SidebarGroup[];
    readonly totalCount: number;
    readonly visibleCount: number;
    readonly orderedRows: readonly SidebarWorkRow[];
    readonly activeItemId: string | null;
    readonly emptyKind: SidebarEmptyKind;
    readonly otherSpaces: SidebarOtherSpacesSection;
  }

  function isSidebarMode(
    modProps?: Readonly<Record<string, unknown>> | null,
  ): boolean;

  function normalizeSearchText(value?: string | null): string;

  function matchesSidebarQuery(
    item: Readonly<Record<string, unknown>>,
    query?: string | null,
  ): boolean;

  function matchesOtherSpaceQuery(
    space: Readonly<Record<string, unknown>>,
    query?: string | null,
  ): boolean;

  function resolveWorkItemClickAction(
    item: Readonly<{
      readonly terminalId?: string | null;
      readonly spaceId?: string | null;
    }>,
    options?: Readonly<{ readonly hcDown?: boolean }>,
  ): SidebarClickAction | null;

  function resolveOtherSpaceClickAction(
    space: Readonly<{ readonly id?: string | null }>,
  ): Readonly<{
    readonly command: "space.select";
    readonly args: Readonly<{ readonly id: string }>;
  }> | null;

  function buildSidebarViewModel(
    input?: SidebarViewModelInput,
  ): SidebarViewModel;

  export {
    buildSidebarViewModel,
    isSidebarMode,
    matchesOtherSpaceQuery,
    matchesSidebarQuery,
    normalizeSearchText,
    resolveOtherSpaceClickAction,
    resolveWorkItemClickAction,
  };
  export type {
    SidebarAlert,
    SidebarBackgroundToken,
    SidebarClickAction,
    SidebarColorToken,
    SidebarEmptyKind,
    SidebarFocusedContext,
    SidebarGroup,
    SidebarOtherSpaceRow,
    SidebarOtherSpacesSection,
    SidebarTone,
    SidebarViewModel,
    SidebarViewModelInput,
    SidebarWorkRow,
  };
}

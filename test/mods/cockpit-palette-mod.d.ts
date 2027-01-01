declare module "*/mods/cockpit/views.js" {
  type ThemeMap = Readonly<Record<string, string>>;

  function renderBanners(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      nowMs: number,
      compact: boolean,
      actionNotice: unknown,
      onDismissNotice?: unknown,
      pendingUndo?: unknown,
      onUndoStop?: unknown,
    ]
  ): readonly unknown[];

  function renderLaunchDrawer(
    ...args: readonly [
      theme: ThemeMap,
      drawer: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  function renderArbitrerTab(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  function renderFileTab(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  function renderTicketsTab(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  function renderPrsTab(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export {
    renderArbitrerTab,
    renderBanners,
    renderFileTab,
    renderLaunchDrawer,
    renderPrsTab,
    renderTicketsTab,
  };
}

declare module "*/mods/cockpit/main.js" {
  interface InputStateLike {
    readonly blur: () => void;
    readonly focus: () => void;
    readonly set_value: (nextValue: string) => void;
    readonly value: () => string;
  }

  export default class Cockpit {
    public activityEventFilter: string;
    public activityRepoFilter: string;
    public busyConfig: string | null;
    public drawer: Readonly<Record<string, unknown>> | null;
    public expandedActivityKey: string | null;
    public feedbackDraft: Readonly<Record<string, unknown>> | null;
    public feedbackNoteInput: InputStateLike;
    public feedbackTitleInput: InputStateLike;
    public handle: Readonly<{ readonly focus: () => void }>;
    public lastDraftByFp: Record<string, string>;
    public locale: string;
    public nav: Readonly<{
      readonly activeTab: string;
      readonly secondaryView: string | null;
    }>;
    public parsed: Readonly<{
      readonly kind: string;
      readonly state: unknown;
      readonly error: string | null;
    }>;
    public productConfirm: Readonly<{
      readonly action: string;
      readonly fp: string;
      readonly optionKey?: string | null;
    }> | null;
    public refreshing: boolean;
    public replyInput: InputStateLike;
    public replyingFp: string | null;
    public width: number;
    public closeSecondaryView(cx: unknown): void;
    public hasLayoutNode(node: unknown, id: string): boolean;
    public init(initialProps: unknown, cx: unknown): void;
    public onKeyDown(event: unknown, cx: unknown): void;
    public openSecondaryView(viewId: string, cx: unknown): void;
    public render(cx: unknown): unknown;
    public renderEmptyState(theme: Readonly<Record<string, string>>): unknown;
    public renderHeader(
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
    ): unknown;
    public selectTab(tabId: string, cx: unknown): void;
    public toggleSecondaryView(viewId: string, cx: unknown): void;
  }
}

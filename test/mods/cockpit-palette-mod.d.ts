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
  export default class Cockpit {
    public locale: string;
    public busyConfig: string | null;
    public refreshing: boolean;
    public width: number;
    public nav: Readonly<{
      readonly activeTab: string;
      readonly secondaryView: string | null;
    }>;
    public parsed: Readonly<{
      readonly kind: string;
      readonly state: unknown;
      readonly error: string | null;
    }>;
    public hasLayoutNode(node: unknown, id: string): boolean;
    public renderHeader(
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
    ): unknown;
    public renderEmptyState(theme: Readonly<Record<string, string>>): unknown;
  }
}

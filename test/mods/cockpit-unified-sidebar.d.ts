declare module "*/mods/cockpit/unified-sidebar.js" {
  function renderUnifiedSidebar(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderUnifiedSidebar };
}

declare module "*/mods/cockpit/views-activity.js" {
  function renderActivityView(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderActivityView };
}

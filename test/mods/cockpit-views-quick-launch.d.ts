declare module "*/mods/cockpit/views-quick-launch.js" {
  function renderQuickLaunchView(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      model: Readonly<Record<string, unknown>>,
      uiState: Readonly<Record<string, unknown>>,
      handlers: Readonly<Record<string, unknown>>,
    ]
  ): unknown;

  export { renderQuickLaunchView };
}

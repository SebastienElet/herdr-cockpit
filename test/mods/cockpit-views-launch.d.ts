declare module "*/mods/cockpit/views-launch.js" {
  function renderLaunchTab(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderLaunchTab };
}

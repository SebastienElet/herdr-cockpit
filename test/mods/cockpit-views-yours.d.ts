declare module "*/mods/cockpit/views-yours.js" {
  function renderYoursTab(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderYoursTab };
}

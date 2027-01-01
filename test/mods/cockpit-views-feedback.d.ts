declare module "*/mods/cockpit/views-feedback.js" {
  function renderFeedbackSection(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderFeedbackSection };
}

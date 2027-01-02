declare module "*/mods/cockpit/views-spaces.js" {
  function renderSpacesSidebar(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      vm: unknown,
      ui: Readonly<Record<string, unknown>>,
      handlers: Readonly<Record<string, unknown>>,
    ]
  ): unknown;

  export { renderSpacesSidebar };
}

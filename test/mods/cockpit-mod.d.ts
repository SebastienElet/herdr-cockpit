declare module "*/mods/cockpit/model.js" {
  type StateRecord = Readonly<Record<string, unknown>>;

  const SOURCE_ICONS: Readonly<Record<string, string>>;
  const STALE_MS: number;

  function parseState(text: string | null | undefined): {
    readonly kind: "missing" | "invalid" | "ready";
    readonly state: StateRecord | null;
    readonly error: string | null;
  };

  function applyOptimisticConfig(
    state: StateRecord | null,
    pendingConfig: Readonly<{ key: string; value: unknown }> | null,
  ): StateRecord | null;

  function mergeDeliveryState(
    serverState: string | null | undefined,
    localRecord: Readonly<{ state: string }> | null | undefined,
  ): string;

  function buildPromptPreview(
    templateText: string | null,
    kind: "ticket" | "review" | "fix",
    target: Readonly<Record<string, string | number | undefined>>,
  ): string;

  function buildViewModel(
    state: StateRecord | null,
    liveTerminals: readonly StateRecord[],
    nowMs: number,
  ): StateRecord | null;

  function resolveQueueLaunch(
    vm: StateRecord | null,
    entry: StateRecord,
  ): {
    readonly kind: string;
    readonly target: StateRecord | null;
    readonly blockReason: string | null;
  };

  function pickNextFocusTarget(
    vm: StateRecord | null,
  ): { readonly tab: string } | null;

  function arbitrateBlockReason(
    vm: StateRecord | null,
    repo: string | null,
  ): string | null;

  function pruneFailureInfo(
    item: StateRecord | null | undefined,
  ): { readonly path: string; readonly reason: string } | null;

  function interventionBadgeLabel(
    item: StateRecord | null | undefined,
  ): string | null;

  export {
    SOURCE_ICONS,
    STALE_MS,
    applyOptimisticConfig,
    arbitrateBlockReason,
    buildPromptPreview,
    buildViewModel,
    interventionBadgeLabel,
    mergeDeliveryState,
    parseState,
    pickNextFocusTarget,
    pruneFailureInfo,
    resolveQueueLaunch,
  };
}

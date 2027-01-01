declare module "*/mods/cockpit/model.js" {
  type StateRecord = Readonly<Record<string, unknown>>;

  const SOURCE_ICONS: Readonly<Record<string, string>>;
  const STALE_MS: number;
  const UNDO_WINDOW_MS: number;

  interface PendingStopEntry {
    readonly id: number;
    readonly kind: "close" | "interrupt";
    readonly terminalId: string;
    readonly fingerprint: string;
    readonly runId: string | null;
    readonly workId: string | null;
    readonly targetLabel: string | null;
    readonly status: "staging" | "pending" | "undoing" | "finalizing";
    readonly staged: Readonly<{
      readonly run_id: string | null;
      readonly previous_state: string | null;
      readonly state: string | null;
    }> | null;
    readonly startedAt: number;
    readonly expiresAt: number;
  }

  function buildPendingStopEntry(
    input: Readonly<{
      readonly id: number;
      readonly kind: "close" | "interrupt";
      readonly terminalId: string;
      readonly fingerprint: string;
      readonly state: StateRecord | null;
      readonly nowMs: number;
    }>,
  ): PendingStopEntry;

  function formatUndoBannerMessage(
    pendingUndo: Readonly<{
      readonly targetLabel?: string | null;
    }> | null,
  ): string;

  function applyPendingStops(
    state: StateRecord | null,
    entries: readonly (PendingStopEntry | null | undefined)[],
  ): StateRecord | null;

  function shouldRestoreOnUndo(
    staged:
      | Readonly<{
          readonly run_id?: string | null;
          readonly previous_state?: string | null;
          readonly state?: string | null;
        }>
      | null
      | undefined,
  ): boolean;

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
    UNDO_WINDOW_MS,
    applyOptimisticConfig,
    applyPendingStops,
    arbitrateBlockReason,
    buildPendingStopEntry,
    buildPromptPreview,
    buildViewModel,
    formatUndoBannerMessage,
    interventionBadgeLabel,
    mergeDeliveryState,
    parseState,
    pickNextFocusTarget,
    pruneFailureInfo,
    resolveQueueLaunch,
    shouldRestoreOnUndo,
  };
}

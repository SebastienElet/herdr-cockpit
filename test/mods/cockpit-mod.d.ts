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
    locale?: string | null,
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

  function formatAge(
    iso: string | null | undefined,
    nowMs: number,
    locale?: string | null,
  ): string;

  function prFixReasons(
    pr: StateRecord | null | undefined,
    locale?: string | null,
  ): readonly string[];

  function defaultProductConfirmNote(
    ...args: readonly [
      item: StateRecord | null | undefined,
      action: string,
      optionKey: string | null,
      locale?: string | null,
    ]
  ): string;

  function parseState(
    text: string | null | undefined,
    locale?: string | null,
  ): {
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
    ...args: readonly [
      state: StateRecord | null,
      liveTerminals: readonly StateRecord[],
      nowMs: number,
      localDeliveries?: Readonly<Record<string, unknown>>,
      locale?: string | null,
    ]
  ): StateRecord | null;

  function resolveQueueLaunch(
    vm: StateRecord | null,
    entry: StateRecord,
    locale?: string | null,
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
    locale?: string | null,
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
    defaultProductConfirmNote,
    formatAge,
    formatUndoBannerMessage,
    interventionBadgeLabel,
    mergeDeliveryState,
    parseState,
    pickNextFocusTarget,
    prFixReasons,
    pruneFailureInfo,
    resolveQueueLaunch,
    shouldRestoreOnUndo,
  };
}

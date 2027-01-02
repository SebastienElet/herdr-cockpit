declare module "*/mods/cockpit/model.js" {
  type StateRecord = Readonly<Record<string, unknown>>;

  const DEFAULT_FOLDED_SECTIONS: readonly string[];
  const LAUNCH_TRIAGE_SECTION_ID: string;
  const SOURCE_ICONS: Readonly<Record<string, string>>;
  const STALE_MS: number;
  const TRIAGE_OPTIMISTIC_TTL_MS: number;
  const TRIAGE_VISIBLE_LIMIT: number;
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

  interface LaunchDrawerState {
    readonly actionKey: string;
    readonly branch?: string | null | undefined;
    readonly kind: "ticket" | "review" | "fix";
    readonly modeLabel?: string | null | undefined;
    readonly preview: string | null;
    readonly previewError: string | null;
    readonly previewStatus: "loading" | "ready" | "fallback";
    readonly promptExpanded: boolean;
    readonly promptPath: string;
    readonly repo: string;
    readonly target: Readonly<Record<string, string | number | undefined>>;
    readonly template: string;
    readonly title: string;
    readonly typeLabel?: string | null | undefined;
    readonly workId: string;
  }

  interface PromptPreviewPayload {
    readonly branch: string | null;
    readonly entrySkill: string | null;
    readonly prompt: string;
    readonly sourcePath: string | null;
  }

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

  function templateDisplayName(template: string | null | undefined): string;

  function launchConfirmLabel(
    template: string | null | undefined,
    busy?: boolean,
    locale?: string | null,
  ): string;

  function promptPreviewFallbackLabel(locale?: string | null): string;

  function createLaunchDrawer(
    spec: Readonly<Record<string, unknown>>,
    defaultPromptPath: string,
  ): LaunchDrawerState;

  function promptPreviewArgs(
    spec: Readonly<{
      kind?: string | undefined;
      workId?: string | undefined;
      branch?: string | undefined;
    }>,
  ): readonly string[] | null;

  function parsePromptPreviewOutput(
    stdout: string | null | undefined,
  ): PromptPreviewPayload | null;

  function applyPromptPreviewResult(
    drawer: LaunchDrawerState,
    result: PromptPreviewPayload,
  ): LaunchDrawerState;

  function applyPromptPreviewFallback(
    drawer: LaunchDrawerState,
    fallbackText: string | null,
    errorMessage?: string | null,
  ): LaunchDrawerState;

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

  interface QueueEntryDisplay {
    readonly autoReady: boolean;
    readonly blocked: boolean;
    readonly blockedAttention: boolean;
    readonly kindLabel: string;
    readonly manualReason: string | null;
    readonly modeLabel: string;
    readonly subtitle: string;
    readonly tooltip: string;
  }

  function resolveQueueLaunch(
    vm: StateRecord | null,
    entry: StateRecord,
    locale?: string | null,
  ): {
    readonly kind: string | null;
    readonly target: StateRecord | null;
    readonly blockAttention?: boolean;
    readonly blockCode?: string | null;
    readonly blockReason: string | null;
  };

  function queueFixHasCodexFindings(
    state: StateRecord | null | undefined,
    entry: StateRecord | null | undefined,
  ): boolean;

  function isCodexOnlyFix(
    state: StateRecord | null | undefined,
    entry: StateRecord | null | undefined,
  ): boolean;

  function queueEntryKindLabel(
    state: StateRecord | null | undefined,
    entry: StateRecord | null | undefined,
    locale?: string | null,
  ): string;

  function isQueueEntryAutoAllowed(
    state: StateRecord | null | undefined,
    entry: StateRecord | null | undefined,
  ): boolean;

  function launchManualReason(
    state: StateRecord | null | undefined,
    spec: Readonly<{
      readonly kind: string | null | undefined;
      readonly repo: string | null | undefined;
      readonly typeCode?: string | null | undefined;
    }>,
    locale?: string | null,
  ): string | null;

  function queueManualReason(
    state: StateRecord | null | undefined,
    entry: StateRecord | null | undefined,
    locale?: string | null,
  ): string | null;

  function describeQueueEntry(
    ...args: readonly [
      vm: StateRecord | null | undefined,
      entry: StateRecord | null | undefined,
      resolved:
        | Readonly<{
            readonly blockAttention?: boolean | undefined;
            readonly blockReason?: string | null | undefined;
          }>
        | null
        | undefined,
      busyConfig?: string | null,
      locale?: string | null,
    ]
  ): QueueEntryDisplay;

  function pickNextFocusTarget(vm: StateRecord | null):
    | {
        readonly kind: "tab";
        readonly tab: string;
      }
    | {
        readonly kind: "terminal";
        readonly tab: string;
        readonly terminal: string;
      }
    | null;

  function arbitrateBlockReason(
    vm: StateRecord | null,
    repo: string | null,
    locale?: string | null,
  ): string | null;

  function pruneFailureInfo(
    item: StateRecord | null | undefined,
  ): { readonly path: string; readonly reason: string } | null;

  interface AgentOption {
    readonly key?: string | undefined;
    readonly label: string;
    readonly value: string;
  }

  function agentInterventionOptions(
    item: StateRecord | null | undefined,
  ): readonly AgentOption[];

  function agentInterventionMeta(
    item: StateRecord | null | undefined,
    locale?: string | null,
  ): readonly string[];

  function agentOptionAnswer(option: AgentOption | null | undefined): string;

  function agentQuestionText(item: StateRecord | null | undefined): string;

  function formatAgentInterventionTitle(
    item: StateRecord | null | undefined,
    workKey?: string | null,
  ): string;

  function interventionBadgeLabel(item?: StateRecord | null): string | null;

  function triageActionArgs(
    action: string,
    item: StateRecord | null | undefined,
  ): readonly string[] | null;

  function triageActionBlockReason(
    item: StateRecord | null | undefined,
    busyAction: string | null | undefined,
    locale?: string | null,
  ): string | null;

  interface TriageErrorInfo {
    readonly level: "error" | "warn";
    readonly message: string;
  }

  function formatTriageError(
    result:
      | Readonly<{
          readonly code?: number | null | undefined;
          readonly stderr?: string | null | undefined;
          readonly stdout?: string | null | undefined;
        }>
      | null
      | undefined,
    locale?: string | null,
  ): TriageErrorInfo;

  function applyResolvedTriage(
    state: StateRecord | null,
    resolvedTriage: Readonly<Record<string, number>> | null | undefined,
    nowMs: number,
  ): StateRecord | null;

  function pruneResolvedTriage(
    state: StateRecord | null,
    resolvedTriage: Readonly<Record<string, number>> | null | undefined,
    nowMs: number,
  ): Record<string, number>;

  interface VisibleTriageSelection {
    readonly items: readonly StateRecord[];
    readonly matchedCount: number;
    readonly query: string;
    readonly totalCount: number;
  }

  function selectVisibleTriageItems(
    items: readonly StateRecord[] | null | undefined,
    query?: string | null,
    limit?: number,
  ): VisibleTriageSelection;

  function buildTriageGithubUrl(
    items: readonly StateRecord[] | null | undefined,
  ): string | null;

  function pruneTriageErrors(
    state: StateRecord | null,
    triageErrors: Readonly<Record<string, TriageErrorInfo>> | null | undefined,
  ): Record<string, TriageErrorInfo>;

  interface DraftBaseline {
    readonly fp: string;
    readonly value: string;
  }

  function hasInterventionDraft(
    drafts: Readonly<Record<string, string>> | null | undefined,
    fp: string | null | undefined,
  ): boolean;

  function setInterventionDraft(
    drafts: Readonly<Record<string, string>> | null | undefined,
    fp: string | null | undefined,
    value: string | null | undefined,
  ): Record<string, string>;

  function clearInterventionDraft(
    drafts: Readonly<Record<string, string>> | null | undefined,
    fp: string | null | undefined,
  ): Record<string, string>;

  function resolveInterventionDraft(
    drafts: Readonly<Record<string, string>> | null | undefined,
    fp: string | null | undefined,
    fallback?: string | null,
  ): {
    readonly value: string;
    readonly fromDraft: boolean;
  };

  function syncInterventionDraft(
    input: Readonly<{
      readonly drafts: Readonly<Record<string, string>> | null | undefined;
      readonly fp: string | null | undefined;
      readonly value: string | null | undefined;
      readonly baseline?: DraftBaseline | null;
    }>,
  ): {
    readonly drafts: Record<string, string>;
    readonly baseline: DraftBaseline | null;
  };

  function isActiveInterventionFingerprint(
    state: StateRecord | null,
    fp: string | null | undefined,
  ): boolean;

  function pruneInterventionDrafts(
    state: StateRecord | null,
    drafts: Readonly<Record<string, string>> | null | undefined,
  ): Record<string, string>;

  export {
    DEFAULT_FOLDED_SECTIONS,
    LAUNCH_TRIAGE_SECTION_ID,
    SOURCE_ICONS,
    STALE_MS,
    TRIAGE_OPTIMISTIC_TTL_MS,
    TRIAGE_VISIBLE_LIMIT,
    UNDO_WINDOW_MS,
    agentInterventionMeta,
    agentInterventionOptions,
    agentOptionAnswer,
    agentQuestionText,
    applyOptimisticConfig,
    applyPendingStops,
    applyPromptPreviewFallback,
    applyPromptPreviewResult,
    applyResolvedTriage,
    arbitrateBlockReason,
    buildPendingStopEntry,
    buildPromptPreview,
    buildTriageGithubUrl,
    buildViewModel,
    clearInterventionDraft,
    createLaunchDrawer,
    defaultProductConfirmNote,
    describeQueueEntry,
    formatAge,
    formatAgentInterventionTitle,
    formatTriageError,
    formatUndoBannerMessage,
    hasInterventionDraft,
    interventionBadgeLabel,
    isActiveInterventionFingerprint,
    isCodexOnlyFix,
    isQueueEntryAutoAllowed,
    launchConfirmLabel,
    launchManualReason,
    mergeDeliveryState,
    parsePromptPreviewOutput,
    parseState,
    pickNextFocusTarget,
    prFixReasons,
    promptPreviewArgs,
    promptPreviewFallbackLabel,
    pruneFailureInfo,
    pruneInterventionDrafts,
    pruneResolvedTriage,
    pruneTriageErrors,
    queueEntryKindLabel,
    queueFixHasCodexFindings,
    queueManualReason,
    resolveInterventionDraft,
    resolveQueueLaunch,
    selectVisibleTriageItems,
    setInterventionDraft,
    shouldRestoreOnUndo,
    syncInterventionDraft,
    templateDisplayName,
    triageActionArgs,
    triageActionBlockReason,
  };
}

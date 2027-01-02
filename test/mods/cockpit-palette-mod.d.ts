declare module "*/mods/cockpit/views.js" {
  type ThemeMap = Readonly<Record<string, string>>;

  function renderBanners(
    ...args: readonly [
      theme: ThemeMap,
      viewModel: unknown,
      nowMs: number,
      compact: boolean,
      actionNotice: unknown,
      onDismissNotice?: unknown,
      pendingUndo?: unknown,
      onUndoStop?: unknown,
    ]
  ): readonly unknown[];

  function renderLaunchDrawer(
    ...args: readonly [
      theme: ThemeMap,
      drawer: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export { renderBanners, renderLaunchDrawer };
}

declare module "*/mods/cockpit/main.js" {
  interface InputStateLike {
    readonly blur: () => void;
    readonly focus: () => void;
    readonly set_value: (nextValue: string) => void;
    readonly value: () => string;
  }

  export default class Cockpit {
    public activityEventFilter: string;
    public activityRepoFilter: string;
    public busyAction: string | null;
    public busyConfig: string | null;
    public closed: boolean;
    public drawer: Readonly<Record<string, unknown>> | null;
    public expandedActivityKey: string | null;
    public feedbackDraft: Readonly<Record<string, unknown>> | null;
    public feedbackNoteInput: InputStateLike;
    public feedbackPreview: Readonly<{
      readonly error?: string;
      readonly inputKey: string;
      readonly preview?: Readonly<{
        readonly body: string;
        readonly originRedacted: boolean;
        readonly previewHash: string;
        readonly targetPublic: boolean;
        readonly targetRepo: string;
        readonly title: string;
      }>;
      readonly reqId: number;
      readonly status: "loading" | "ready" | "error";
    }> | null;
    public feedbackPreviewReqSeq: number;
    public feedbackTargetPicker: Readonly<{
      readonly candidate?: unknown;
      readonly fingerprint: string;
    }> | null;
    public feedbackTitleInput: InputStateLike;
    public finalizingStops: unknown[];
    public handle: Readonly<{ readonly focus: () => void }>;
    public lastCreatedFeedback: Readonly<{
      readonly issueUrl: string;
      readonly targetRepo: string;
      readonly title: string;
    }> | null;
    public lastDraftByFp: Record<string, string>;
    public localDeliveries: Record<string, unknown>;
    public locale: string;
    public nav: Readonly<{
      readonly activeTab: string;
      readonly secondaryView: string | null;
    }>;
    public parsed: Readonly<{
      readonly kind: string;
      readonly state: unknown;
      readonly error: string | null;
    }>;
    public pendingConfig: Readonly<Record<string, unknown>> | null;
    public pendingUndo: Readonly<Record<string, unknown>> | null;
    public productConfirm: Readonly<{
      readonly action: string;
      readonly fp: string;
      readonly optionKey?: string | null;
    }> | null;
    public qlAgent: string;
    public qlBranchInput: InputStateLike;
    public qlBusy: boolean;
    public qlError: string | null;
    public qlInitialTarget: Readonly<Record<string, unknown>> | null;
    public qlMode: string;
    public qlProjectSearchInput: InputStateLike;
    public qlPromptInput: InputStateLike;
    public qlSelectedProjectId: string | null;
    public qlUserSelectedProject: boolean;
    public quickLaunchMode: boolean;
    public refreshing: boolean;
    public replyInput: InputStateLike;
    public replyingFp: string | null;
    public resolvedTriage: Record<string, unknown>;
    public stateDir: string;
    public stateFile: string;
    public triageErrors: Record<string, unknown>;
    public triageSearchFocused: boolean;
    public triageSearchInput: InputStateLike;
    public width: number;
    public cancelFeedbackTargetPicker(cx: unknown): void;
    public chooseFeedbackTargetAndNote(
      candidate: unknown,
      targetRepo: string,
      cx: unknown,
    ): void;
    public closeSecondaryView(cx: unknown): void;
    public currentQuickLaunchProjects(): readonly Readonly<{
      readonly id: string;
    }>[];
    public dismissFeedbackCandidate(candidate: unknown, cx: unknown): void;
    public init(initialProps: unknown, cx: unknown): void;
    public noteFeedbackCandidate(candidate: unknown, cx: unknown): void;
    public onKeyDown(event: unknown, cx: unknown): void;
    public openFeedbackForIntervention(item: unknown, cx: unknown): void;
    public openQuickLaunch(target?: unknown): void;
    public openSecondaryView(viewId: string, cx: unknown): void;
    public render(cx: unknown): unknown;
    public renderEmptyState(theme: Readonly<Record<string, string>>): unknown;
    public renderFooter(
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      nowMs?: number,
    ): unknown;
    public renderQuickLaunch(theme: Readonly<Record<string, string>>): unknown;
    public renderTabs(
      theme: Readonly<Record<string, string>>,
      nowMs?: number,
    ): unknown;
    public resolveSelectedQuickLaunchProject(
      filteredProjects: readonly Readonly<{ readonly id: string }>[],
    ): Readonly<{ readonly id: string }> | null;
    public selectTab(tabId: string, cx: unknown): void;
    public submitFeedbackCreate(cx: unknown): void;
    public submitQuickLaunch(cx: unknown): void;
    public toggleSecondaryView(viewId: string, cx: unknown): void;
    public openSidebarPreview(): void;
  }
}

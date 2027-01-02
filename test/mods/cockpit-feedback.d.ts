declare module "*/mods/cockpit/feedback-model.js" {
  type RecordLike = Readonly<Record<string, unknown>>;

  interface FeedbackTargets {
    readonly cockpit_repo: string;
    readonly harness_repo: string | null;
  }

  interface FeedbackCandidate {
    readonly cockpit_version: string;
    readonly count: number;
    readonly fingerprint: string;
    readonly harness_fingerprint: string | null;
    readonly last_observed_at: string;
    readonly mergedFingerprints?: readonly string[];
    readonly motif: string;
    readonly reason: string;
    readonly repo: string | null;
    readonly run_id: string | null;
    readonly sha?: string | null;
    readonly suggested_target: "cockpit" | "harness";
    readonly title: string;
    readonly url?: string | null;
    readonly work_id: string | null;
  }

  interface FeedbackViewModel {
    readonly candidates: readonly FeedbackCandidate[];
    readonly cockpit_version: string | null;
    readonly harness_fingerprint: string | null;
    readonly mode: "manual" | "auto";
    readonly targets: FeedbackTargets;
  }

  interface FeedbackSentence {
    readonly fullText: string;
    readonly linkLabel: string;
    readonly linkUrl: string | null;
    readonly prefix: string;
    readonly suffix: string;
  }

  interface ConfiguredFeedbackTarget {
    readonly repo: string;
    readonly target: "cockpit" | "harness";
  }

  interface FeedbackTargetOption {
    readonly available: boolean;
    readonly id: "cockpit" | "harness";
    readonly isPublic: boolean;
    readonly repo: string | null;
  }

  interface FeedbackDraft {
    readonly cockpitVersion: string | null;
    readonly count: number;
    readonly fingerprint: string;
    readonly harnessFingerprint: string | null;
    readonly initialTitle: string;
    readonly key: string;
    readonly motif: string;
    readonly reason: string | null;
    readonly repo: string | null;
    readonly runId: string | null;
    readonly sha?: string | null;
    readonly suggestedTarget: "cockpit" | "harness";
    readonly target: "cockpit" | "harness" | null;
    readonly url?: string | null;
    readonly workId: string | null;
  }

  interface FeedbackPreview {
    readonly body: string;
    readonly originRedacted: boolean;
    readonly previewHash: string;
    readonly targetPublic: boolean;
    readonly targetRepo: string;
    readonly title: string;
  }

  interface CreatedFeedbackReceipt {
    readonly fingerprint: string;
    readonly issueUrl: string;
    readonly targetRepo: string;
    readonly title: string;
  }

  const DEFAULT_COCKPIT_FEEDBACK_REPO: string;

  function buildFeedbackViewModel(
    state: RecordLike | null | undefined,
  ): FeedbackViewModel;

  function shortHarnessFingerprint(
    fingerprint: string | null | undefined,
  ): string | null;

  function feedbackTargetsForDraft(
    draft: FeedbackDraft | null | undefined,
    feedbackVm: FeedbackViewModel | null | undefined,
    state: RecordLike | null | undefined,
  ): readonly FeedbackTargetOption[];

  function resolveInitialFeedbackTarget(
    ...args: readonly [
      suggestedTarget: "cockpit" | "harness",
      draft: Readonly<{ repo?: string | null }>,
      feedbackVm: FeedbackViewModel | null | undefined,
      state: RecordLike | null | undefined,
    ]
  ): "cockpit" | "harness" | null;

  function createFeedbackDraftFromCandidate(
    candidate: FeedbackCandidate,
    vm: RecordLike | null | undefined,
  ): FeedbackDraft;

  function createFeedbackDraftFromIntervention(
    item: RecordLike,
    vm: RecordLike | null | undefined,
  ): FeedbackDraft;

  function feedbackPreviewInputKey(
    draft: FeedbackDraft | null | undefined,
    title: string,
    note?: string,
  ): string;

  function buildFeedbackPreviewArgs(
    draft: FeedbackDraft | null | undefined,
    title: string,
    note?: string,
  ): readonly string[] | null;

  function parseFeedbackPreviewOutput(
    stdout: string | null | undefined,
  ): FeedbackPreview | null;

  function buildFeedbackCreateArgs(
    ...args: readonly [
      draft: FeedbackDraft | null | undefined,
      title: string,
      note?: string,
      previewHash?: string | null,
    ]
  ): readonly string[] | null;

  function buildFeedbackDismissArgs(
    candidate: FeedbackCandidate | null | undefined,
  ): readonly string[] | null;

  function parseFeedbackCreateOutput(
    stdout: string | null | undefined,
  ): CreatedFeedbackReceipt | null;

  function formatFeedbackCandidateSentence(
    candidate: FeedbackCandidate | null | undefined,
    state: RecordLike | null | undefined,
    locale?: string,
  ): FeedbackSentence;

  function resolveConfiguredFeedbackTarget(
    candidate: FeedbackCandidate | null | undefined,
    feedbackVm: FeedbackViewModel | null | undefined,
  ): ConfiguredFeedbackTarget | null;

  function availableFeedbackTargetRepos(
    candidate: FeedbackCandidate | null | undefined,
    feedbackVm: FeedbackViewModel | null | undefined,
    state: RecordLike | null | undefined,
  ): readonly string[];

  function buildDirectFeedbackCreateArgs(
    candidate: FeedbackCandidate | null | undefined,
    target: "cockpit" | "harness",
  ): readonly string[] | null;

  export type {
    ConfiguredFeedbackTarget,
    CreatedFeedbackReceipt,
    FeedbackCandidate,
    FeedbackDraft,
    FeedbackPreview,
    FeedbackSentence,
    FeedbackTargetOption,
    FeedbackTargets,
    FeedbackViewModel,
  };
  export {
    DEFAULT_COCKPIT_FEEDBACK_REPO,
    availableFeedbackTargetRepos,
    buildDirectFeedbackCreateArgs,
    buildFeedbackCreateArgs,
    buildFeedbackDismissArgs,
    buildFeedbackPreviewArgs,
    buildFeedbackViewModel,
    createFeedbackDraftFromCandidate,
    createFeedbackDraftFromIntervention,
    feedbackPreviewInputKey,
    feedbackTargetsForDraft,
    formatFeedbackCandidateSentence,
    parseFeedbackCreateOutput,
    parseFeedbackPreviewOutput,
    resolveConfiguredFeedbackTarget,
    resolveInitialFeedbackTarget,
    shortHarnessFingerprint,
  };
}

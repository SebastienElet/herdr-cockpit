declare module "*/mods/cockpit/yours-model.js" {
  interface RecommendedOptionInfo {
    readonly fromProposal: boolean;
    readonly key: string;
    readonly label: string;
  }

  interface DecisionPrimaryAction {
    readonly action: string;
    readonly label: string;
    readonly optionKey: string | null;
  }

  interface PruneFailureDisplay {
    readonly headline: string;
    readonly path: string;
    readonly subtitle: string;
  }

  interface QuestionDraftState {
    readonly canSend: boolean;
    readonly draftText: string;
    readonly hasDraft: boolean;
    readonly isReplying: boolean;
    readonly storedDraft: string;
  }

  interface YoursViewModel {
    readonly decisions: readonly unknown[];
    readonly feedbackCandidates: readonly unknown[];
    readonly lostRuns: readonly unknown[];
    readonly questions: readonly unknown[];
    readonly toHandleCount: number;
    readonly toHandleInterventions: readonly unknown[];
    readonly totalCount: number;
    readonly triage: readonly unknown[];
  }

  const YOURS_TRIAGE_SECTION_ID: string;
  const YOURS_FEEDBACK_SECTION_ID: string;

  function isDecisionItem(item: unknown): boolean;
  function isAgentQuestionItem(item: unknown): boolean;
  function getRecommendedDecisionOption(
    item: unknown,
  ): RecommendedOptionInfo | null;
  function formatDecisionSummaryLine(item: unknown, locale?: string): string;
  function decisionPrimaryAction(
    item: unknown,
    locale?: string,
  ): DecisionPrimaryAction;
  function worktreeNameFromPath(rawPath: string | null | undefined): string;
  function formatPruneFailureDisplay(
    item: unknown,
    locale?: string,
  ): PruneFailureDisplay;
  function resolveQuestionDraftState(
    item: unknown,
    ui: unknown,
  ): QuestionDraftState;
  function buildYoursViewModel(viewModel: unknown): YoursViewModel;

  export {
    YOURS_FEEDBACK_SECTION_ID,
    YOURS_TRIAGE_SECTION_ID,
    buildYoursViewModel,
    decisionPrimaryAction,
    formatDecisionSummaryLine,
    formatPruneFailureDisplay,
    getRecommendedDecisionOption,
    isAgentQuestionItem,
    isDecisionItem,
    resolveQuestionDraftState,
    worktreeNameFromPath,
  };
}

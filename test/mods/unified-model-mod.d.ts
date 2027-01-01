declare module "*/mods/cockpit/unified-model.js" {
  type UnifiedLocale = "en" | "fr";
  type UnifiedGroupId = "waiting" | "running" | "done";
  type UnifiedStatusCode =
    | "waiting"
    | "waiting_decision"
    | "waiting_validation"
    | "waiting_lost"
    | "fixing"
    | "running"
    | "stopped"
    | "done";
  type UnifiedWorkKind =
    | "ticket"
    | "pr"
    | "review"
    | "arbitrate"
    | "decision"
    | "intervention"
    | "manual";

  type AnyRecord = Readonly<Record<string, unknown>>;

  interface UnifiedSpaceSummary {
    readonly id: string;
    readonly index: number | null;
    readonly name: string;
    readonly folder: string | null;
    readonly branch: string | null;
    readonly active: boolean;
    readonly machine: string | null;
    readonly status: string | null;
  }

  interface UnifiedAgentSummary {
    readonly address: string;
    readonly status: string | null;
    readonly since: number | null;
    readonly app: string | null;
    readonly programName: string | null;
    readonly title: string | null;
    readonly paneName: string | null;
    readonly space: string | null;
    readonly tab: string | null;
    readonly pane: string | null;
    readonly focused: boolean;
    readonly pinned: boolean;
  }

  interface UnifiedTicketRef {
    readonly work_id: string;
    readonly key: string;
    readonly title: string;
    readonly state: string;
    readonly url: string | null;
    readonly priority: string | null;
  }

  interface UnifiedPrRef {
    readonly work_id: string | null;
    readonly number: number;
    readonly title: string | null;
    readonly url: string | null;
    readonly ci: string | null;
    readonly review: string | null;
    readonly mergeable: string | null;
    readonly unresolved_threads: number | null;
    readonly codex_review: string | null;
    readonly head_ref: string | null;
    readonly head_sha: string | null;
    readonly state: string | null;
  }

  interface UnifiedInterventionRef {
    readonly fingerprint: string;
    readonly category: string;
    readonly origin: string;
    readonly delivery: string;
    readonly title: string;
    readonly terminal_id: string | null;
    readonly observed_at: string | null;
  }

  interface UnifiedWorkItem {
    readonly id: string;
    readonly workIds: readonly string[];
    readonly kind: UnifiedWorkKind;
    readonly tracked: boolean;
    readonly key: string | null;
    readonly title: string;
    readonly rawTitle: string;
    readonly project: string | null;
    readonly repo: string | null;
    readonly worktree: string | null;
    readonly spaceId: string | null;
    readonly space: UnifiedSpaceSummary | null;
    readonly agent: UnifiedAgentSummary | null;
    readonly terminalId: string | null;
    readonly sinceMs: number | null;
    readonly ageMs: number | null;
    readonly ageLabel: string;
    readonly group: UnifiedGroupId;
    readonly groupLabel: string;
    readonly statusCode: UnifiedStatusCode;
    readonly status: string;
    readonly isFixing: boolean;
    readonly liveStatusAvailable: boolean;
    readonly ticket: UnifiedTicketRef | null;
    readonly pr: UnifiedPrRef | null;
    readonly runs: readonly AnyRecord[];
    readonly activeRun: AnyRecord | null;
    readonly interventions: readonly UnifiedInterventionRef[];
  }

  interface UnifiedWorkGroup {
    readonly id: UnifiedGroupId;
    readonly label: string;
    readonly count: number;
    readonly items: readonly UnifiedWorkItem[];
  }

  interface UnifiedWorkModel {
    readonly locale: UnifiedLocale;
    readonly hcDown: boolean;
    readonly stale: boolean;
    readonly items: readonly UnifiedWorkItem[];
    readonly groups: readonly UnifiedWorkGroup[];
    readonly byGroup: Readonly<{
      readonly waiting: readonly UnifiedWorkItem[];
      readonly running: readonly UnifiedWorkItem[];
      readonly done: readonly UnifiedWorkItem[];
    }>;
    readonly counts: Readonly<{
      readonly waiting: number;
      readonly running: number;
      readonly done: number;
      readonly total: number;
      readonly otherSpaces: number;
    }>;
    readonly otherSpaces: Readonly<{
      readonly label: string;
      readonly count: number;
      readonly summary: string;
      readonly items: readonly UnifiedSpaceSummary[];
    }>;
  }

  interface UnifiedPendingStopInput {
    readonly id?: number;
    readonly kind?: string;
    readonly terminalId?: string | null;
    readonly fingerprint?: string | null;
    readonly runId?: string | null;
    readonly workId?: string | null;
    readonly status?: string;
    readonly staged?: Readonly<{
      readonly run_id?: string | null;
      readonly previous_state?: string | null;
      readonly state?: string | null;
    }> | null;
  }

  interface UnifiedModelInput {
    readonly state?: AnyRecord | null;
    readonly spaces?: readonly AnyRecord[] | null;
    readonly agents?: readonly AnyRecord[] | null;
    readonly terminals?: readonly AnyRecord[] | null;
    readonly pendingStops?: readonly (UnifiedPendingStopInput | null)[] | null;
    readonly localDeliveries?: Readonly<
      Record<string, Readonly<{ state: string }>>
    > | null;
    readonly nowMs?: number | null;
    readonly locale?: string | null;
    readonly hcAvailable?: boolean | null;
  }

  const UNIFIED_GROUP_ORDER: readonly UnifiedGroupId[];

  function resolveUnifiedLocale(locale?: string | null): UnifiedLocale;

  function formatUnifiedAge(
    ageMs: number | null | undefined,
    locale?: string | null,
  ): string;

  function formatOtherSpacesSummary(
    spaces: readonly Readonly<{ name?: string | null }>[],
    maxVisible?: number,
  ): string;

  function buildUnifiedWorkModel(input?: UnifiedModelInput): UnifiedWorkModel;

  export {
    UNIFIED_GROUP_ORDER,
    buildUnifiedWorkModel,
    formatOtherSpacesSummary,
    formatUnifiedAge,
    resolveUnifiedLocale,
  };
  export type {
    UnifiedAgentSummary,
    UnifiedGroupId,
    UnifiedInterventionRef,
    UnifiedLocale,
    UnifiedModelInput,
    UnifiedPendingStopInput,
    UnifiedPrRef,
    UnifiedSpaceSummary,
    UnifiedStatusCode,
    UnifiedTicketRef,
    UnifiedWorkGroup,
    UnifiedWorkItem,
    UnifiedWorkKind,
    UnifiedWorkModel,
  };
}

declare module "*/mods/cockpit/launch-model.js" {
  type StateRecord = Readonly<Record<string, unknown>>;

  const LAUNCH_TRIAGE_SECTION_ID: string;

  interface LaunchItemMeta {
    readonly autoEligible: boolean;
    readonly manualReason: string | null;
    readonly mode: "auto" | "manual" | "paused";
    readonly modeLabel: string;
    readonly statusTooltip: string;
    readonly typeCode:
      | "ticket"
      | "review"
      | "conflict_fix"
      | "codex_fix"
      | "fix";
    readonly typeLabel: string;
  }

  interface LaunchTabItem {
    readonly actionKey: string;
    readonly autoEligible: boolean;
    readonly autoReady: boolean;
    readonly blockAttention: boolean;
    readonly blockCode: string | null;
    readonly blockReason: string | null;
    readonly blockedByCapacity: boolean;
    readonly branch: string | null;
    readonly id: string;
    readonly key: string;
    readonly kind: "ticket" | "review" | "fix";
    readonly manualReason: string | null;
    readonly mode: "auto" | "manual" | "paused";
    readonly modeLabel: string;
    readonly pinned: boolean;
    readonly repo: string;
    readonly rowError: string | null;
    readonly shortRepo: string;
    readonly statusTooltip: string;
    readonly subtitle: string;
    readonly subtitleParts: readonly string[];
    readonly target: StateRecord | null;
    readonly targetKind:
      | "ticket"
      | "review"
      | "pr"
      | "ticket_pr"
      | "queue_entry";
    readonly title: string;
    readonly typeCode:
      | "ticket"
      | "review"
      | "conflict_fix"
      | "codex_fix"
      | "fix";
    readonly typeLabel: string;
    readonly url: string | null;
    readonly workId: string;
  }

  interface CapacityBannerLimit {
    readonly active: number;
    readonly kind: "global" | "repo";
    readonly maxActive: number;
    readonly repo?: string | undefined;
    readonly shortRepo?: string | undefined;
    readonly text: string;
  }

  interface CapacityBanner {
    readonly kind: "global" | "repos";
    readonly limits: readonly CapacityBannerLimit[];
    readonly text: string;
  }

  interface LaunchTabModel {
    readonly capacityBanner: CapacityBanner | null;
    readonly items: readonly LaunchTabItem[];
    readonly triage: readonly StateRecord[];
  }

  function isCapacityBlockCode(code: string | null | undefined): boolean;

  function launchItemMeta(
    state: StateRecord | null | undefined,
    spec: Readonly<{
      readonly kind: "ticket" | "review" | "fix";
      readonly repo: string;
      readonly pr?: StateRecord | null | undefined;
    }>,
    locale?: string | null,
  ): LaunchItemMeta;

  function buildCapacityBanner(
    vm: StateRecord | null | undefined,
    items: readonly LaunchTabItem[],
    locale?: string | null,
  ): CapacityBanner | null;

  function buildLaunchTabModel(
    vm: StateRecord | null | undefined,
    locale?: string | null,
    busyConfig?: string | null,
  ): LaunchTabModel;

  export {
    LAUNCH_TRIAGE_SECTION_ID,
    buildCapacityBanner,
    buildLaunchTabModel,
    isCapacityBlockCode,
    launchItemMeta,
  };
}

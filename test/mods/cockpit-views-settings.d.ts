declare module "*/mods/cockpit/views-settings.js" {
  interface SettingsToggleModel {
    readonly configKey: string;
    readonly disabled: boolean;
    readonly enabled: boolean;
    readonly field:
      | "auto_tickets"
      | "auto_review"
      | "auto_rebase"
      | "auto_merge";
    readonly id: string;
    readonly label: string;
    readonly locked: boolean;
    readonly nextValue: boolean;
    readonly pending: boolean;
    readonly tooltip: string;
  }

  interface SettingsRepoModel {
    readonly active: number;
    readonly badges: readonly string[];
    readonly maxActive: number;
    readonly repo: string;
    readonly shortName: string;
    readonly toggles: readonly SettingsToggleModel[];
  }

  interface SettingsFeedbackTargetModel {
    readonly configured: boolean;
    readonly label: string;
    readonly tooltip: string;
    readonly value: string;
  }

  interface SettingsFeedbackModeOption {
    readonly active: boolean;
    readonly id: string;
    readonly label: string;
    readonly tooltip: string;
    readonly value: "manual" | "auto";
  }

  interface SettingsModel {
    readonly busyCfg: boolean;
    readonly feedback: Readonly<{
      readonly cockpit: SettingsFeedbackTargetModel;
      readonly harness: SettingsFeedbackTargetModel;
      readonly mode: Readonly<{
        readonly busy: boolean;
        readonly current: "manual" | "auto";
        readonly label: string;
        readonly options: readonly SettingsFeedbackModeOption[];
        readonly pending: boolean;
      }>;
    }>;
    readonly general: Readonly<{
      readonly automation: Readonly<{
        readonly busy: boolean;
        readonly label: string;
        readonly nextPaused: boolean;
        readonly paused: boolean;
        readonly pending: boolean;
        readonly rowLabel: string;
        readonly tooltip: string;
      }>;
      readonly capacity: Readonly<{
        readonly active: number;
        readonly busy: boolean;
        readonly label: string;
        readonly maxActive: number;
        readonly rowLabel: string;
      }>;
    }>;
    readonly locale: string;
    readonly repos: readonly SettingsRepoModel[];
  }

  function buildSettingsModel(
    viewModel: unknown,
    uiState?: unknown,
  ): SettingsModel;

  function renderSettingsView(
    ...args: readonly [
      theme: Readonly<Record<string, string>>,
      viewModel: unknown,
      uiState: unknown,
      handlers: unknown,
    ]
  ): unknown;

  export type {
    SettingsFeedbackTargetModel,
    SettingsModel,
    SettingsRepoModel,
    SettingsToggleModel,
  };
  export { buildSettingsModel, renderSettingsView };
}

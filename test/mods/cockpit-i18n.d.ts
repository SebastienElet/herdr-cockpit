declare module "*/mods/cockpit/i18n.js" {
  type Locale = "en" | "fr";

  interface ExecResultLike {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }

  interface TabEntry {
    readonly id: string;
    readonly label: string;
  }

  interface CategoryMetaEntry {
    readonly id: string;
    readonly label: string;
    readonly actionable: boolean;
  }

  const DEFAULT_LOCALE: Locale;
  const SUPPORTED_LOCALES: readonly Locale[];

  function normalizeLocale(raw?: string | null): Locale;

  function detectRuntimeLocale(
    getIntlLocale?: (() => string | null | undefined) | null,
  ): Locale;

  function parseAppleLanguages(raw?: string | null): string | null;

  function detectMacOsLocale(
    execFn?:
      | ((
          command: string,
          args: readonly string[],
          options?: Readonly<{ timeout?: number }>,
        ) => Promise<ExecResultLike>)
      | null,
    getIntlLocale?: (() => string | null | undefined) | null,
  ): Promise<Locale>;

  function msg(
    locale: string | null | undefined,
    key: string,
    params?: Readonly<Record<string, string | number>> | null,
  ): string;

  function getTabs(locale?: string | null): readonly TabEntry[];

  function getCategoryMeta(
    locale?: string | null,
  ): Readonly<Record<string, CategoryMetaEntry>>;

  function formatQueueWait(
    entry: Readonly<Record<string, unknown>> | null | undefined,
    locale?: string | null,
  ): string;

  function formatInterventionSummary(
    item: Readonly<Record<string, unknown>> | null | undefined,
    locale?: string | null,
  ): { readonly title: string; readonly body: string };

  interface ActionErrorResult {
    readonly level: "error" | "warn";
    readonly message: string;
    readonly detail: string | null;
  }

  interface EmptyStateCopy {
    readonly title: string;
    readonly body: string;
    readonly actionLabel: string;
  }

  function actionFromCommand(
    cmd: string | null | undefined,
    args?: readonly string[] | null,
  ): string;

  function formatDeliveryStatus(
    state: string | null | undefined,
    locale?: string | null,
  ): string | null;

  function formatEmptyState(
    parsed:
      | Readonly<{
          readonly kind?: string | null | undefined;
          readonly error?: string | null | undefined;
          readonly state?: unknown;
        }>
      | null
      | undefined,
    locale?: string | null,
    refreshing?: boolean,
  ): EmptyStateCopy;

  function formatActionError(
    action: string | null | undefined,
    result:
      | Readonly<{
          readonly code?: number | null | undefined;
          readonly stderr?: string | null | undefined;
          readonly stdout?: string | null | undefined;
          readonly error?: unknown;
        }>
      | null
      | undefined,
    locale?: string | null,
  ): ActionErrorResult;

  function formatFullAutoBlockers(
    arbitrator: Readonly<Record<string, unknown>> | null | undefined,
    locale?: string | null,
  ): readonly string[];

  export {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    actionFromCommand,
    detectMacOsLocale,
    detectRuntimeLocale,
    formatActionError,
    formatDeliveryStatus,
    formatEmptyState,
    formatFullAutoBlockers,
    formatInterventionSummary,
    formatQueueWait,
    getCategoryMeta,
    getTabs,
    msg,
    normalizeLocale,
    parseAppleLanguages,
  };
}

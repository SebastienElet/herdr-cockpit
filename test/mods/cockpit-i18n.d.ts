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

  function formatFullAutoBlockers(
    arbitrator: Readonly<Record<string, unknown>> | null | undefined,
    locale?: string | null,
  ): readonly string[];

  export {
    DEFAULT_LOCALE,
    SUPPORTED_LOCALES,
    detectMacOsLocale,
    detectRuntimeLocale,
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

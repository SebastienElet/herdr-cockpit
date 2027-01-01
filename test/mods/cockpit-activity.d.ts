declare module "*/mods/cockpit/activity-model.js" {
  interface ActivityEntryLike {
    readonly at: string;
    readonly branch?: string | undefined;
    readonly detail?: string | undefined;
    readonly event: string;
    readonly kind?: string | undefined;
    readonly reason: string;
    readonly repo: string;
    readonly run_id: string | null;
    readonly sha?: string | undefined;
    readonly work_id: string;
  }

  const ACTIVITY_EVENTS: readonly string[];

  function activityRowKey(entry: ActivityEntryLike, index: number): string;

  function activityReposFrom(
    entries: readonly ActivityEntryLike[],
    activeRepo?: string | null,
  ): readonly string[];

  function filterActivityEntries(
    entries: readonly ActivityEntryLike[],
    filters: Readonly<{
      readonly repo?: string | null;
      readonly event?: string | null;
    }>,
  ): readonly ActivityEntryLike[];

  function countActivityLast24h(
    entries: readonly ActivityEntryLike[],
    nowMs: number,
  ): number;

  function formatActivityTime(
    iso: string | null | undefined,
    options?: Readonly<{ readonly utc?: boolean }>,
  ): string;

  function formatActivityActionTitle(
    entry: ActivityEntryLike,
    locale?: string | null,
  ): string;

  function formatActivityDetailLine(entry: ActivityEntryLike): string;

  function formatActivityMetaLine(
    entry: ActivityEntryLike,
    locale?: string | null,
  ): string;

  function formatActivitySummaryText(
    entry: ActivityEntryLike,
    locale?: string | null,
  ): string;

  function resolveActivityOpenTarget(
    entry: ActivityEntryLike,
    vm: Readonly<Record<string, unknown>> | null,
  ):
    | { readonly kind: "terminal"; readonly terminalId: string }
    | { readonly kind: "url"; readonly url: string }
    | null;
}

import {
  ACTIVITY_EVENTS,
  activityReposFrom,
  activityRowKey,
  countActivityLast24h,
  filterActivityEntries,
  formatActivityDetailLine,
  formatActivitySummaryText,
  formatActivityTime,
  resolveActivityOpenTarget,
} from "../../mods/cockpit/activity-model.js";
import { buildViewModel, parseState } from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { msg } from "../../mods/cockpit/i18n.js";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const NOW_MS = Date.parse("2027-01-01T16:40:00.000Z");

const SAMPLE_ENTRIES = [
  {
    at: "2027-01-01T16:32:00.000Z",
    branch: "issue-45",
    event: "auto_closed",
    kind: "ticket",
    reason: "no_change",
    repo: "acme/herdr-cockpit",
    run_id: "20270101T162000Z-a1b2c3",
    work_id: "github:acme/herdr-cockpit/issues/45",
  },
  {
    at: "2027-01-01T16:28:00.000Z",
    branch: "fix/pr-44",
    event: "auto_launched",
    kind: "fix",
    reason: "auto_rebase",
    repo: "acme/herdr-cockpit",
    run_id: "20270101T162800Z-d4e5f6",
    sha: "1234567890abcdef1234567890abcdef12345678",
    work_id: "github:acme/herdr-cockpit/pull/44",
  },
  {
    at: "2027-01-01T16:15:00.000Z",
    event: "auto_skipped",
    kind: "fix",
    reason: "auto_rebase_disabled",
    repo: "work/api",
    run_id: null,
    work_id: "bitbucket:work/api/pull-requests/89",
  },
  {
    at: "2026-12-30T10:00:00.000Z",
    detail: "fatal: locked worktree",
    event: "prune_failed",
    reason: "worktree_prune_failed",
    repo: "acme/herdr-cockpit",
    run_id: null,
    work_id: "linear:ENG-38",
  },
] as const;

describe("cockpit UI activity view model and localization", () => {
  test("exposes all 6 event types, filters by repo and event, and counts last 24h using injected clock", () => {
    expect(ACTIVITY_EVENTS).toEqual([
      "auto_launched",
      "auto_closed",
      "auto_pruned",
      "prune_failed",
      "auto_merged",
      "auto_skipped",
    ]);
    expect(activityReposFrom(SAMPLE_ENTRIES, "all")).toEqual([
      "acme/herdr-cockpit",
      "work/api",
    ]);
    expect(
      filterActivityEntries(SAMPLE_ENTRIES, { event: "all", repo: "work/api" }),
    ).toHaveLength(1);
    expect(
      filterActivityEntries(SAMPLE_ENTRIES, {
        event: "auto_launched",
        repo: "all",
      }),
    ).toHaveLength(1);
    expect(
      filterActivityEntries(SAMPLE_ENTRIES, {
        event: "auto_merged",
        repo: "work/api",
      }),
    ).toHaveLength(0);
    expect(countActivityLast24h(SAMPLE_ENTRIES, NOW_MS)).toBe(3);
  });

  test("formats time, expandable 1-line technical detail, and localized summaries in en and fr", () => {
    expect(formatActivityTime("2027-01-01T16:28:00.000Z", { utc: true })).toBe(
      "16:28",
    );
    expect(formatActivityTime("invalid", { utc: true })).toBe("—");

    const [, launchEntry] = SAMPLE_ENTRIES;
    expect(activityRowKey(launchEntry, 1)).toContain("auto_launched");
    const detail = formatActivityDetailLine(launchEntry);
    expect(detail).toContain("run: 20270101T162800Z-d4e5f6");
    expect(detail).toContain("branch: fix/pr-44");
    expect(detail).toContain("sha: 1234567");
    expect(detail).toContain("rule: auto_launched · auto_rebase");

    const pruneFailDetail = formatActivityDetailLine(SAMPLE_ENTRIES[3]);
    expect(pruneFailDetail).toContain("fatal: locked worktree");

    expect(formatActivitySummaryText(SAMPLE_ENTRIES[0], "en")).toContain(
      "no_change",
    );
    expect(formatActivitySummaryText(SAMPLE_ENTRIES[2], "en")).toContain(
      "auto_rebase off",
    );
    expect(formatActivitySummaryText(SAMPLE_ENTRIES[2], "fr")).toContain(
      "auto_rebase désactivé",
    );
    expect(msg("en", "header.activity")).toBe("Activity");
    expect(msg("fr", "header.activity")).toBe("Activité");
  });

  test("resolves Open target to live terminal first, then forge URL, and returns null when unopenable", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const stateWithActivity = {
      ...parsed.state,
      activity: SAMPLE_ENTRIES,
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/herdr-cockpit",
          run_id: "20270101T162800Z-d4e5f6",
          sha: "1234567890abcdef1234567890abcdef12345678",
          started_at: "2027-01-01T16:28:00.000Z",
          state: "active",
          terminal_id: "t44",
          updated_at: "2027-01-01T16:29:00.000Z",
          verdict: null,
          work_id: "github:acme/herdr-cockpit/pull/44",
        },
      ],
    };
    const vm = buildViewModel(
      stateWithActivity,
      [{ address: "t44", state: "live" }],
      NOW_MS,
    );
    expect(vm).not.toBeNull();
    const activityList = vm?.activity as readonly unknown[] | undefined;
    expect(activityList).toHaveLength(4);

    // Live terminal takes precedence for Open
    expect(resolveActivityOpenTarget(SAMPLE_ENTRIES[1], vm)).toEqual({
      kind: "terminal",
      terminalId: "t44",
    });

    // GitHub issue derives https URL when no live terminal
    expect(resolveActivityOpenTarget(SAMPLE_ENTRIES[0], vm)).toEqual({
      kind: "url",
      url: "https://github.com/acme/herdr-cockpit/issues/45",
    });

    // Bitbucket PR derives https URL
    expect(resolveActivityOpenTarget(SAMPLE_ENTRIES[2], vm)).toEqual({
      kind: "url",
      url: "https://bitbucket.org/work/api/pull-requests/89",
    });

    // Unknown Linear ticket not present in state -> null
    expect(resolveActivityOpenTarget(SAMPLE_ENTRIES[3], vm)).toBeNull();
  });
});

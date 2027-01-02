import {
  UNIFIED_GROUP_ORDER,
  buildUnifiedWorkModel,
  formatOtherSpacesSummary,
  formatUnifiedAge,
  resolveUnifiedLocale,
} from "../../mods/cockpit/unified-model.js";
import {
  applyPendingStops,
  buildPendingStopEntry,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE = JSON.parse(
  readFileSync(join(REPO_ROOT, "fixtures", "state", "state.json"), "utf8"),
) as Readonly<Record<string, unknown>>;
const NOW_MS = Date.parse("2026-12-31T22:31:00Z");

type ReadonlyDict = Readonly<Record<string, unknown>>;

function makeSpace(
  overrides: Readonly<
    Partial<{
      readonly id: string;
      readonly index: number;
      readonly name: string;
      readonly named: boolean;
      readonly folder: string;
      readonly machine: string | null;
      readonly branch: string | null;
      readonly active: boolean;
      readonly status: string | null;
      readonly tabs: readonly ReadonlyDict[];
    }>
  >,
): ReadonlyDict {
  return {
    active: false,
    branch: "main",
    folder: "/Users/tester/Code/project",
    id: "sp-1",
    index: 0,
    machine: null,
    name: "project",
    named: true,
    status: null,
    tabs: [],
    ...overrides,
  };
}

function makeAgent(
  overrides: Readonly<
    Partial<{
      readonly address: string;
      readonly space: string;
      readonly space_name: string;
      readonly tab: string;
      readonly tab_index: number;
      readonly tab_name: string;
      readonly pane: string;
      readonly pane_name: string | null;
      readonly status: string;
      readonly since: number | null;
      readonly app: string | null;
      readonly program: ReadonlyDict;
      readonly title: string;
      readonly seq: number;
      readonly pinned: boolean;
      readonly focused: boolean;
    }>
  >,
): ReadonlyDict {
  return {
    address: "t1",
    app: "claude-code",
    focused: false,
    pane: "p1",
    pane_name: null,
    pinned: false,
    program: { agent: true, key: "claude", name: "Claude Code" },
    seq: 1,
    since: NOW_MS - 10 * 60 * 1000,
    space: "sp-1",
    space_name: "project",
    status: "working",
    tab: "tab-1",
    tab_index: 1,
    tab_name: "1",
    title: "Working on task",
    ...overrides,
  };
}

function makeBaseState(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    capacity: { active: 0, max_active: 3, repos: {} },
    errors: [],
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [],
    sources: {
      hc: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:29:58Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:29:58Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
    ...overrides,
  };
}

function idsOf(items: readonly Readonly<{ readonly id: string }>[]): string[] {
  return items.map((entry) => entry.id);
}

describe("unified work-item data model", () => {
  test("groups ticket, linked PR, and active fix run into one fixing entry pointing to the fix terminal", () => {
    const state = makeBaseState({
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "fail",
          codex_review: "findings",
          forge: "github",
          head_ref: "issue-17",
          head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          is_draft: false,
          mergeable: "mergeable",
          number: 102,
          repo: "acme/webapp",
          review: "changes-needed",
          run_id: "20261231T222000Z-fix102",
          title: "Fix the notification retry delay",
          unresolved_threads: 2,
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/102",
          work_id: "github:acme/webapp/pull/102",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T200000Z-tk0017",
          sha: null,
          started_at: "2026-12-31T20:00:00Z",
          state: "closed",
          terminal_id: "t-old-ticket",
          updated_at: "2026-12-31T21:00:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "20261231T222000Z-fix102",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix-102",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/102",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: {
            ci: "fail",
            head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
            number: 102,
            review: "changes-needed",
            state: "open",
            url: "https://github.com/acme/webapp/pull/102",
          },
          priority: "P2",
          repo: "acme/webapp",
          run_id: "20261231T200000Z-tk0017",
          state: "started",
          title: "Fix the notification retry delay",
          tracker: "github",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
      ],
    });

    const spaces = [
      makeSpace({
        branch: "issue-17",
        folder: "/Users/tester/.herdr/worktrees/webapp/pr-102",
        id: "sp-fix",
        index: 0,
        name: "PR #102",
        status: "working",
      }),
    ];
    const agents = [
      makeAgent({
        address: "t-fix-102",
        since: Date.parse("2026-12-31T22:20:00Z"),
        space: "sp-fix",
        space_name: "PR #102",
        status: "working",
        title: "Fixing PR #102",
      }),
    ];

    const frModel = buildUnifiedWorkModel({
      agents,
      locale: "fr-FR",
      nowMs: NOW_MS,
      spaces,
      state,
    });
    const [entry] = frModel.items;
    expect(frModel.items).toHaveLength(1);
    expect(entry).toMatchObject({
      ageLabel: "11 min",
      group: "running",
      id: "github:acme/webapp/issues/17",
      isFixing: true,
      project: "webapp",
      spaceId: "sp-fix",
      status: "Correction en cours",
      statusCode: "fixing",
      terminalId: "t-fix-102",
      title: "#17 Fix the notification retry delay",
      workIds: ["github:acme/webapp/issues/17", "github:acme/webapp/pull/102"],
      worktree: "/Users/tester/.herdr/worktrees/webapp/pr-102",
    });
    expect(entry?.space?.name).toBe("PR #102");
    expect(entry?.agent?.address).toBe("t-fix-102");
    expect(entry?.runs).toHaveLength(2);
    expect(frModel.otherSpaces.items).toEqual([]);

    const enModel = buildUnifiedWorkModel({
      agents,
      locale: "en-US",
      nowMs: NOW_MS,
      spaces,
      state,
    });
    expect(enModel.items[0]?.status).toBe("Fixing");
    expect(idsOf(enModel.groups)).toEqual([...UNIFIED_GROUP_ORDER]);
  });

  test("classifies waiting, running, done, manual agents, and other spaces with priority waiting > running > done", () => {
    const state = makeBaseState({
      interventions: [
        {
          body: "Choose retry strategy: fixed 30s or exponential backoff?",
          category: "decision",
          delivery: "none",
          fingerprint: "9f2c4e7a1b3d5f60",
          observed_at: "2026-12-31T22:24:30Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-wait",
          title: "Retry delay decision",
        },
      ],
      reviews: [
        {
          author: "alice",
          ci: "pass",
          forge: "github",
          head_sha: "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3",
          is_draft: false,
          number: 101,
          repo: "acme/webapp",
          run_id: "20261231T213100Z-rev101",
          title: "Export the audit log as CSV",
          updated_at: "2026-12-31T21:31:00Z",
          url: "https://github.com/acme/webapp/pull/101",
          verdict: null,
          work_id: "github:acme/webapp/pull/101",
        },
        {
          author: "bob",
          ci: "pass",
          forge: "github",
          head_sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          is_draft: false,
          number: 105,
          repo: "acme/webapp",
          run_id: null,
          title: "Unstarted review in launch queue",
          updated_at: "2026-12-31T21:00:00Z",
          url: "https://github.com/acme/webapp/pull/105",
          verdict: null,
          work_id: "github:acme/webapp/pull/105",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          sha: null,
          started_at: "2026-12-31T22:05:00Z",
          state: "active",
          terminal_id: "t-wait",
          updated_at: "2026-12-31T22:24:30Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
        {
          attempt: 1,
          kind: "review",
          repo: "acme/webapp",
          run_id: "20261231T213100Z-rev101",
          sha: "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3",
          started_at: "2026-12-31T21:31:00Z",
          state: "active",
          terminal_id: "t-run",
          updated_at: "2026-12-31T22:27:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/101",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/billing-api",
          run_id: "20261231T190000Z-tk0009",
          sha: null,
          started_at: "2026-12-31T19:00:00Z",
          state: "closed",
          terminal_id: "t-closed",
          updated_at: "2026-12-31T20:31:00Z",
          verdict: null,
          work_id: "linear:REP-9",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: null,
          priority: "P1",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          state: "started",
          title: "Fix retry delay",
          tracker: "github",
          updated_at: "2026-12-31T22:05:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
        {
          blocked_by: [],
          key: "REP-9",
          pr: {
            ci: "pass",
            head_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            number: 44,
            review: "approved",
            state: "open",
            url: "https://github.com/acme/billing-api/pull/44",
          },
          priority: "P2",
          repo: "acme/billing-api",
          run_id: "20261231T190000Z-tk0009",
          state: "started",
          title: "Add invoice export",
          tracker: "linear",
          updated_at: "2026-12-31T20:31:00Z",
          url: "https://linear.app/acme/issue/REP-9",
          work_id: "linear:REP-9",
        },
        {
          blocked_by: [],
          key: "REP-10",
          pr: null,
          priority: "P1",
          repo: "acme/billing-api",
          run_id: null,
          state: "ready",
          title: "Unstarted backlog ticket",
          tracker: "linear",
          updated_at: "2026-12-30T08:40:04Z",
          url: "https://linear.app/acme/issue/REP-10",
          work_id: "linear:REP-10",
        },
      ],
    });

    const spaces = [
      makeSpace({
        branch: "issue-17",
        folder: "/Users/tester/.herdr/worktrees/webapp/issue-17",
        id: "sp-wait",
        index: 0,
        name: "#17",
        status: "blocked",
      }),
      makeSpace({
        branch: "review-101",
        folder: "/Users/tester/.herdr/worktrees/webapp/pr-101",
        id: "sp-run",
        index: 1,
        name: "PR #101",
        status: "working",
      }),
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/pollen",
        id: "sp-manual",
        index: 2,
        name: "pollen",
        status: "working",
      }),
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/dotfiles",
        id: "sp-dotfiles",
        index: 3,
        name: "dotfiles",
        status: null,
      }),
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/herdr-search",
        id: "sp-search",
        index: 4,
        name: "herdr-search",
        status: null,
      }),
    ];

    const agents = [
      makeAgent({
        address: "t-wait",
        since: Date.parse("2026-12-31T22:24:30Z"),
        space: "sp-wait",
        space_name: "#17",
        status: "working",
      }),
      makeAgent({
        address: "t-run",
        since: Date.parse("2026-12-31T21:31:00Z"),
        space: "sp-run",
        space_name: "PR #101",
        status: "working",
      }),
      makeAgent({
        address: "t-manual",
        pane_name: "Manual spike",
        since: Date.parse("2026-12-31T22:21:00Z"),
        space: "sp-manual",
        space_name: "pollen",
        status: "working",
        title: "Claude Code",
      }),
    ];

    const model = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      spaces,
      state,
    });

    expect(model.counts).toEqual({
      done: 1,
      otherSpaces: 2,
      running: 2,
      total: 4,
      waiting: 1,
    });
    expect(idsOf(model.byGroup.waiting)).toEqual([
      "github:acme/webapp/issues/17",
    ]);
    expect(model.byGroup.waiting[0]).toMatchObject({
      status: "Décision attendue",
      statusCode: "waiting_decision",
      terminalId: "t-wait",
    });

    expect(idsOf(model.byGroup.running)).toEqual([
      "github:acme/webapp/pull/101",
      "agent:t-manual",
    ]);
    const [, manual] = model.byGroup.running;
    expect(manual).toMatchObject({
      kind: "manual",
      project: "pollen",
      spaceId: "sp-manual",
      status: "En cours",
      terminalId: "t-manual",
      title: "Manual spike",
      tracked: false,
      worktree: "/Users/tester/Code/pollen",
    });

    expect(idsOf(model.byGroup.done)).toEqual(["linear:REP-9"]);
    expect(model.byGroup.done[0]).toMatchObject({
      status: "Terminé",
      terminalId: null,
    });
    expect(model.otherSpaces.label).toBe("Autres espaces");
    expect(idsOf(model.otherSpaces.items)).toEqual([
      "sp-dotfiles",
      "sp-search",
    ]);
    expect(model.otherSpaces.summary).toBe("dotfiles · herdr-search");
  });

  test("does not classify active works as done when Herdr Core is unavailable", () => {
    const state = makeBaseState({
      interventions: [
        {
          body: "Needs decision on retry backoff",
          category: "decision",
          delivery: "none",
          fingerprint: "9f2c4e7a1b3d5f60",
          observed_at: "2026-12-31T22:24:30Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-wait",
          title: "Retry delay decision",
        },
      ],
      reviews: [
        {
          author: "alice",
          ci: "pass",
          forge: "github",
          head_sha: "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3",
          is_draft: false,
          number: 101,
          repo: "acme/webapp",
          run_id: "20261231T221500Z-rev101",
          title: "Export audit log",
          updated_at: "2026-12-31T22:15:00Z",
          url: "https://github.com/acme/webapp/pull/101",
          verdict: null,
          work_id: "github:acme/webapp/pull/101",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          sha: null,
          started_at: "2026-12-31T22:05:00Z",
          state: "active",
          terminal_id: "t-wait",
          updated_at: "2026-12-31T22:24:30Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
        {
          attempt: 1,
          kind: "review",
          repo: "acme/webapp",
          run_id: "20261231T221500Z-rev101",
          sha: "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3",
          started_at: "2026-12-31T22:15:00Z",
          state: "active",
          terminal_id: "t-rev",
          updated_at: "2026-12-31T22:27:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/101",
        },
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "20261231T222000Z-fix200",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/200",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T190000Z-tk0015",
          sha: null,
          started_at: "2026-12-31T19:00:00Z",
          state: "closed",
          terminal_id: "t-done",
          updated_at: "2026-12-31T20:00:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/15",
        },
      ],
      sources: {
        hc: {
          complete: false,
          error: "herdr-core is not running",
          observed_at: null,
          ok: false,
        },
        inbox: {
          complete: true,
          error: null,
          observed_at: "2026-12-31T22:29:58Z",
          ok: true,
        },
        repos: {},
      },
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: null,
          priority: "P1",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          state: "started",
          title: "Waiting task",
          tracker: "github",
          updated_at: "2026-12-31T22:05:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
        {
          blocked_by: [],
          key: "#20",
          pr: {
            ci: "fail",
            head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
            number: 200,
            review: "changes-needed",
            state: "open",
            url: "https://github.com/acme/webapp/pull/200",
          },
          priority: "P2",
          repo: "acme/webapp",
          run_id: null,
          state: "started",
          title: "Fix in progress",
          tracker: "github",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/20",
          work_id: "github:acme/webapp/issues/20",
        },
        {
          blocked_by: [],
          key: "#15",
          pr: null,
          priority: "P3",
          repo: "acme/webapp",
          run_id: "20261231T190000Z-tk0015",
          state: "closed",
          title: "Already closed task",
          tracker: "github",
          updated_at: "2026-12-31T20:00:00Z",
          url: "https://github.com/acme/webapp/issues/15",
          work_id: "github:acme/webapp/issues/15",
        },
      ],
    });

    const model = buildUnifiedWorkModel({
      agents: [],
      locale: "fr",
      nowMs: NOW_MS,
      spaces: [],
      state,
    });

    expect(model.hcDown).toBe(true);
    expect(idsOf(model.byGroup.waiting)).toEqual([
      "github:acme/webapp/issues/17",
    ]);
    expect(idsOf(model.byGroup.running)).toEqual([
      "github:acme/webapp/pull/101",
      "github:acme/webapp/issues/20",
    ]);
    expect(model.byGroup.running[1]).toMatchObject({
      liveStatusAvailable: false,
      status: "Correction en cours",
      statusCode: "fixing",
      terminalId: "t-fix",
    });
    expect(idsOf(model.byGroup.done)).toEqual(["github:acme/webapp/issues/15"]);
  });

  test("restores previous classification when a pending Stop is undone (#52)", () => {
    const baseState = makeBaseState({
      interventions: [
        {
          body: "Need confirmation before pushing",
          category: "decision",
          delivery: "none",
          fingerprint: "fp-stop-17",
          observed_at: "2026-12-31T22:24:30Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t17",
          title: "Confirm push",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          sha: null,
          started_at: "2026-12-31T22:05:00Z",
          state: "active",
          terminal_id: "t17",
          updated_at: "2026-12-31T22:24:30Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: null,
          priority: "P1",
          repo: "acme/webapp",
          run_id: "20261231T220500Z-tk0017",
          state: "started",
          title: "Retry delay",
          tracker: "github",
          updated_at: "2026-12-31T22:05:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
      ],
    });
    const agents = [
      makeAgent({
        address: "t17",
        since: Date.parse("2026-12-31T22:24:30Z"),
        space: "sp-17",
        space_name: "#17",
        status: "blocked",
      }),
    ];
    const spaces = [
      makeSpace({
        branch: "issue-17",
        folder: "/Users/tester/.herdr/worktrees/webapp/issue-17",
        id: "sp-17",
        name: "#17",
        status: "blocked",
      }),
    ];
    const pendingStop = {
      expiresAt: NOW_MS + 5000,
      fingerprint: "fp-stop-17",
      id: 1,
      kind: "interrupt",
      runId: "20261231T220500Z-tk0017",
      staged: {
        deferred: true,
        fingerprint: "fp-stop-17",
        previous_state: "active",
        run_id: "20261231T220500Z-tk0017",
        state: "abandoned",
        terminal: "t17",
        v: 1,
      },
      startedAt: NOW_MS,
      status: "pending",
      terminalId: "t17",
      workId: "github:acme/webapp/issues/17",
    };

    const before = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      spaces,
      state: baseState,
    });
    expect(before.items[0]).toMatchObject({
      group: "waiting",
      statusCode: "waiting_decision",
    });

    const duringStop = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      pendingStops: [pendingStop],
      spaces,
      state: baseState,
    });
    expect(duringStop.items[0]).toMatchObject({
      group: "done",
      status: "Arrêté",
      statusCode: "stopped",
    });

    const refreshedStateWhileAbandoned = {
      ...baseState,
      runs: [
        {
          ...(baseState.runs as readonly ReadonlyDict[])[0],
          state: "abandoned",
        },
      ],
    };
    const duringUndo = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      pendingStops: [{ ...pendingStop, status: "undoing" }],
      spaces,
      state: refreshedStateWhileAbandoned,
    });
    expect(duringUndo.items[0]).toMatchObject({
      group: "waiting",
      statusCode: "waiting_decision",
    });

    const afterUndo = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      pendingStops: [],
      spaces,
      state: baseState,
    });
    expect(afterUndo.items[0]).toMatchObject({
      group: "waiting",
      statusCode: "waiting_decision",
    });
  });

  test("prioritizes waiting over fixing when an active fix agent is blocked or has an open intervention", () => {
    const state = makeBaseState({
      interventions: [
        {
          body: "Force-push rebase onto main?",
          category: "human_action",
          delivery: "none",
          fingerprint: "fp-fix-blocked",
          observed_at: "2026-12-31T22:28:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-fix",
          title: "Confirm rebase",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "20261231T222000Z-fix102",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix",
          updated_at: "2026-12-31T22:28:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/102",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: {
            ci: "fail",
            head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
            number: 102,
            review: "changes-needed",
            state: "open",
            url: "https://github.com/acme/webapp/pull/102",
          },
          priority: "P2",
          repo: "acme/webapp",
          run_id: null,
          state: "started",
          title: "Fix retry delay",
          tracker: "github",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
      ],
    });

    const model = buildUnifiedWorkModel({
      agents: [
        makeAgent({
          address: "t-fix",
          space: "sp-fix",
          space_name: "PR #102",
          status: "blocked",
        }),
      ],
      locale: "fr",
      nowMs: NOW_MS,
      spaces: [makeSpace({ id: "sp-fix", name: "PR #102" })],
      state,
    });

    expect(model.items).toHaveLength(1);
    expect(model.items[0]).toMatchObject({
      group: "waiting",
      isFixing: true,
      terminalId: "t-fix",
    });
  });

  test("supersedes older lost runs when a newer retry is actively running and ignores applied/external_wait interventions", () => {
    const state = makeBaseState({
      interventions: [
        {
          body: "Already answered",
          category: "decision",
          delivery: "none",
          fingerprint: "fp-applied",
          observed_at: "2026-12-31T22:10:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-new",
          title: "Answered question",
        },
        {
          body: "Waiting for CI",
          category: "external_wait",
          delivery: "none",
          fingerprint: "fp-ext",
          observed_at: "2026-12-31T22:12:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-new",
          title: "CI pending",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T210000Z-tk0017a",
          sha: null,
          started_at: "2026-12-31T21:00:00Z",
          state: "lost",
          terminal_id: "t-lost-old",
          updated_at: "2026-12-31T21:15:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
        {
          attempt: 2,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T220000Z-tk0017b",
          sha: null,
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t-new",
          updated_at: "2026-12-31T22:20:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/17",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: null,
          priority: "P1",
          repo: "acme/webapp",
          run_id: "20261231T220000Z-tk0017b",
          state: "started",
          title: "Retried ticket",
          tracker: "github",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
      ],
    });

    const model = buildUnifiedWorkModel({
      agents: [
        makeAgent({
          address: "t-new",
          space: "sp-17",
          space_name: "#17",
          status: "working",
        }),
      ],
      localDeliveries: { "fp-applied": { state: "applied" } },
      nowMs: NOW_MS,
      spaces: [makeSpace({ id: "sp-17", name: "#17" })],
      state,
    });

    expect(model.items).toHaveLength(1);
    expect(model.items[0]).toMatchObject({
      group: "running",
      statusCode: "running",
      terminalId: "t-new",
    });
  });

  test("handles missing state.json and repository state fixture", () => {
    const noState = buildUnifiedWorkModel({
      agents: [
        makeAgent({
          address: "t-only",
          pane_name: "Ad-hoc agent",
          space: "sp-a",
          space_name: "sandbox",
          status: "blocked",
        }),
      ],
      nowMs: NOW_MS,
      spaces: [
        makeSpace({
          folder: "/Users/tester/Code/sandbox",
          id: "sp-a",
          index: 0,
          name: "sandbox",
        }),
        makeSpace({
          folder: "/Users/tester/Code/notes",
          id: "sp-b",
          index: 1,
          name: "notes",
        }),
      ],
      state: null,
    });

    expect(noState.stale).toBe(true);
    expect(idsOf(noState.byGroup.waiting)).toEqual(["agent:t-only"]);
    expect(idsOf(noState.otherSpaces.items)).toEqual(["sp-b"]);

    const fixtureModel = buildUnifiedWorkModel({
      agents: [
        makeAgent({
          address: "t1n",
          space: "sp-17",
          space_name: "#17",
          status: "blocked",
        }),
        makeAgent({
          address: "t1m",
          space: "sp-101",
          space_name: "PR #101",
          status: "working",
        }),
      ],
      nowMs: NOW_MS,
      spaces: [
        makeSpace({ id: "sp-17", index: 0, name: "#17" }),
        makeSpace({ id: "sp-101", index: 1, name: "PR #101" }),
        makeSpace({ id: "sp-idle", index: 2, name: "dotfiles" }),
      ],
      state: STATE_FIXTURE,
    });

    expect(fixtureModel.stale).toBe(false);
    expect(fixtureModel.hcDown).toBe(false);
    expect(idsOf(fixtureModel.byGroup.waiting)).toEqual([
      "github:acme/webapp/issues/17",
    ]);
    expect(idsOf(fixtureModel.byGroup.running)).toEqual([
      "github:acme/webapp/pull/101",
    ]);
    expect(idsOf(fixtureModel.otherSpaces.items)).toEqual(["sp-idle"]);
  });

  test("formats locales, ages, and collapsed other-spaces summaries", () => {
    expect(resolveUnifiedLocale()).toBe("en");
    expect(resolveUnifiedLocale("en-US")).toBe("en");
    expect(resolveUnifiedLocale("fr-FR")).toBe("fr");
    expect(resolveUnifiedLocale("FR")).toBe("fr");

    expect(formatUnifiedAge(null, "en")).toBe("—");
    expect(formatUnifiedAge(45_000, "en")).toBe("45s");
    expect(formatUnifiedAge(45_000, "fr")).toBe("45 s");
    expect(formatUnifiedAge(12 * 60_000, "en")).toBe("12m");
    expect(formatUnifiedAge(12 * 60_000, "fr")).toBe("12 min");
    expect(formatUnifiedAge(2 * 3_600_000, "en")).toBe("2h");
    expect(formatUnifiedAge(2 * 3_600_000, "fr")).toBe("2 h");
    expect(formatUnifiedAge(3 * 86_400_000, "en")).toBe("3d");
    expect(formatUnifiedAge(3 * 86_400_000, "fr")).toBe("3 j");

    expect(formatOtherSpacesSummary([])).toBe("");
    expect(formatOtherSpacesSummary([{ name: "dotfiles" }])).toBe("dotfiles");
    expect(
      formatOtherSpacesSummary([
        { name: "dotfiles" },
        { name: "herdr-search" },
        { name: "pollen" },
        { name: "assertledger" },
        { name: "extra" },
      ]),
    ).toBe("dotfiles · herdr-search, pollen, assertledger…");
  });

  test("handles product decisions, prune failure linking, manual stop/undo, hcAvailable override, and group ordering", () => {
    const wtPath = "/Users/tester/.herdr/worktrees/webapp/issue-47";
    const state = makeBaseState({
      interventions: [
        {
          body: "Should auto-merge wait for Codex review?",
          category: "decision",
          delivery: "none",
          fingerprint: "abcdef01234567890001",
          observed_at: "2026-12-31T22:00:00Z",
          origin: "product",
          product: {
            affects: ["#60"],
            id: "D001",
            options: [],
            project: "herdr-cockpit",
            revision: "a".repeat(64),
            unlocks: [],
          },
          repo: "acme/herdr-cockpit",
          terminal_id: null,
          title: "D001 · Auto-merge Codex gate",
        },
        {
          body: `locked directory\nWorktree : ${wtPath}`,
          category: "human_action",
          delivery: "none",
          fingerprint: "abcdef01234567890002",
          observed_at: "2026-12-31T22:15:00Z",
          origin: "agent",
          prune_failure: { path: wtPath, reason: "locked directory" },
          repo: "acme/webapp",
          terminal_id: null,
          title: "Worktree issue-47 — Prune failure",
        },
      ],
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "fail",
          forge: "github",
          head_ref: "standalone-fix",
          head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          is_draft: false,
          mergeable: "mergeable",
          number: 205,
          repo: "acme/webapp",
          review: "changes-needed",
          run_id: "20261231T221000Z-fix205",
          title: "Standalone PR fix",
          unresolved_threads: 1,
          updated_at: "2026-12-31T22:10:00Z",
          url: "https://github.com/acme/webapp/pull/205",
          work_id: "github:acme/webapp/pull/205",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T210000Z-tk0047",
          sha: null,
          started_at: "2026-12-31T21:00:00Z",
          state: "closed",
          terminal_id: "t-old-47",
          updated_at: "2026-12-31T21:30:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/47",
        },
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "20261231T221000Z-fix205",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:10:00Z",
          state: "active",
          terminal_id: "t-fix-205",
          updated_at: "2026-12-31T22:12:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/205",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T200000Z-tk0001",
          sha: null,
          started_at: "2026-12-31T20:00:00Z",
          state: "closed",
          terminal_id: "t-done-old",
          updated_at: "2026-12-31T20:30:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/1",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "20261231T215000Z-tk0002",
          sha: null,
          started_at: "2026-12-31T21:50:00Z",
          state: "closed",
          terminal_id: "t-done-new",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/2",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#47",
          pr: null,
          priority: "P2",
          repo: "acme/webapp",
          run_id: "20261231T210000Z-tk0047",
          state: "closed",
          title: "Prune locked worktree",
          tracker: "github",
          updated_at: "2026-12-31T21:30:00Z",
          url: "https://github.com/acme/webapp/issues/47",
          work_id: "github:acme/webapp/issues/47",
        },
      ],
    });

    const spaces = [
      makeSpace({
        branch: "issue-47",
        folder: wtPath,
        id: "sp-47",
        index: 0,
        name: "#47",
      }),
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/scratch",
        id: "sp-manual",
        index: 1,
        name: "scratch",
      }),
    ];
    const agents = [
      makeAgent({
        address: "t-fix-205",
        since: Date.parse("2026-12-31T22:10:00Z"),
        space: "sp-205",
        space_name: "PR #205",
        status: "working",
      }),
      makeAgent({
        address: "t-manual-run",
        pane_name: "Manual work",
        since: Date.parse("2026-12-31T22:20:00Z"),
        space: "sp-manual",
        space_name: "scratch",
        status: "working",
      }),
    ];

    const model = buildUnifiedWorkModel({
      agents,
      locale: "en",
      nowMs: NOW_MS,
      spaces,
      state,
      terminals: [
        {
          address: "t-fix-205",
          cwd: "/Users/tester/.herdr/worktrees/webapp/pr-205",
          state: "live",
          status: "working",
        },
      ],
    });

    expect(idsOf(model.byGroup.waiting)).toEqual([
      "product:D001",
      "github:acme/webapp/issues/47",
    ]);
    expect(model.byGroup.waiting[0]?.kind).toBe("decision");
    expect(model.byGroup.waiting[1]).toMatchObject({
      spaceId: "sp-47",
      worktree: wtPath,
    });
    expect(idsOf(model.byGroup.running)).toEqual([
      "github:acme/webapp/pull/205",
      "agent:t-manual-run",
    ]);
    expect(model.byGroup.running[0]).toMatchObject({
      statusCode: "fixing",
      worktree: "/Users/tester/.herdr/worktrees/webapp/pr-205",
    });
    expect(idsOf(model.byGroup.done)).toEqual([
      "github:acme/webapp/issues/2",
      "github:acme/webapp/issues/1",
    ]);

    const manualStop = {
      fingerprint: "fp-manual",
      id: 9,
      kind: "close",
      runId: null,
      status: "pending",
      terminalId: "t-manual-run",
      workId: null,
    };
    const manualStopped = buildUnifiedWorkModel({
      agents,
      locale: "en",
      nowMs: NOW_MS,
      pendingStops: [manualStop],
      spaces,
      state,
    });
    expect(
      manualStopped.byGroup.done.find(
        (entry) => entry.id === "agent:t-manual-run",
      )?.statusCode,
    ).toBe("stopped");

    const manualUndone = buildUnifiedWorkModel({
      agents,
      locale: "en",
      nowMs: NOW_MS,
      pendingStops: [{ ...manualStop, status: "undoing" }],
      spaces,
      state,
    });
    expect(
      manualUndone.byGroup.running.find(
        (entry) => entry.id === "agent:t-manual-run",
      )?.terminalId,
    ).toBe("t-manual-run");

    const hcOverrideDown = buildUnifiedWorkModel({
      agents: [],
      hcAvailable: false,
      locale: "en",
      nowMs: NOW_MS,
      spaces: [],
      state,
    });
    expect(hcOverrideDown.hcDown).toBe(true);
    expect(idsOf(hcOverrideDown.byGroup.running)).toEqual([
      "github:acme/webapp/pull/205",
    ]);
  });

  test("interoperates with #52 buildPendingStopEntry and applyPendingStops", () => {
    const baseState = makeBaseState({
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "20261231T222000Z-fix102",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix-102",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/webapp/pull/102",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#17",
          pr: {
            ci: "fail",
            head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
            number: 102,
            review: "changes-needed",
            state: "open",
            url: "https://github.com/acme/webapp/pull/102",
          },
          priority: "P2",
          repo: "acme/webapp",
          run_id: null,
          state: "started",
          title: "Fix retry delay",
          tracker: "github",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/17",
          work_id: "github:acme/webapp/issues/17",
        },
      ],
    });
    const agents = [
      makeAgent({
        address: "t-fix-102",
        space: "sp-fix",
        space_name: "PR #102",
        status: "working",
      }),
    ];
    const spaces = [makeSpace({ id: "sp-fix", name: "PR #102" })];
    const entry = buildPendingStopEntry({
      fingerprint: "fp-fix-102",
      id: 1,
      kind: "interrupt",
      nowMs: NOW_MS,
      state: baseState,
      terminalId: "t-fix-102",
    });

    const stoppedState = applyPendingStops(baseState, [entry]);
    const stoppedModel = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      pendingStops: [entry],
      spaces,
      state: stoppedState,
    });
    expect(stoppedModel.items[0]).toMatchObject({
      group: "done",
      isFixing: false,
      statusCode: "stopped",
    });

    const undoneEntry = { ...entry, status: "undoing" as const };
    const restoredState = applyPendingStops(baseState, [undoneEntry]);
    const restoredModel = buildUnifiedWorkModel({
      agents,
      locale: "fr",
      nowMs: NOW_MS,
      pendingStops: [undoneEntry],
      spaces,
      state: restoredState,
    });
    expect(restoredModel.items[0]).toMatchObject({
      group: "running",
      isFixing: true,
      status: "Correction en cours",
      statusCode: "fixing",
      terminalId: "t-fix-102",
    });
  });

  test("promotes waiting untracked spaces to waiting and never drops any Herdr space", () => {
    const spaces = [
      makeSpace({
        folder: "/Users/tester/Code/dotfiles",
        id: "sp-dotfiles",
        index: 0,
        name: "dotfiles",
        status: null,
      }),
      makeSpace({
        folder: "/Users/tester/Code/pollen",
        id: "sp-pollen",
        index: 1,
        name: "pollen",
        status: "blocked",
        tabs: [
          {
            active: true,
            changed_at: Date.parse("2026-12-31T22:25:00Z"),
            id: "tab-pollen",
            index: 1,
            name: "1",
            panes: 1,
            settled: false,
            settled_at: null,
            status: "blocked",
            working_since: null,
            zoomed: false,
          },
        ],
      }),
      makeSpace({
        folder: "/Users/tester/Code/assertledger",
        id: "sp-assert",
        index: 2,
        name: "assertledger",
        status: null,
      }),
      makeSpace({
        folder: "/Users/tester/Code/herdr-search",
        id: "sp-search",
        index: 3,
        name: "herdr-search",
        status: null,
      }),
    ];

    const state = makeBaseState({
      interventions: [
        {
          body: "Confirm deployment target",
          category: "human_action",
          delivery: "pending",
          fingerprint: "fp-assert-1",
          observed_at: "2026-12-31T22:26:00Z",
          origin: "agent",
          repo: "SebastienElet/assertledger",
          terminal_id: "t-assert",
          title: "Confirm target",
        },
      ],
    });

    const terminals = [
      {
        address: "t-assert",
        cwd: "/Users/tester/Code/assertledger",
        labels: { "herdr.space": "sp-assert" },
        state: "running",
        status: "blocked",
      },
      {
        address: "t-search",
        cwd: "/Users/tester/Code/herdr-search",
        labels: { "herdr.space": "sp-search" },
        state: "running",
        status: "blocked",
      },
    ];

    const model = buildUnifiedWorkModel({
      agents: [],
      locale: "fr",
      nowMs: NOW_MS,
      spaces,
      state,
      terminals,
    });

    expect(model.byGroup.waiting.map((item) => item.spaceId)).toEqual([
      "sp-pollen",
      "sp-assert",
      "sp-search",
    ]);
    expect(model.byGroup.waiting[0]).toMatchObject({
      ageLabel: "6 min",
      group: "waiting",
      spaceId: "sp-pollen",
      status: "T'attend",
      terminalId: null,
      title: "pollen",
    });
    expect(model.byGroup.waiting[2]).toMatchObject({
      spaceId: "sp-search",
      terminalId: "t-search",
      title: "herdr-search",
    });
    expect(idsOf(model.otherSpaces.items)).toEqual(["sp-dotfiles"]);

    const coveredIds = new Set([
      ...model.items.map((item) => item.spaceId).filter(Boolean),
      ...model.otherSpaces.items.map((space) => space.id),
    ]);
    expect(coveredIds).toEqual(
      new Set(["sp-dotfiles", "sp-pollen", "sp-assert", "sp-search"]),
    );
  });

  test("keeps ready tickets with live labeled terminals visible and merges unlinked PRs by work_id or head_ref without prefix collisions", () => {
    const state = makeBaseState({
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "pending",
          forge: "github",
          head_ref: "issue-1138",
          head_sha: "187c1358ef86c653e1b9428f5ade80e6a3b6d712",
          is_draft: false,
          mergeable: "mergeable",
          number: 1139,
          repo: "SebastienElet/dotfiles",
          review: "pending",
          run_id: null,
          title: "Restore Spaces and Agents",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:28:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/1139",
          work_id: "github:SebastienElet/dotfiles/pull/1139",
        },
        {
          base_ref: "main",
          ci: "pass",
          forge: "github",
          head_ref: "issue-10",
          head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          is_draft: false,
          mergeable: "mergeable",
          number: 10,
          repo: "SebastienElet/dotfiles",
          review: "pending",
          run_id: "run-pr-10",
          title: "Unrelated issue 10",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:29:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/10",
          work_id: "github:SebastienElet/dotfiles/pull/10",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "SebastienElet/dotfiles",
          run_id: "run-pr-10",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-pr-10",
          updated_at: "2026-12-31T22:29:00Z",
          verdict: null,
          work_id: "github:SebastienElet/dotfiles/pull/10",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#1",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "ready",
          title: "Issue one",
          tracker: "github",
          updated_at: "2026-12-31T22:00:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1",
          work_id: "github:SebastienElet/dotfiles/issues/1",
        },
        {
          blocked_by: [],
          key: "#1138",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "ready",
          title: "Restore Spaces and Agents",
          tracker: "github",
          updated_at: "2026-12-31T22:25:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1138",
          work_id: "github:SebastienElet/dotfiles/issues/1138",
        },
        {
          blocked_by: [],
          key: "#1140",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "ready",
          title: "Finished terminal only",
          tracker: "github",
          updated_at: "2026-12-31T22:10:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1140",
          work_id: "github:SebastienElet/dotfiles/issues/1140",
        },
      ],
    });

    const model = buildUnifiedWorkModel({
      agents: [],
      locale: "en",
      nowMs: NOW_MS,
      spaces: [
        makeSpace({
          branch: "issue-1138",
          folder: "/Users/tester/.herdr/worktrees/dotfiles/issue-1138",
          id: "sp-1138",
          name: "#1138",
        }),
      ],
      state,
      terminals: [
        {
          address: "t9s",
          cwd: "/Users/tester/.herdr/worktrees/dotfiles/issue-1138",
          labels: {
            "herdr.space": "sp-1138",
            "work.id": "github:SebastienElet/dotfiles/issues/1138",
          },
          state: "live",
          status: "working",
        },
        {
          address: "t-pr-10",
          cwd: "/Users/tester/.herdr/worktrees/dotfiles/issue-10",
          labels: { "work.id": "github:SebastienElet/dotfiles/pull/10" },
          state: "live",
          status: "working",
        },
        {
          address: "t-finished-1140",
          cwd: "/Users/tester/.herdr/worktrees/dotfiles/issue-1140",
          labels: { "work.id": "github:SebastienElet/dotfiles/issues/1140" },
          state: "finished",
          status: "done",
        },
      ],
    });

    expect(idsOf(model.items)).toEqual([
      "github:SebastienElet/dotfiles/pull/10",
      "github:SebastienElet/dotfiles/issues/1138",
    ]);
    const item1138 = model.items.find(
      (item) => item.id === "github:SebastienElet/dotfiles/issues/1138",
    );
    expect(item1138).toMatchObject({
      group: "running",
      pr: { head_ref: "issue-1138", number: 1139 },
      statusCode: "running",
      terminalId: "t9s",
      workIds: [
        "github:SebastienElet/dotfiles/issues/1138",
        "github:SebastienElet/dotfiles/pull/1139",
      ],
    });
  });

  test("reserves explicitly linked PRs across all tickets before applying branch heuristics", () => {
    const state = makeBaseState({
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "fail",
          forge: "github",
          head_ref: "issue-1",
          head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          is_draft: false,
          mergeable: "mergeable",
          number: 10,
          repo: "SebastienElet/dotfiles",
          review: "changes-needed",
          run_id: "run-fix-10",
          title: "Explicitly linked to ticket #2",
          unresolved_threads: 1,
          updated_at: "2026-12-31T22:29:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/10",
          work_id: "github:SebastienElet/dotfiles/pull/10",
        },
        {
          base_ref: "main",
          ci: "pass",
          forge: "github",
          head_ref: "issue-3-followup",
          head_sha: "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3",
          is_draft: false,
          mergeable: "mergeable",
          number: 12,
          repo: "SebastienElet/dotfiles",
          review: "pending",
          run_id: null,
          title: "Separate open PR on issue-3-followup",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:27:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/12",
          work_id: "github:SebastienElet/dotfiles/pull/12",
        },
        {
          base_ref: "main",
          ci: "pending",
          forge: "github",
          head_ref: "issue-1-reused",
          head_sha: "187c1358ef86c653e1b9428f5ade80e6a3b6d712",
          is_draft: false,
          mergeable: "mergeable",
          number: 13,
          repo: "SebastienElet/dotfiles",
          review: "pending",
          run_id: null,
          title: "PR sharing ticket #4 work_id on issue-1-reused",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:26:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/13",
          work_id: "github:SebastienElet/dotfiles/issues/4",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "SebastienElet/dotfiles",
          run_id: "run-fix-10",
          sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix-10",
          updated_at: "2026-12-31T22:29:00Z",
          verdict: null,
          work_id: "github:SebastienElet/dotfiles/pull/10",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#1",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "ready",
          title: "Earlier ready ticket matching issue-1 prefix",
          tracker: "github",
          updated_at: "2026-12-31T22:00:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1",
          work_id: "github:SebastienElet/dotfiles/issues/1",
        },
        {
          blocked_by: [],
          key: "#2",
          pr: {
            ci: "fail",
            head_sha: "4a1dfd320b8994044baa09deea0b153f899ef142",
            number: 10,
            review: "changes-needed",
            state: "open",
            url: "https://github.com/SebastienElet/dotfiles/pull/10",
          },
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "started",
          title: "Later ticket explicitly linked to PR #10",
          tracker: "github",
          updated_at: "2026-12-31T22:25:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/2",
          work_id: "github:SebastienElet/dotfiles/issues/2",
        },
        {
          blocked_by: [],
          key: "#3",
          pr: {
            ci: "pass",
            head_sha: "187c1358ef86c653e1b9428f5ade80e6a3b6d712",
            number: 11,
            review: "approved",
            state: "merged",
            url: "https://github.com/SebastienElet/dotfiles/pull/11",
          },
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "closed",
          title:
            "Ticket explicitly linked to PR #11 absent from my_pull_requests",
          tracker: "github",
          updated_at: "2026-12-31T22:15:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/3",
          work_id: "github:SebastienElet/dotfiles/issues/3",
        },
        {
          blocked_by: [],
          key: "#4",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "ready",
          title: "Later ticket sharing work_id with PR #13",
          tracker: "github",
          updated_at: "2026-12-31T22:26:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/4",
          work_id: "github:SebastienElet/dotfiles/issues/4",
        },
      ],
    });

    const model = buildUnifiedWorkModel({
      agents: [
        makeAgent({
          address: "t-fix-10",
          since: Date.parse("2026-12-31T22:20:00Z"),
          space: "sp-pr-10",
          space_name: "PR #10",
          status: "working",
        }),
      ],
      locale: "en",
      nowMs: NOW_MS,
      spaces: [
        makeSpace({
          branch: "issue-1",
          folder: "/Users/tester/.herdr/worktrees/dotfiles/issue-1",
          id: "sp-pr-10",
          name: "PR #10",
        }),
      ],
      state,
      terminals: [
        {
          address: "t-fix-10",
          cwd: "/Users/tester/.herdr/worktrees/dotfiles/issue-1",
          labels: {
            "herdr.space": "sp-pr-10",
            "work.id": "github:SebastienElet/dotfiles/pull/10",
          },
          state: "live",
          status: "working",
        },
        {
          address: "t-pr-12",
          cwd: "/Users/tester/.herdr/worktrees/dotfiles/issue-3-followup",
          labels: {
            "work.id": "github:SebastienElet/dotfiles/pull/12",
          },
          state: "live",
          status: "working",
        },
      ],
    });

    expect(idsOf(model.byGroup.running)).toEqual([
      "github:SebastienElet/dotfiles/issues/2",
      "github:SebastienElet/dotfiles/pull/12",
    ]);
    expect(model.byGroup.running[0]).toMatchObject({
      group: "running",
      isFixing: true,
      pr: { head_ref: "issue-1", number: 10 },
      statusCode: "fixing",
      terminalId: "t-fix-10",
      workIds: [
        "github:SebastienElet/dotfiles/issues/2",
        "github:SebastienElet/dotfiles/pull/10",
      ],
    });
    expect(
      model.items.some(
        (item) => item.id === "github:SebastienElet/dotfiles/issues/1",
      ),
    ).toBe(false);

    const item3 = model.items.find(
      (item) => item.id === "github:SebastienElet/dotfiles/issues/3",
    );
    expect(item3?.pr?.number).toBe(11);

    const item4 = model.items.find(
      (item) => item.id === "github:SebastienElet/dotfiles/issues/4",
    );
    expect(item4?.pr?.number).toBe(13);
  });
});

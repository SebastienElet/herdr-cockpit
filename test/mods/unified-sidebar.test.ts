import {
  DEFAULT_SIDEBAR_WIDTH,
  SIDEBAR_EXPANDED_MIN_PX,
  buildSidebarViewModel,
  findLayoutNode,
  formatRailLabel,
  isExpandedSidebarWidth,
  isSidebarMode,
  matchesOtherSpaceQuery,
  normalizeSearchText,
  resolveExpandSidebarCommands,
  resolveOtherSpaceClickAction,
  resolveSidebarRailState,
  resolveWorkItemClickAction,
  sidebarWidthKey,
} from "../../mods/cockpit/unified-sidebar-model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const NOW_MS = Date.parse("2026-12-31T22:31:00Z");

type ReadonlyDict = Readonly<Record<string, unknown>>;

function makeSpace(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    active: false,
    branch: "main",
    folder: "/Users/tester/Code/herdr-cockpit",
    id: "sp-1",
    index: 0,
    machine: null,
    name: "herdr-cockpit",
    named: true,
    status: null,
    tabs: [],
    ...overrides,
  };
}

function makeAgent(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    address: "t1",
    app: "claude-code",
    focused: false,
    pane: "p1",
    pane_name: null,
    pinned: false,
    program: { agent: true, key: "claude", name: "Claude Code" },
    seq: 1,
    since: NOW_MS - 60 * 60 * 1000,
    space: "sp-1",
    space_name: "herdr-cockpit",
    status: "working",
    tab: "tab-1",
    tab_index: 1,
    tab_name: "1",
    title: "Working",
    ...overrides,
  };
}

function makeBaseState(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    capacity: { active: 3, max_active: 3, repos: {} },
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

function buildV21FixtureInput(): Readonly<{
  readonly state: ReadonlyDict;
  readonly spaces: readonly ReadonlyDict[];
  readonly agents: readonly ReadonlyDict[];
  readonly terminals: readonly ReadonlyDict[];
}> {
  const state = makeBaseState({
    interventions: [
      {
        body: "Should we keep the legacy keybinding?",
        category: "human_action",
        delivery: "pending",
        fingerprint: "fp-wait-1",
        observed_at: "2026-12-31T22:16:00Z",
        origin: "agent",
        repo: "SebastienElet/herdr-cockpit",
        terminal_id: "t-wait",
        title: "#42 Confirm fallback keybinding",
      },
    ],
    my_pull_requests: [
      {
        base_ref: "main",
        ci: "fail",
        codex_review: "findings",
        forge: "github",
        head_ref: "issue-48",
        head_sha: "abc1234",
        is_draft: false,
        mergeable: "mergeable",
        number: 88,
        repo: "SebastienElet/herdr-cockpit",
        review: "changes-needed",
        run_id: "run-fix-48",
        title: "Merge ticket and fix entries",
        unresolved_threads: 1,
        updated_at: "2026-12-31T22:20:00Z",
        url: "https://github.com/SebastienElet/herdr-cockpit/pull/88",
        work_id: "github:SebastienElet/herdr-cockpit/pull/88",
      },
    ],
    runs: [
      {
        attempt: 1,
        kind: "ticket",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-wait-42",
        started_at: "2026-12-31T21:50:00Z",
        state: "active",
        terminal_id: "t-wait",
        updated_at: "2026-12-31T22:16:00Z",
        work_id: "github:SebastienElet/herdr-cockpit/issues/42",
      },
      {
        attempt: 1,
        kind: "ticket",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-46",
        started_at: "2026-12-31T21:31:00Z",
        state: "active",
        terminal_id: "t-46",
        updated_at: "2026-12-31T22:29:00Z",
        work_id: "github:SebastienElet/herdr-cockpit/issues/46",
      },
      {
        attempt: 1,
        kind: "ticket",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-48-initial",
        started_at: "2026-12-31T20:30:00Z",
        state: "finished",
        terminal_id: "t-48-old",
        updated_at: "2026-12-31T21:00:00Z",
        work_id: "github:SebastienElet/herdr-cockpit/issues/48",
      },
      {
        attempt: 2,
        kind: "fix",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-fix-48",
        started_at: "2026-12-31T22:11:00Z",
        state: "active",
        terminal_id: "t-fix-48",
        updated_at: "2026-12-31T22:28:00Z",
        work_id: "github:SebastienElet/herdr-cockpit/pull/88",
      },
      {
        attempt: 1,
        kind: "ticket",
        repo: "SebastienElet/pollen",
        run_id: "run-pollen-12",
        started_at: "2026-12-31T22:01:00Z",
        state: "active",
        terminal_id: "t-pollen",
        updated_at: "2026-12-31T22:29:00Z",
        work_id: "github:SebastienElet/pollen/issues/12",
      },
      {
        attempt: 1,
        kind: "ticket",
        repo: "SebastienElet/dotfiles",
        run_id: "run-done-7",
        started_at: "2026-12-31T19:00:00Z",
        state: "finished",
        terminal_id: "t-done",
        updated_at: "2026-12-31T21:01:00Z",
        work_id: "github:SebastienElet/dotfiles/issues/7",
      },
    ],
    tickets: [
      {
        key: "#42",
        pr: null,
        priority: "high",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-wait-42",
        state: "started",
        title: "Clarifier les raccourcis",
        updated_at: "2026-12-31T22:16:00Z",
        url: "https://github.com/SebastienElet/herdr-cockpit/issues/42",
        work_id: "github:SebastienElet/herdr-cockpit/issues/42",
      },
      {
        key: "#46",
        pr: null,
        priority: "medium",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-46",
        state: "started",
        title: "Statut des corrections",
        updated_at: "2026-12-31T22:29:00Z",
        url: "https://github.com/SebastienElet/herdr-cockpit/issues/46",
        work_id: "github:SebastienElet/herdr-cockpit/issues/46",
      },
      {
        key: "#48",
        pr: {
          ci: "fail",
          head_sha: "abc1234",
          mergeable: "mergeable",
          number: 88,
          review: "changes-needed",
          state: "open",
          unresolved_threads: 1,
          url: "https://github.com/SebastienElet/herdr-cockpit/pull/88",
        },
        priority: "medium",
        repo: "SebastienElet/herdr-cockpit",
        run_id: "run-48-initial",
        state: "started",
        title: "Regrouper ticket et correctif",
        updated_at: "2026-12-31T22:28:00Z",
        url: "https://github.com/SebastienElet/herdr-cockpit/issues/48",
        work_id: "github:SebastienElet/herdr-cockpit/issues/48",
      },
      {
        key: "#12",
        pr: null,
        priority: "low",
        repo: "SebastienElet/pollen",
        run_id: "run-pollen-12",
        state: "started",
        title: "Indexer les notes",
        updated_at: "2026-12-31T22:29:00Z",
        url: "https://github.com/SebastienElet/pollen/issues/12",
        work_id: "github:SebastienElet/pollen/issues/12",
      },
      {
        key: "#7",
        pr: {
          ci: "pass",
          head_sha: "def5678",
          mergeable: "mergeable",
          number: 19,
          review: "approved",
          state: "open",
          unresolved_threads: 0,
          url: "https://github.com/SebastienElet/dotfiles/pull/19",
        },
        priority: "low",
        repo: "SebastienElet/dotfiles",
        run_id: "run-done-7",
        state: "started",
        title: "Ajuster le thème clair",
        updated_at: "2026-12-31T21:01:00Z",
        url: "https://github.com/SebastienElet/dotfiles/issues/7",
        work_id: "github:SebastienElet/dotfiles/issues/7",
      },
    ],
  });

  const spaces = [
    makeSpace({
      folder: "/Users/tester/Code/herdr-cockpit-wt-42",
      id: "sp-42",
      index: 0,
      name: "#42",
    }),
    makeSpace({
      active: true,
      folder: "/Users/tester/Code/herdr-cockpit-wt-46",
      id: "sp-46",
      index: 1,
      name: "#46",
    }),
    makeSpace({
      folder: "/Users/tester/Code/herdr-cockpit-wt-48",
      id: "sp-48",
      index: 2,
      name: "#48",
    }),
    makeSpace({
      folder: "/Users/tester/Code/pollen-wt-12",
      id: "sp-12",
      index: 3,
      name: "#12",
    }),
    makeSpace({
      folder: "/Users/tester/Code/dotfiles-wt-7",
      id: "sp-7",
      index: 4,
      name: "#7",
    }),
    makeSpace({
      folder: "/Users/tester/Code/dotfiles",
      id: "sp-dotfiles-main",
      index: 5,
      name: "dotfiles",
    }),
  ];

  const agents = [
    makeAgent({
      address: "t-wait",
      pane: "p-wait",
      since: NOW_MS - 15 * 60 * 1000,
      space: "sp-42",
      space_name: "#42",
      status: "blocked",
    }),
    makeAgent({
      address: "t-46",
      focused: true,
      pane: "p-46",
      since: NOW_MS - 60 * 60 * 1000,
      space: "sp-46",
      space_name: "#46",
      status: "working",
    }),
    makeAgent({
      address: "t-fix-48",
      pane: "p-fix-48",
      since: NOW_MS - 20 * 60 * 1000,
      space: "sp-48",
      space_name: "#48",
      status: "working",
    }),
    makeAgent({
      address: "t-pollen",
      pane: "p-pollen",
      since: NOW_MS - 30 * 60 * 1000,
      space: "sp-12",
      space_name: "#12",
      status: "working",
    }),
    makeAgent({
      address: "t-done",
      pane: "p-done",
      since: NOW_MS - 90 * 60 * 1000,
      space: "sp-7",
      space_name: "#7",
      status: "done",
    }),
  ];

  const terminals = [
    { address: "t-wait", state: "running", status: "blocked" },
    { address: "t-46", state: "running", status: "working" },
    { address: "t-fix-48", state: "running", status: "working" },
    { address: "t-pollen", state: "running", status: "working" },
    { address: "t-done", state: "running", status: "done" },
  ];

  return { agents, spaces, state, terminals };
}

describe("unified sidebar view model", () => {
  test("detects sidebar mode from mod props without affecting default cockpit view", () => {
    expect(isSidebarMode(null)).toBe(false);
    expect(isSidebarMode({})).toBe(false);
    expect(isSidebarMode({ tab: "tickets" })).toBe(false);
    expect(isSidebarMode({ mode: "sidebar" })).toBe(true);
    expect(isSidebarMode({ view: "sidebar" })).toBe(true);
  });

  test("renders v2-1 groups with counts, written statuses, project, age, and sober palette in fr", () => {
    const fixture = buildV21FixtureInput();
    const frVm = buildSidebarViewModel({
      ...fixture,
      focused: { pane: "p-46", space: "sp-46", terminal: "t-46" },
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
    });

    expect(frVm.locale).toBe("fr");
    expect(frVm.visibleGroups.map((group) => group.heading)).toEqual([
      "T'attend (1)",
      "En cours (3)",
      "Terminé (1)",
    ]);
    expect(frVm.visibleGroups.map((group) => group.colorToken)).toEqual([
      "blocked",
      "muted",
      "muted",
    ]);

    const [waitingGroup, runningGroup, doneGroup] = frVm.visibleGroups;
    const [waitingRow] = waitingGroup?.rows ?? [];
    expect(waitingRow).toMatchObject({
      active: false,
      ageText: "15 min",
      attention: true,
      backgroundToken: null,
      clickAction: { args: { terminal: "t-wait" }, command: "pane.focus" },
      colorToken: "blocked",
      detailText: "herdr-cockpit · T'attend",
      title: "#42 Clarifier les raccourcis",
    });

    const [row46, rowPollen, rowFix48] = runningGroup?.rows ?? [];
    expect(row46).toMatchObject({
      active: true,
      ageText: "1 h",
      attention: false,
      backgroundToken: "selected",
      clickAction: { args: { terminal: "t-46" }, command: "pane.focus" },
      colorToken: "muted",
      detailText: "herdr-cockpit · En cours",
      title: "#46 Statut des corrections",
    });
    expect(rowPollen?.title).toBe("#12 Indexer les notes");
    expect(rowFix48).toMatchObject({
      clickAction: { args: { terminal: "t-fix-48" }, command: "pane.focus" },
      colorToken: "muted",
      detailText: "herdr-cockpit · Correction en cours",
      isFixing: true,
      statusText: "Correction en cours",
      title: "#48 Regrouper ticket et correctif",
    });

    const [doneRow] = doneGroup?.rows ?? [];
    expect(doneRow).toMatchObject({
      ageText: "1 h",
      attention: false,
      clickAction: { args: { terminal: "t-done" }, command: "pane.focus" },
      colorToken: "muted",
      detailText: "dotfiles · Terminé",
      title: "#7 Ajuster le thème clair",
    });
    expect(frVm.otherSpaces.count).toBe(1);
    expect(frVm.otherSpaces.items[0]?.name).toBe("dotfiles");
  });

  test("renders v2-1 groups and written statuses in default en locale", () => {
    const fixture = buildV21FixtureInput();
    const enVm = buildSidebarViewModel({
      ...fixture,
      focused: { pane: "p-46", space: "sp-46", terminal: "t-46" },
      locale: "en",
      nowMs: NOW_MS,
      parsedKind: "ready",
    });

    expect(enVm.locale).toBe("en");
    expect(enVm.visibleGroups.map((group) => group.heading)).toEqual([
      "Waiting for you (1)",
      "In progress (3)",
      "Done (1)",
    ]);
    const [, runningGroup] = enVm.visibleGroups;
    const [row46, , rowFix48] = runningGroup?.rows ?? [];
    expect(row46).toMatchObject({
      ageText: "1h",
      detailText: "herdr-cockpit · In progress",
    });
    expect(rowFix48).toMatchObject({
      detailText: "herdr-cockpit · Fixing",
      isFixing: true,
    });
  });

  test("reflects pending stop and undo restoration from #52 in grouped counts", () => {
    const fixture = buildV21FixtureInput();
    const stoppedVm = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      pendingStops: [
        {
          fingerprint: "fp-wait-1",
          kind: "close",
          runId: "run-wait-42",
          staged: { previous_state: "active", run_id: "run-wait-42" },
          status: "pending",
          terminalId: "t-wait",
        },
      ],
    });
    expect(stoppedVm.visibleGroups.map((group) => group.heading)).toEqual([
      "En cours (3)",
      "Terminé (2)",
    ]);

    const undoneVm = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      pendingStops: [
        {
          fingerprint: "fp-wait-1",
          kind: "close",
          runId: "run-wait-42",
          staged: { previous_state: "active", run_id: "run-wait-42" },
          status: "undoing",
          terminalId: "t-wait",
        },
      ],
    });
    expect(undoneVm.visibleGroups.map((group) => group.heading)).toEqual([
      "T'attend (1)",
      "En cours (3)",
      "Terminé (1)",
    ]);
  });

  test("filters work items by title, ticket key, and project (case and accent insensitive)", () => {
    const fixture = buildV21FixtureInput();

    expect(normalizeSearchText("  Thème   Clair ")).toBe("theme clair");

    const byProject = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "pollen",
    });
    expect(byProject.isFiltered).toBe(true);
    expect(byProject.visibleCount).toBe(1);
    expect(byProject.visibleGroups.map((group) => group.heading)).toEqual([
      "En cours (1)",
    ]);
    expect(byProject.orderedRows[0]?.title).toBe("#12 Indexer les notes");

    const byAccentTitle = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "theme clair",
    });
    expect(byAccentTitle.visibleGroups.map((group) => group.heading)).toEqual([
      "Terminé (1)",
    ]);
    expect(byAccentTitle.orderedRows[0]?.title).toBe(
      "#7 Ajuster le thème clair",
    );

    const byMultiToken = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "herdr-cockpit #46",
    });
    expect(byMultiToken.visibleCount).toBe(1);
    expect(byMultiToken.orderedRows[0]?.title).toBe(
      "#46 Statut des corrections",
    );

    const noMatches = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "nonexistent-project",
    });
    expect(noMatches.visibleCount).toBe(0);
    expect(noMatches.visibleGroups).toEqual([]);
    expect(noMatches.emptyKind).toBe("no_matches");
  });

  test("highlights only the focused work item and avoids double-highlighting sibling agents in the same space", () => {
    const state = makeBaseState();
    const sharedSpace = makeSpace({
      active: true,
      folder: "/Users/tester/Code/pollen",
      id: "sp-shared",
      name: "pollen",
    });
    const agents = [
      makeAgent({
        address: "t-a",
        focused: false,
        pane: "p-a",
        pane_name: "Agent A",
        space: "sp-shared",
        space_name: "pollen",
        status: "working",
      }),
      makeAgent({
        address: "t-b",
        focused: false,
        pane: "p-b",
        pane_name: "Agent B",
        space: "sp-shared",
        space_name: "pollen",
        status: "working",
      }),
    ];
    const terminals = [
      { address: "t-a", state: "running", status: "working" },
      { address: "t-b", state: "running", status: "working" },
    ];

    const focusedB = buildSidebarViewModel({
      agents,
      focused: { pane: "p-b", space: "sp-shared", terminal: "t-b" },
      locale: "en",
      nowMs: NOW_MS,
      parsedKind: "ready",
      spaces: [sharedSpace],
      state,
      terminals,
    });
    expect(focusedB.activeItemId).toBe("agent:t-b");
    expect(
      focusedB.orderedRows.filter((row) => row.active).map((row) => row.id),
    ).toEqual(["agent:t-b"]);

    const unfocusedShared = buildSidebarViewModel({
      agents,
      focused: { pane: "p-other", space: "sp-shared", terminal: null },
      locale: "en",
      nowMs: NOW_MS,
      parsedKind: "ready",
      spaces: [sharedSpace],
      state,
      terminals,
    });
    expect(unfocusedShared.activeItemId).toBeNull();
    expect(unfocusedShared.orderedRows.filter((row) => row.active)).toEqual([]);

    const uniqueSpaceDone = buildSidebarViewModel({
      agents: [],
      focused: { pane: "p-shell", space: "sp-7", terminal: null },
      locale: "en",
      nowMs: NOW_MS,
      parsedKind: "ready",
      spaces: [
        makeSpace({
          active: true,
          folder: "/Users/tester/Code/dotfiles-wt-7",
          id: "sp-7",
          name: "#7",
        }),
      ],
      state: makeBaseState({
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "SebastienElet/dotfiles",
            run_id: "run-7",
            started_at: "2026-12-31T20:00:00Z",
            state: "finished",
            terminal_id: null,
            updated_at: "2026-12-31T21:00:00Z",
            work_id: "github:SebastienElet/dotfiles/issues/7",
          },
        ],
        tickets: [
          {
            key: "#7",
            pr: null,
            priority: "low",
            repo: "SebastienElet/dotfiles",
            run_id: "run-7",
            state: "started",
            title: "Done task",
            updated_at: "2026-12-31T21:00:00Z",
            url: "https://github.com/SebastienElet/dotfiles/issues/7",
            work_id: "github:SebastienElet/dotfiles/issues/7",
          },
        ],
      }),
      terminals: [],
    });
    expect(uniqueSpaceDone.activeItemId).toBe(
      "github:SebastienElet/dotfiles/issues/7",
    );
    expect(uniqueSpaceDone.orderedRows[0]?.backgroundToken).toBe("selected");
  });

  test("resolves click actions to pane.focus, falls back to space.select when terminal unavailable or hc down", () => {
    expect(
      resolveWorkItemClickAction(
        { spaceId: "sp-1", terminalId: "t-46" },
        { hcDown: false },
      ),
    ).toEqual({
      args: { terminal: "t-46" },
      command: "pane.focus",
    });

    expect(
      resolveWorkItemClickAction(
        { spaceId: "sp-1", terminalId: "t-46" },
        { hcDown: true },
      ),
    ).toEqual({
      args: { id: "sp-1" },
      command: "space.select",
    });

    expect(
      resolveWorkItemClickAction(
        { spaceId: "sp-7", terminalId: null },
        { hcDown: false },
      ),
    ).toEqual({
      args: { id: "sp-7" },
      command: "space.select",
    });

    expect(
      resolveWorkItemClickAction(
        { spaceId: null, terminalId: null },
        { hcDown: false },
      ),
    ).toBeNull();

    expect(
      resolveWorkItemClickAction(
        { spaceId: null, terminalId: "t-46" },
        { hcDown: true },
      ),
    ).toBeNull();
  });

  test("surfaces attention-colored alerts for hcDown, stale state, and unreadable state", () => {
    const hcDownVm = buildSidebarViewModel({
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      state: makeBaseState({
        sources: {
          hc: {
            complete: false,
            error: "connection refused",
            observed_at: "2026-12-31T22:29:58Z",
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
      }),
    });
    expect(hcDownVm.hcDown).toBe(true);
    expect(hcDownVm.alerts).toEqual([
      {
        colorToken: "blocked",
        id: "hc_down",
        text: "Herdr Core indisponible",
        tone: "attention",
      },
    ]);

    const staleVm = buildSidebarViewModel({
      locale: "en",
      nowMs: NOW_MS + 20 * 60 * 1000,
      parsedKind: "ready",
      state: makeBaseState(),
    });
    expect(staleVm.stale).toBe(true);
    expect(staleVm.alerts[0]?.id).toBe("stale");
    expect(staleVm.alerts[0]?.colorToken).toBe("blocked");

    const invalidVm = buildSidebarViewModel({
      locale: "en",
      nowMs: NOW_MS,
      parseError: "Unexpected token",
      parsedKind: "invalid",
      state: null,
    });
    expect(invalidVm.alerts[0]).toEqual({
      colorToken: "blocked",
      id: "invalid_state",
      text: "state.json unreadable: Unexpected token",
      tone: "attention",
    });
  });

  test("registers unified sidebar preview entries in mods/cockpit/mod.json without removing existing commands", () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as {
      readonly palette: readonly Readonly<{
        readonly command: string;
        readonly args?: Readonly<Record<string, unknown>>;
      }>[];
    };

    expect(manifest.palette.some((entry) => entry.command === "mod.open")).toBe(
      true,
    );
    expect(
      manifest.palette.some(
        (entry) => entry.command === "cockpit.preview-sidebar",
      ),
    ).toBe(true);
    expect(
      manifest.palette.some(
        (entry) =>
          entry.command === "tab.new" &&
          (entry.args?.props as Readonly<Record<string, unknown>> | undefined)
            ?.mode === "sidebar",
      ),
    ).toBe(true);
  });

  test("groups untracked spaces in collapsed Other spaces / Autres espaces by default and toggles open/closed", () => {
    const fixture = buildV21FixtureInput();
    const extraSpaces = [
      ...fixture.spaces,
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/herdr-search",
        id: "sp-herdr-search",
        index: 6,
        name: "herdr-search",
      }),
      makeSpace({
        branch: "feat/index",
        folder: "/Users/tester/Code/pollen",
        id: "sp-pollen-root",
        index: 7,
        name: "pollen",
      }),
      makeSpace({
        branch: null,
        folder: "/Users/tester/Code/assertledger",
        id: "sp-assertledger",
        index: 8,
        name: "assertledger",
      }),
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/notes",
        id: "sp-notes",
        index: 9,
        machine: "devbox",
        name: "notes",
      }),
    ];

    const collapsedFr = buildSidebarViewModel({
      ...fixture,
      focused: { pane: "p-46", space: "sp-46", terminal: "t-46" },
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      spaces: extraSpaces,
    });

    expect(collapsedFr.otherSpaces).toMatchObject({
      arrow: "▸",
      colorToken: "muted",
      count: 5,
      expanded: false,
      heading: "Autres espaces (5)",
      label: "Autres espaces",
      summary: "dotfiles · herdr-search, pollen, assertledger…",
      toggleable: true,
      totalCount: 5,
      visible: true,
    });
    expect(collapsedFr.otherSpaces.rows.map((row) => row.name)).toEqual([
      "dotfiles",
      "herdr-search",
      "pollen",
      "assertledger",
      "notes",
    ]);

    const expandedEn = buildSidebarViewModel({
      ...fixture,
      agents: fixture.agents.map((agent) => ({ ...agent, focused: false })),
      focused: { pane: null, space: "sp-herdr-search", terminal: null },
      locale: "en",
      nowMs: NOW_MS,
      otherSpacesExpanded: true,
      parsedKind: "ready",
      spaces: extraSpaces.map((space) => ({
        ...space,
        active: space.id === "sp-herdr-search",
      })),
    });

    expect(expandedEn.otherSpaces).toMatchObject({
      arrow: "▾",
      colorToken: "muted",
      count: 5,
      expanded: true,
      heading: "Other spaces (5)",
      label: "Other spaces",
      toggleable: true,
      visible: true,
    });
    expect(expandedEn.activeItemId).toBeNull();
    expect(expandedEn.otherSpaces.rows[1]).toMatchObject({
      active: true,
      backgroundToken: "selected",
      clickAction: { args: { id: "sp-herdr-search" }, command: "space.select" },
      clickable: true,
      colorToken: "muted",
      detailText: "main",
      id: "sp-herdr-search",
      name: "herdr-search",
      spaceId: "sp-herdr-search",
    });
    expect(expandedEn.otherSpaces.rows[4]).toMatchObject({
      active: false,
      backgroundToken: null,
      detailText: "devbox · main",
      id: "sp-notes",
      name: "notes",
    });
    expect(resolveOtherSpaceClickAction({ id: "sp-assertledger" })).toEqual({
      args: { id: "sp-assertledger" },
      command: "space.select",
    });
    expect(resolveOtherSpaceClickAction({ id: "" })).toBeNull();

    const recollapsed = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      otherSpacesExpanded: false,
      parsedKind: "ready",
      spaces: extraSpaces,
    });
    expect(recollapsed.otherSpaces.expanded).toBe(false);
    expect(recollapsed.otherSpaces.arrow).toBe("▸");
  });

  test("finds untracked spaces in search, auto-expands matches, and avoids matching home path prefixes", () => {
    const fixture = buildV21FixtureInput();
    const extraSpaces = [
      ...fixture.spaces,
      makeSpace({
        branch: "main",
        folder: "/Users/tester/Code/herdr-search",
        id: "sp-herdr-search",
        index: 6,
        name: "herdr-search",
      }),
      makeSpace({
        branch: "feat/résumé",
        folder: "/Users/tester/Code/brain",
        id: "sp-notes",
        index: 7,
        machine: "studio",
        name: "Idées",
      }),
    ];

    const byNameOnly = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      otherSpacesExpanded: false,
      parsedKind: "ready",
      query: "herdr-search",
      spaces: extraSpaces,
    });
    expect(byNameOnly.isFiltered).toBe(true);
    expect(byNameOnly.visibleGroups).toEqual([]);
    expect(byNameOnly.emptyKind).toBe("none");
    expect(byNameOnly.otherSpaces).toMatchObject({
      arrow: "▾",
      count: 1,
      expanded: true,
      heading: "Autres espaces (1)",
      toggleable: false,
      totalCount: 3,
      visible: true,
    });
    expect(byNameOnly.otherSpaces.rows[0]).toMatchObject({
      clickAction: { args: { id: "sp-herdr-search" }, command: "space.select" },
      id: "sp-herdr-search",
      name: "herdr-search",
    });

    const byAccentAndFolder = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "idees brain",
      spaces: extraSpaces,
    });
    expect(byAccentAndFolder.emptyKind).toBe("none");
    expect(byAccentAndFolder.otherSpaces.rows.map((row) => row.id)).toEqual([
      "sp-notes",
    ]);

    expect(
      matchesOtherSpaceQuery(
        {
          branch: "main",
          folder: "/Users/tester/Code/dotfiles",
          name: "dotfiles",
        },
        "tester",
      ),
    ).toBe(false);

    const byPrefix = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
      query: "tester",
      spaces: extraSpaces,
    });
    expect(byPrefix.emptyKind).toBe("no_matches");
    expect(byPrefix.otherSpaces.visible).toBe(false);

    const cleared = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      otherSpacesExpanded: false,
      parsedKind: "ready",
      query: "",
      spaces: extraSpaces,
    });
    expect(cleared.otherSpaces.expanded).toBe(false);
    expect(cleared.otherSpaces.count).toBe(3);
  });

  test("moves an untracked space into Waiting for you / T'attend when it starts waiting and keeps every space accessible", () => {
    const baseSpaces = [
      makeSpace({
        folder: "/Users/tester/Code/dotfiles",
        id: "sp-dotfiles",
        index: 0,
        name: "dotfiles",
        status: null,
      }),
      makeSpace({
        folder: "/Users/tester/Code/herdr-search",
        id: "sp-search",
        index: 1,
        name: "herdr-search",
        status: "blocked",
      }),
      makeSpace({
        folder: "/Users/tester/Code/assertledger",
        id: "sp-assertledger",
        index: 2,
        name: "assertledger",
        status: null,
      }),
    ];

    const vm = buildSidebarViewModel({
      agents: [],
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "missing",
      spaces: baseSpaces,
      state: null,
      terminals: [],
    });

    expect(vm.visibleGroups.map((group) => group.heading)).toEqual([
      "T'attend (1)",
    ]);
    expect(vm.visibleGroups[0]?.rows[0]).toMatchObject({
      attention: true,
      clickAction: { args: { id: "sp-search" }, command: "space.select" },
      colorToken: "blocked",
      spaceId: "sp-search",
      title: "herdr-search",
    });
    expect(vm.otherSpaces.rows.map((row) => row.spaceId)).toEqual([
      "sp-dotfiles",
      "sp-assertledger",
    ]);

    const reachableSpaceIds = new Set([
      ...vm.orderedRows
        .filter((row) => row.clickable && row.spaceId !== null)
        .map((row) => row.spaceId),
      ...vm.otherSpaces.rows
        .filter((row) => row.clickable)
        .map((row) => row.spaceId),
    ]);
    for (const space of baseSpaces) {
      expect(reachableSpaceIds.has(String(space.id))).toBe(true);
    }

    const noWorkVm = buildSidebarViewModel({
      agents: [],
      locale: "en",
      nowMs: NOW_MS,
      parsedKind: "ready",
      spaces: [
        makeSpace({
          folder: "/Users/tester/Code/dotfiles",
          id: "sp-dotfiles",
          index: 0,
          name: "dotfiles",
        }),
      ],
      state: makeBaseState(),
      terminals: [],
    });
    expect(noWorkVm.emptyKind).toBe("empty");
    expect(noWorkVm.otherSpaces.visible).toBe(true);
    expect(noWorkVm.otherSpaces.expanded).toBe(false);
    expect(noWorkVm.otherSpaces.rows[0]?.clickAction).toEqual({
      args: { id: "sp-dotfiles" },
      command: "space.select",
    });
  });

  test("detects folded rail mode from sidebar layout width (< 160px) and avoids leaking into preview overlays", () => {
    const foldedLayout = {
      children: [
        { id: "sidebar", size: { px: 76 } },
        {
          id: "work",
          children: [{ id: "sheet-left-margin", size: { px: 8 } }],
        },
      ],
      id: "root",
    };
    const expandedLayout = {
      children: [{ id: "sidebar", size: { px: 268 } }],
      id: "root",
    };
    const thresholdLayout = {
      children: [{ id: "sidebar", size: { px: SIDEBAR_EXPANDED_MIN_PX } }],
      id: "root",
    };

    expect(findLayoutNode(foldedLayout, "sidebar")).toEqual({
      id: "sidebar",
      size: { px: 76 },
    });
    expect(findLayoutNode(foldedLayout, "missing")).toBeNull();
    expect(isExpandedSidebarWidth(76)).toBe(false);
    expect(isExpandedSidebarWidth(159)).toBe(false);
    expect(isExpandedSidebarWidth(160)).toBe(true);
    expect(isExpandedSidebarWidth(null)).toBe(false);

    expect(resolveSidebarRailState(foldedLayout)).toEqual({
      canExpand: true,
      narrow: true,
      sidebarWidth: 76,
    });
    expect(resolveSidebarRailState(expandedLayout)).toEqual({
      canExpand: false,
      narrow: false,
      sidebarWidth: 268,
    });
    expect(resolveSidebarRailState(thresholdLayout)).toEqual({
      canExpand: false,
      narrow: false,
      sidebarWidth: 160,
    });

    expect(
      resolveSidebarRailState(foldedLayout, {
        isOverlay: true,
        isPreview: true,
        measuredWidth: 280,
      }),
    ).toEqual({
      canExpand: false,
      narrow: false,
      sidebarWidth: 280,
    });
    expect(
      resolveSidebarRailState(foldedLayout, {
        isPreview: true,
        measuredWidth: 92,
      }),
    ).toEqual({
      canExpand: false,
      narrow: true,
      sidebarWidth: 92,
    });
    expect(resolveSidebarRailState(null)).toEqual({
      canExpand: false,
      narrow: false,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    });
  });

  test("resolves expand sidebar commands using remembered layout width and falls back to 268px", () => {
    const foldedLayout = {
      children: [
        { id: "sidebar", size: { px: 76 } },
        { id: "sheet-left-margin", size: { px: 8 } },
      ],
      cloned_from: { name: "main" },
      id: "root",
    };

    const sharedStore: Record<string, unknown> = {
      layout: "cockpit-usage",
      [sidebarWidthKey("cockpit-usage")]: 312,
    };
    expect(
      resolveExpandSidebarCommands(foldedLayout, (key) => sharedStore[key]),
    ).toEqual([{ args: { id: "sidebar", px: 312 }, command: "layout.resize" }]);

    const clonedStore: Record<string, unknown> = {
      layout: "cockpit-usage",
      [sidebarWidthKey("main")]: 290,
    };
    expect(
      resolveExpandSidebarCommands(foldedLayout, (key) => clonedStore[key]),
    ).toEqual([{ args: { id: "sidebar", px: 290 }, command: "layout.resize" }]);

    const legacyStore: Record<string, unknown> = {
      layout: "cockpit-usage",
      "sidebar.width": 240,
    };
    expect(
      resolveExpandSidebarCommands(foldedLayout, (key) => legacyStore[key]),
    ).toEqual([{ args: { id: "sidebar", px: 240 }, command: "layout.resize" }]);

    expect(resolveExpandSidebarCommands(foldedLayout)).toEqual([
      {
        args: { id: "sidebar", px: DEFAULT_SIDEBAR_WIDTH },
        command: "layout.resize",
      },
    ]);

    const hiddenLayout = {
      children: [
        { hidden: true, id: "sidebar", size: { px: 268 } },
        { id: "sheet-left-margin", size: { px: 8 } },
      ],
      id: "root",
    };
    expect(resolveExpandSidebarCommands(hiddenLayout)).toEqual([
      { args: { id: "sidebar", px: 268 }, command: "layout.resize" },
      { args: { id: "sidebar" }, command: "layout.show" },
      { args: { id: "sheet-left-margin" }, command: "layout.hide" },
    ]);

    const expandedLayout = {
      children: [{ id: "sidebar", size: { px: 268 } }],
      id: "root",
    };
    expect(resolveExpandSidebarCommands(expandedLayout)).toEqual([]);
    expect(resolveExpandSidebarCommands(null)).toEqual([]);
  });

  test("derives compact rail labels for issue keys, PR keys, tracker keys, and workspace names", () => {
    expect(formatRailLabel({ key: "#42", title: "#42 Clarifier" })).toBe("#42");
    expect(formatRailLabel({ key: "PR #88", title: "PR #88 Merge" })).toBe(
      "#88",
    );
    expect(formatRailLabel({ key: "ENG-12", title: "ENG-12 Auth" })).toBe(
      "E12",
    );
    expect(formatRailLabel({ title: "#308 Code-review" })).toBe("#308");
    expect(formatRailLabel({ name: "herdr-cockpit" })).toBe("HC");
    expect(formatRailLabel({ name: "dotfiles" })).toBe("DO");
    expect(formatRailLabel({})).toBe("•");

    const fixture = buildV21FixtureInput();
    const vm = buildSidebarViewModel({
      ...fixture,
      locale: "fr",
      nowMs: NOW_MS,
      parsedKind: "ready",
    });
    expect(vm.orderedRows.map((row) => row.railLabel)).toEqual([
      "#42",
      "#46",
      "#12",
      "#48",
      "#7",
    ]);
    expect(vm.otherSpaces.rows.map((row) => row.railLabel)).toEqual(["DO"]);
  });
});

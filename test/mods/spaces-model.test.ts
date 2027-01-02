import {
  LAUNCH_TOLERANCE_MS,
  buildSpacesModel,
  isCommandLikeTitle,
  isSidebarMode,
  resolveExpandSidebarCommands,
  resolveSidebarRailState,
} from "../../mods/cockpit/spaces-model.js";
import { describe, expect, test } from "bun:test";

const NOW_MS = Date.parse("2027-01-02T09:00:00Z");

function baseState(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    capacity: {
      active: 0,
      max_active: 3,
      repos: {
        "SebastienElet/dotfiles": {
          active: 0,
          auto_review: false,
          auto_tickets: true,
          checkout: "/Users/sebastien/Code/dotfiles",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "SebastienElet/herdr-cockpit": {
          active: 0,
          auto_review: false,
          auto_tickets: true,
          checkout: "/Users/sebastien/Code/herdr-cockpit",
          max_active: 2,
          public: true,
          trusted: true,
        },
      },
    },
    errors: [],
    generated_at: "2027-01-02T08:59:30Z",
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
        observed_at: "2027-01-02T08:59:30Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2027-01-02T08:59:30Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
    ...overrides,
  };
}

describe("spaces-model (#116)", () => {
  test("recognizes sidebar and spaces props and rejects command-like titles", () => {
    expect(isSidebarMode({ mode: "sidebar" })).toBe(true);
    expect(isSidebarMode({ view: "sidebar" })).toBe(true);
    expect(isSidebarMode({ mode: "spaces" })).toBe(true);
    expect(isSidebarMode({ part: "spaces" })).toBe(true);
    expect(isSidebarMode({ mode: "quick-launch" })).toBe(false);
    expect(isSidebarMode({})).toBe(false);

    expect(isCommandLikeTitle("agy ~/Code/dotfiles")).toBe(true);
    expect(isCommandLikeTitle("agy ~/…")).toBe(true);
    expect(isCommandLikeTitle("codex --model o3")).toBe(true);
    expect(isCommandLikeTitle("claude -p fix")).toBe(true);
    expect(isCommandLikeTitle("/Users/sebastien/Code/dotfiles")).toBe(true);
    expect(isCommandLikeTitle("~/Code/dotfiles")).toBe(true);
    expect(isCommandLikeTitle("sebastien@macbook:~/Code")).toBe(true);
    expect(isCommandLikeTitle("zsh")).toBe(true);
    expect(isCommandLikeTitle("agy")).toBe(true);

    expect(
      isCommandLikeTitle(
        "Spaces : afficher l’état des agents sur chaque worktree",
      ),
    ).toBe(false);
    expect(isCommandLikeTitle("Fix agy launch in worktrees")).toBe(false);
    expect(isCommandLikeTitle("dotfiles")).toBe(false);
  });

  test("groups worktrees under their project checkout, attaches PR by branch, shows grey loader and focuses main agent terminal on click (dotfiles#1138)", () => {
    const wtPath = "/Users/sebastien/.herdr/worktrees/dotfiles/issue-1138";
    const mainPath = "/Users/sebastien/Code/dotfiles";
    const state = baseState({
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
          title: "Restore Spaces and Agents sidebar",
          unresolved_threads: 0,
          updated_at: "2027-01-02T08:58:00Z",
          url: "https://github.com/SebastienElet/dotfiles/pull/1139",
          work_id: "github:SebastienElet/dotfiles/pull/1139",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "SebastienElet/dotfiles",
          run_id: "20270102T085500Z-0f2021",
          sha: null,
          started_at: "2027-01-02T08:55:00Z",
          state: "active",
          terminal_id: "t9s",
          title: "Restore Spaces and Agents sidebar temporarily",
          updated_at: "2027-01-02T08:55:00Z",
          verdict: null,
          work_id: "github:SebastienElet/dotfiles/issues/1138",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#1138",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: "20270102T085500Z-0f2021",
          state: "ready",
          title: "Restore Spaces and Agents sidebar temporarily",
          tracker: "github",
          updated_at: "2027-01-02T08:54:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1138",
          work_id: "github:SebastienElet/dotfiles/issues/1138",
        },
      ],
    });

    const vm = buildSpacesModel({
      agents: [
        {
          address: "t9s",
          app: "antigravity",
          focused: false,
          pane: "p-9s",
          pane_name: null,
          pinned: false,
          program: { agent: true, key: "agy", name: "Antigravity" },
          since: NOW_MS - 300_000,
          space: "sp-dotfiles-1138",
          space_name: "#1138",
          status: "working",
          tab: "tab-9s",
          tab_name: "1",
          title: "agy ~/Code/dotfiles",
        },
      ],
      homeDir: "/Users/sebastien",
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "main",
          folder: mainPath,
          id: "sp-dotfiles",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
        {
          active: false,
          branch: "issue-1138",
          folder: wtPath,
          id: "sp-dotfiles-1138",
          index: 1,
          machine: null,
          name: "agy ~/.herdr/worktrees/dotfiles/issue-1138",
          named: false,
          status: "working",
          tabs: [],
        },
      ],
      state,
      terminals: [
        {
          address: "t9s",
          cwd: wtPath,
          labels: {
            "herdr.space": "sp-dotfiles-1138",
            "work.id": "github:SebastienElet/dotfiles/issues/1138",
            "work.kind": "ticket",
            "work.repo": "SebastienElet/dotfiles",
            "work.run": "20270102T085500Z-0f2021",
          },
          state: "live",
          status: "working",
          where: wtPath,
        },
      ],
    });

    expect(vm.locale).toBe("fr");
    expect(vm.rows).toHaveLength(2);
    const [projectRow, worktreeRow] = vm.rows;
    expect(projectRow).toMatchObject({
      canQuickLaunch: true,
      clickAction: { args: { id: "sp-dotfiles" }, command: "space.select" },
      indicator: "none",
      title: "dotfiles",
      tree: false,
    });
    expect(worktreeRow).toMatchObject({
      clickAction: { args: { terminal: "t9s" }, command: "pane.focus" },
      indicator: "working",
      title: "#1138 Restore Spaces and Agents sidebar temporarily",
      tree: true,
    });
    expect(worktreeRow?.pr?.number).toBe(1139);
    expect(worktreeRow?.ticket?.key).toBe("#1138");
  });

  test("collapses two agents and sub-agents in the same worktree into one row and prioritizes red dot over grey loader", () => {
    const wtPath = "/Users/sebastien/.herdr/worktrees/herdr-cockpit/issue-116";
    const vm = buildSpacesModel({
      agents: [
        {
          address: "t-main",
          focused: false,
          pane: "p-main",
          program: { agent: true, key: "agy", name: "Antigravity" },
          since: NOW_MS - 60_000,
          space: "sp-wt-1",
          space_name: "#116",
          status: "working",
          tab: "tab-1",
          title: "Working",
        },
        {
          address: "t-peer",
          focused: false,
          pane: "p-peer",
          program: { agent: true, key: "codex", name: "Codex" },
          since: NOW_MS - 30_000,
          space: "sp-wt-2",
          space_name: "#116-peer",
          status: "blocked",
          tab: "tab-2",
          title: "Needs input",
        },
      ],
      homeDir: "/Users/sebastien",
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "main",
          folder: "/Users/sebastien/Code/herdr-cockpit",
          id: "sp-cockpit",
          index: 0,
          machine: null,
          name: "herdr-cockpit",
          named: true,
          status: null,
          tabs: [],
        },
        {
          active: false,
          branch: "issue-116",
          folder: wtPath,
          id: "sp-wt-1",
          index: 1,
          machine: null,
          name: "#116",
          named: true,
          status: "working",
          tabs: [],
        },
        {
          active: false,
          branch: "issue-116",
          folder: wtPath,
          id: "sp-wt-2",
          index: 2,
          machine: null,
          name: "#116 extra",
          named: true,
          status: "blocked",
          tabs: [],
        },
      ],
      state: baseState(),
      terminals: [
        {
          address: "t-main",
          cwd: wtPath,
          labels: { "herdr.space": "sp-wt-1" },
          state: "live",
          status: "working",
          where: wtPath,
        },
        {
          address: "t-peer",
          cwd: wtPath,
          labels: { "herdr.space": "sp-wt-2" },
          state: "live",
          status: "blocked",
          where: wtPath,
        },
        {
          address: "t-sub",
          cwd: "/tmp/somewhere-else",
          parent: "t-main",
          state: "live",
          status: "working",
        },
      ],
    });

    const wtRows = vm.rows.filter((row) => row.tree);
    expect(wtRows).toHaveLength(1);
    const [wtRow] = wtRows;
    if (!wtRow) {
      throw new Error("expected 1 worktree row");
    }
    expect(wtRow.indicator).toBe("waiting");
    expect(wtRow.terminalIds).toContain("t-main");
    expect(wtRow.terminalIds).toContain("t-peer");
    expect(wtRow.terminalIds).toContain("t-sub");
    expect(wtRow.clickAction).toEqual({
      args: { terminal: "t-peer" },
      command: "pane.focus",
    });

    const subBlockedVm = buildSpacesModel({
      agents: [
        {
          address: "t-main",
          focused: false,
          pane: "p-main",
          program: { agent: true, key: "agy", name: "Antigravity" },
          since: NOW_MS - 60_000,
          space: "sp-wt-1",
          space_name: "#116",
          status: "working",
          tab: "tab-1",
          title: "Working",
        },
      ],
      homeDir: "/Users/sebastien",
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "issue-116",
          folder: wtPath,
          id: "sp-wt-1",
          index: 0,
          machine: null,
          name: "#116",
          named: true,
          status: "working",
          tabs: [],
        },
      ],
      state: baseState(),
      terminals: [
        {
          address: "t-main",
          cwd: wtPath,
          labels: { "herdr.space": "sp-wt-1" },
          state: "live",
          status: "working",
          where: wtPath,
        },
        {
          address: "t-sub",
          cwd: "/tmp/other",
          parent: "t-main",
          state: "live",
          status: "blocked",
        },
      ],
    });
    const subRow = subBlockedVm.rows.find((row) => row.tree);
    expect(subRow?.indicator).toBe("waiting");
    expect(subRow?.clickAction).toEqual({
      args: { terminal: "t-main" },
      command: "pane.focus",
    });
  });

  test("enforces 2-minute launch tolerance and shows no loader for reserved or inactive runs after > 5 minutes", () => {
    expect(LAUNCH_TOLERANCE_MS).toBe(120_000);
    const wtPath = "/Users/sebastien/.herdr/worktrees/dotfiles/issue-120";
    const spaces = [
      {
        active: false,
        branch: "issue-120",
        folder: wtPath,
        id: "sp-120",
        index: 0,
        machine: null,
        name: "#120",
        named: true,
        status: null,
        tabs: [],
      },
    ];

    const withinTolerance = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces,
      state: baseState({
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "SebastienElet/dotfiles",
            run_id: "20270102T085830Z-fresh1",
            sha: null,
            started_at: "2027-01-02T08:58:30Z",
            state: "reserved",
            terminal_id: null,
            title: "Freshly reserved ticket",
            updated_at: "2027-01-02T08:58:30Z",
            verdict: null,
            work_id: "github:SebastienElet/dotfiles/issues/120",
          },
        ],
      }),
      terminals: [],
    });
    expect(withinTolerance.rows.find((row) => row.tree)?.indicator).toBe(
      "working",
    );

    const staleReserved = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces,
      state: baseState({
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "SebastienElet/dotfiles",
            run_id: "20270102T085400Z-stale1",
            sha: null,
            started_at: "2027-01-02T08:54:00Z",
            state: "reserved",
            terminal_id: null,
            title: "Stale reserved ticket",
            updated_at: "2027-01-02T08:54:00Z",
            verdict: null,
            work_id: "github:SebastienElet/dotfiles/issues/120",
          },
        ],
      }),
      terminals: [],
    });
    expect(staleReserved.rows.find((row) => row.tree)?.indicator).toBe("none");

    const activeWithoutWorkingAgent = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces,
      state: baseState({
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "SebastienElet/dotfiles",
            run_id: "20270102T085400Z-stale2",
            sha: null,
            started_at: "2027-01-02T08:54:00Z",
            state: "active",
            terminal_id: "t-ghost",
            title: "Active run without working agent",
            updated_at: "2027-01-02T08:54:00Z",
            verdict: null,
            work_id: "github:SebastienElet/dotfiles/issues/120",
          },
        ],
      }),
      terminals: [],
    });
    expect(
      activeWithoutWorkingAgent.rows.find((row) => row.tree)?.indicator,
    ).toBe("none");
  });

  test("preserves explicit persisted run title after ticket closes, shows no indicator on finished work, and removes row when pruned", () => {
    const wtPath = "/Users/sebastien/.herdr/worktrees/dotfiles/issue-1138";
    const closedState = baseState({
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "SebastienElet/dotfiles",
          run_id: "20270102T082947Z-0f2021",
          sha: null,
          started_at: "2027-01-02T08:29:47Z",
          state: "closed",
          terminal_id: "t9s",
          title: "Rétablir la barre Spaces temporairement",
          updated_at: "2027-01-02T08:45:00Z",
          verdict: null,
          work_id: "github:SebastienElet/dotfiles/issues/1138",
        },
      ],
      tickets: [],
    });

    const stillVisible = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "main",
          folder: "/Users/sebastien/Code/dotfiles",
          id: "sp-dotfiles",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
        {
          active: false,
          branch: "issue-1138",
          folder: wtPath,
          id: "sp-dotfiles-1138",
          index: 1,
          machine: null,
          name: "agy ~/Code/dotfiles",
          named: false,
          status: "done",
          tabs: [],
        },
      ],
      state: closedState,
      terminals: [],
    });

    const wtRow = stillVisible.rows.find((row) => row.tree);
    expect(wtRow?.title).toBe("#1138 Rétablir la barre Spaces temporairement");
    expect(wtRow?.indicator).toBe("none");

    const afterPrune = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "main",
          folder: "/Users/sebastien/Code/dotfiles",
          id: "sp-dotfiles",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
      ],
      state: closedState,
      terminals: [],
    });
    expect(afterPrune.rows).toHaveLength(1);
    expect(afterPrune.rows[0]?.title).toBe("dotfiles");
  });

  test("keeps same worktree path separate across distinct machines and attaches agent interventions by reason.work_key", () => {
    const sharedPath = "/Users/sebastien/Code/dotfiles";
    const vm = buildSpacesModel({
      agents: [],
      nowMs: NOW_MS,
      spaces: [
        {
          active: false,
          branch: "issue-42",
          folder: sharedPath,
          id: "sp-local",
          index: 0,
          machine: null,
          name: "#42",
          named: true,
          status: null,
          tabs: [],
        },
        {
          active: false,
          branch: "issue-42",
          folder: sharedPath,
          id: "sp-remote",
          index: 1,
          machine: "devbox",
          name: "#42",
          named: true,
          status: null,
          tabs: [],
        },
      ],
      state: baseState({
        interventions: [
          {
            body: "Terminal finished without PR",
            category: "human_action",
            delivery: "none",
            fingerprint: "0123456789abcdef",
            observed_at: "2027-01-02T08:59:00Z",
            origin: "agent",
            reason: { code: "run_no_pr", work_key: "#42" },
            repo: "SebastienElet/dotfiles",
            terminal_id: null,
            title: "#42 · Finished without PR",
          },
        ],
      }),
      terminals: [
        {
          address: "devbox/t-1",
          cwd: sharedPath,
          labels: { "herdr.space": "sp-remote" },
          state: "live",
          status: "working",
          where: sharedPath,
        },
      ],
    });

    expect(vm.rows).toHaveLength(2);
    const localRow = vm.rows.find((row) => row.spaceId === "sp-local");
    const remoteRow = vm.rows.find((row) => row.spaceId === "sp-remote");
    expect(localRow?.canQuickLaunch).toBe(true);
    expect(remoteRow?.canQuickLaunch).toBe(false);
    expect(remoteRow?.indicator).toBe("working");
    expect(localRow?.indicator).toBe("waiting");
  });

  test("resolves sidebar folded rail state and expand commands", () => {
    const layout = {
      children: [{ id: "sidebar", size: { px: 76 }, type: "column" }],
      id: "root",
      type: "row",
    };
    const rail = resolveSidebarRailState(layout);
    expect(rail.narrow).toBe(true);
    expect(rail.canExpand).toBe(true);

    const commands = resolveExpandSidebarCommands(layout, (key) => {
      if (key === "layout") {
        return "cockpit-usage";
      }
      if (key === JSON.stringify(["sidebar.width", "cockpit-usage"])) {
        return 284;
      }
      return null;
    });
    expect(commands).toEqual([
      { args: { id: "sidebar", px: 284 }, command: "layout.resize" },
    ]);
  });
});

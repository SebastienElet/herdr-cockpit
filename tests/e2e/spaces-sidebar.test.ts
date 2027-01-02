import {
  INCIDENT_BRANCH,
  INCIDENT_NOW,
  INCIDENT_PROJECT_SPACE_ID,
  INCIDENT_SPACE_ID,
  INCIDENT_STARTED_AT,
  TEST_THEME,
  buildIncidentHerdrFixtures,
  buildIncidentProjectPath,
  buildIncidentRun,
  buildIncidentWorktreePath,
  isTerminalOpenCommand,
  mountSidebar,
  projectIncidentState,
} from "./harness.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import type { MountedSidebar } from "./harness.ts";
import { join } from "node:path";
import { parseTimestamp } from "../../src/contracts.ts";
import { tmpdir } from "node:os";

const mounted: MountedSidebar[] = [];
const tempRoots: string[] = [];

function createWorktreeBase(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "cockpit-e2e-spaces-")));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop();
    if (item !== undefined) {
      await item.cleanup();
    }
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("E2E Spaces sidebar (#116 acceptance criteria)", () => {
  test("collapses two agents in the same worktree into one row and shows red dot when one waits for user", async () => {
    const worktreeBase = createWorktreeBase();
    const worktreePath = buildIncidentWorktreePath(worktreeBase);
    const state = projectIncidentState({
      ticketState: "started",
      worktreeBase,
    });
    const herdr = buildIncidentHerdrFixtures(worktreeBase, {
      extraAgents: [
        {
          address: "t-blocked",
          app: "codex",
          focused: false,
          pane: "p-blocked",
          pane_name: null,
          pinned: false,
          program: { agent: true, key: "codex", name: "Codex" },
          seq: 2,
          since: Date.parse(INCIDENT_STARTED_AT) + 10_000,
          space: INCIDENT_SPACE_ID,
          space_name: "#1138",
          status: "blocked",
          tab: "tab-blocked",
          tab_index: 2,
          tab_name: "2",
          title: "Needs approval",
        },
      ],
      extraTerminals: [
        {
          address: "t-blocked",
          cwd: worktreePath,
          labels: { "herdr.space": INCIDENT_SPACE_ID },
          state: "live",
          status: "blocked",
          where: worktreePath,
        },
      ],
    });

    const sidebar = await mountSidebar({
      agents: herdr.agents,
      nowMs: INCIDENT_NOW.getTime(),
      spaces: herdr.spaces,
      state,
      terminals: herdr.terminals,
    });
    mounted.push(sidebar);

    const wtRows = sidebar.visibleWorktreeRows();
    expect(wtRows).toHaveLength(1);
    const [row] = wtRows;
    expect(row?.indicator).toBe("waiting");
    expect(row?.indicatorColor).toBe(TEST_THEME.blocked);

    const commands = row === undefined ? [] : sidebar.clickRow(row);
    expect(
      commands.some((call) => isTerminalOpenCommand(call, "t-blocked")),
    ).toBe(true);
  });

  test("shows no indicator or Terminé group for finished work, preserves explicit title after ticket closes, and disappears on auto-prune", async () => {
    const worktreeBase = createWorktreeBase();
    const projectPath = buildIncidentProjectPath(worktreeBase);
    const worktreePath = buildIncidentWorktreePath(worktreeBase);
    const finishedAt = parseTimestamp("2027-01-02T08:45:00Z");
    if (finishedAt === null) {
      throw new Error("invalid timestamp");
    }

    const closedState = projectIncidentState({
      extraRuns: [
        buildIncidentRun({
          state: "closed",
          terminal_id: null,
          title: "Rétablir la barre Spaces temporairement",
          updated_at: finishedAt,
        }),
      ],
      includeActiveRun: false,
      includeTicket: false,
      now: new Date("2027-01-02T08:50:00Z"),
      worktreeBase,
    });

    const beforePrune = await mountSidebar({
      agents: [],
      nowMs: Date.parse("2027-01-02T08:50:00Z"),
      spaces: [
        {
          active: false,
          branch: "main",
          folder: projectPath,
          id: INCIDENT_PROJECT_SPACE_ID,
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
        {
          active: false,
          branch: INCIDENT_BRANCH,
          folder: worktreePath,
          id: INCIDENT_SPACE_ID,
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
    mounted.push(beforePrune);

    expect(beforePrune.visibleText()).not.toContain("Terminé");
    expect(beforePrune.visibleText()).not.toContain("agy ~/");
    const wtRows = beforePrune.visibleWorktreeRows();
    expect(wtRows).toHaveLength(1);
    expect(wtRows[0]?.indicator).toBe("none");
    expect(wtRows[0]?.text).toBe(
      "#1138 Rétablir la barre Spaces temporairement",
    );

    const afterPrune = await mountSidebar({
      agents: [],
      nowMs: Date.parse("2027-01-02T08:55:00Z"),
      spaces: [
        {
          active: false,
          branch: "main",
          folder: projectPath,
          id: INCIDENT_PROJECT_SPACE_ID,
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
    mounted.push(afterPrune);

    expect(afterPrune.visibleWorktreeRows()).toHaveLength(0);
    expect(afterPrune.visibleText()).not.toContain("#1138");
    expect(afterPrune.visibleText()).not.toContain("Terminé");
  });

  test("shows no loader for reserved or inactive runs older than 5 minutes", async () => {
    const worktreeBase = createWorktreeBase();
    const projectPath = buildIncidentProjectPath(worktreeBase);
    const worktreePath = buildIncidentWorktreePath(worktreeBase);
    const sixMinutesLater = new Date("2027-01-02T08:36:00Z");

    for (const runState of ["reserved", "active"] as const) {
      const state = projectIncidentState({
        extraRuns: [
          buildIncidentRun({
            state: runState,
            terminal_id: runState === "reserved" ? null : "t-missing",
          }),
        ],
        includeActiveRun: false,
        now: sixMinutesLater,
        ticketState: "started",
        worktreeBase,
      });

      const sidebar = await mountSidebar({
        agents: [],
        nowMs: sixMinutesLater.getTime(),
        spaces: [
          {
            active: false,
            branch: "main",
            folder: projectPath,
            id: INCIDENT_PROJECT_SPACE_ID,
            index: 0,
            machine: null,
            name: "dotfiles",
            named: true,
            status: null,
            tabs: [],
          },
          {
            active: false,
            branch: INCIDENT_BRANCH,
            folder: worktreePath,
            id: INCIDENT_SPACE_ID,
            index: 1,
            machine: null,
            name: "#1138",
            named: true,
            status: null,
            tabs: [],
          },
        ],
        state,
        terminals: [],
      });
      mounted.push(sidebar);

      const wtRows = sidebar.visibleWorktreeRows();
      expect(wtRows).toHaveLength(1);
      expect(wtRows[0]?.indicator).toBe("none");
    }
  });

  test("renders all labels in French, offers hover + quick-launch on each project row, and omits separate Agents section", async () => {
    const worktreeBase = createWorktreeBase();
    const herdr = buildIncidentHerdrFixtures(worktreeBase);
    const state = projectIncidentState({
      ticketState: "started",
      worktreeBase,
    });

    const sidebar = await mountSidebar({
      agents: herdr.agents,
      nowMs: INCIDENT_NOW.getTime(),
      spaces: herdr.spaces,
      state,
      terminals: herdr.terminals,
    });
    mounted.push(sidebar);

    const header = sidebar.findNode("spaces-header");
    expect(header).not.toBeNull();
    expect(sidebar.visibleText().startsWith("Espaces")).toBe(true);
    expect(sidebar.findNode("spaces-new-space")?.tooltip).toBe("Nouvel espace");
    expect(sidebar.findNode("agents")).toBeNull();
    expect(sidebar.findNode("sidebar-work-list")).toBeNull();

    const projectRow = sidebar
      .visibleRows()
      .find(
        (row) => !row.isWorktree && row.rowKey === INCIDENT_PROJECT_SPACE_ID,
      );
    expect(projectRow).toBeDefined();
    const plusId = `spaces-project-quick-launch-${INCIDENT_PROJECT_SPACE_ID}`;
    expect(sidebar.findNode(plusId)).toBeNull();

    if (projectRow !== undefined) {
      sidebar.hoverRow(projectRow, true);
    }
    expect(sidebar.findNode(plusId)?.tooltip).toBe(
      "Lancer rapidement un agent dans dotfiles",
    );

    sidebar.clickNode(plusId);
    expect(sidebar.overlayCalls()).toContainEqual({
      height: 430,
      keep: false,
      key: "cockpit-quick-launch",
      kind: "dialog",
      mod: "cockpit",
      props: {
        folder: buildIncidentProjectPath(worktreeBase),
        mode: "quick-launch",
        name: "dotfiles",
        repo: "SebastienElet/dotfiles",
        spaceId: INCIDENT_PROJECT_SPACE_ID,
        stateDir: sidebar.stateDir,
      },
      width: 460,
    });
  });
});

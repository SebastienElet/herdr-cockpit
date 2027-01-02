import {
  INCIDENT_NOW,
  INCIDENT_TERMINAL_ID,
  TEST_THEME,
  buildIncidentHerdrFixtures,
  isTerminalOpenCommand,
  mountSidebar,
  projectIncidentState,
} from "./harness.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import type { MountedSidebar } from "./harness.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";

const mounted: MountedSidebar[] = [];
const tempRoots: string[] = [];

function createWorktreeBase(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "cockpit-e2e-wt-")));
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

describe("E2E Spaces sidebar: auto-launched ticket agent appears with grey loader and opens its terminal on click", () => {
  test("shows an auto-launched working agent with grey loader for both started and ready tickets and focuses its terminal on click", async () => {
    const worktreeBase = createWorktreeBase();
    const herdr = buildIncidentHerdrFixtures(worktreeBase);

    for (const ticketState of ["started", "ready"] as const) {
      const state = projectIncidentState({
        ticketState,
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

      const rows = sidebar.visibleWorktreeRows();
      const matching = rows.filter((row) => row.text.includes("#1138"));
      expect(matching).toHaveLength(1);

      const [row] = matching;
      expect(row).toBeDefined();
      expect(row?.indicator).toBe("working");
      expect(row?.indicatorColor).toBe(TEST_THEME.muted);
      expect(row?.clickable).toBe(true);

      const commands = row === undefined ? [] : sidebar.clickRow(row);
      expect(
        commands.some((call) =>
          isTerminalOpenCommand(call, INCIDENT_TERMINAL_ID),
        ),
      ).toBe(true);
    }
  });

  test("keeps an auto-launched ready ticket visible with grey loader and clickable as soon as its working terminal exists before runs or agents catch up", async () => {
    const worktreeBase = createWorktreeBase();
    const herdr = buildIncidentHerdrFixtures(worktreeBase, {
      includeAgent: false,
    });
    const state = projectIncidentState({
      includeActiveRun: false,
      ticketState: "ready",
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

    const rows = sidebar.visibleWorktreeRows();
    const matching = rows.filter((row) => row.text.includes("#1138"));
    expect(matching).toHaveLength(1);

    const [row] = matching;
    expect(row).toBeDefined();
    expect(row?.indicator).toBe("working");
    expect(row?.indicatorColor).toBe(TEST_THEME.muted);
    expect(row?.clickable).toBe(true);

    const commands = row === undefined ? [] : sidebar.clickRow(row);
    expect(
      commands.some((call) =>
        isTerminalOpenCommand(call, INCIDENT_TERMINAL_ID),
      ),
    ).toBe(true);
  });
});

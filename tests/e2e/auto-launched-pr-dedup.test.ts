import {
  INCIDENT_BRANCH,
  INCIDENT_NOW,
  INCIDENT_PR_WORK_ID,
  INCIDENT_REPO,
  INCIDENT_SPACE_ID,
  INCIDENT_TERMINAL_ID,
  INCIDENT_TICKET_WORK_ID,
  TEST_THEME,
  buildIncidentHerdrFixtures,
  buildIncidentPullRequest,
  buildIncidentWorktreePath,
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

function assertSingleClickableWorkingRow(sidebar: MountedSidebar): void {
  const rows = sidebar.visibleWorktreeRows();
  expect(rows).toHaveLength(1);

  const [row] = rows;
  expect(row).toBeDefined();
  expect(row?.text).toContain("#1138");
  expect(row?.indicator).toBe("working");
  expect(row?.indicatorColor).toBe(TEST_THEME.muted);
  expect(row?.tooltip).toContain("PR #1139");
  expect(row?.clickable).toBe(true);

  const commands = row === undefined ? [] : sidebar.clickRow(row);
  expect(
    commands.some((call) => isTerminalOpenCommand(call, INCIDENT_TERMINAL_ID)),
  ).toBe(true);
}

describe("E2E Spaces sidebar: opening a PR on the auto-launched ticket branch stays a single clickable working row", () => {
  test("deduplicates when my_pull_requests shares the ticket work_id and head_ref while the ticket is still ready", async () => {
    const worktreeBase = createWorktreeBase();
    const herdr = buildIncidentHerdrFixtures(worktreeBase);
    const projected = projectIncidentState({
      myPullRequests: [
        buildIncidentPullRequest({
          head_ref: INCIDENT_BRANCH,
          work_id: INCIDENT_TICKET_WORK_ID,
        }),
      ],
      ticketState: "ready",
      worktreeBase,
    });

    const sidebar = await mountSidebar({
      agents: herdr.agents,
      nowMs: INCIDENT_NOW.getTime(),
      spaces: herdr.spaces,
      state: projected,
      terminals: herdr.terminals,
    });
    mounted.push(sidebar);
    assertSingleClickableWorkingRow(sidebar);
  });

  test("unites ticket, PR with its own pull work_id, and active run by head_ref without duplicates or disappearance", async () => {
    const worktreeBase = createWorktreeBase();
    const worktreePath = buildIncidentWorktreePath(worktreeBase);
    const projected = projectIncidentState({
      myPullRequests: [
        buildIncidentPullRequest({
          head_ref: INCIDENT_BRANCH,
          work_id: INCIDENT_PR_WORK_ID,
        }),
      ],
      ticketState: "ready",
      worktreeBase,
    });
    expect(projected.tickets[0]?.state).toBe("ready");
    expect(projected.tickets[0]?.pr).toBeNull();
    expect(projected.my_pull_requests?.[0]?.work_id).toBe(INCIDENT_PR_WORK_ID);

    for (const extraTerminals of [
      [],
      [
        {
          address: INCIDENT_TERMINAL_ID,
          cwd: worktreePath,
          labels: {
            "herdr.space": INCIDENT_SPACE_ID,
            "work.id": INCIDENT_PR_WORK_ID,
            "work.kind": "ticket",
            "work.repo": INCIDENT_REPO,
          },
          state: "live",
          status: "working",
          where: worktreePath,
        },
      ],
    ]) {
      const herdr = buildIncidentHerdrFixtures(worktreeBase, {
        extraTerminals,
      });
      const sidebar = await mountSidebar({
        agents: herdr.agents,
        nowMs: INCIDENT_NOW.getTime(),
        spaces: herdr.spaces,
        state: projected,
        terminals: herdr.terminals,
      });
      mounted.push(sidebar);
      assertSingleClickableWorkingRow(sidebar);
    }
  });
});

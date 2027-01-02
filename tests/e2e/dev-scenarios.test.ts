import { SCENARIO_NAMES, loadScenario } from "../../src/dev/scenarios.ts";
import { TEST_THEME, isTerminalOpenCommand, mountSidebar } from "./harness.ts";
import { afterEach, describe, expect, test } from "bun:test";
import type { DevScenario } from "../../src/dev/scenarios.ts";
import type { MountedSidebar } from "./harness.ts";

const mounted: MountedSidebar[] = [];

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop();
    if (item !== undefined) {
      await item.cleanup();
    }
  }
});

function projectScenarioHost(scenario: DevScenario): {
  readonly agents: readonly Readonly<Record<string, unknown>>[];
  readonly nowMs: number;
  readonly spaces: readonly Readonly<Record<string, unknown>>[];
  readonly terminals: readonly Readonly<Record<string, unknown>>[];
} {
  const spaces = scenario.herdr.spaces.map((space, index) => ({
    active: index === 0,
    branch: null,
    folder: space.folder,
    id: space.id,
    index,
    machine: null,
    name: space.name,
    named: true,
    status: null,
    tabs: space.tabs.map((tab) => ({ id: tab.id, name: tab.name })),
  }));

  const agents = scenario.herdr.terminals
    .filter((term) => term.status !== null && term.status !== undefined)
    .map((term, index) => {
      const spaceId = term.labels["herdr.space"] ?? "";
      const space = scenario.herdr.spaces.find((entry) => entry.id === spaceId);
      return {
        address: term.address,
        app: term.status?.app ?? term.template ?? "agent",
        focused: false,
        pane: `pane-${term.address}`,
        pane_name: null,
        pinned: false,
        program: {
          agent: true,
          key: term.template ?? "agent",
          name: term.status?.app ?? term.template ?? "Agent",
        },
        seq: index + 1,
        since: term.status_ms ?? term.created_ms,
        space: spaceId,
        space_name: space?.name ?? "",
        status: term.status?.state ?? "idle",
        tab: term.labels["herdr.tab"] ?? "",
        tab_index: 1,
        tab_name: "1",
        title: term.title ?? "",
      };
    });

  const terminals = scenario.herdr.terminals.map((term) => ({
    address: term.address,
    cwd: term.cwd,
    labels: term.labels,
    ...(term.parent === undefined ? {} : { parent: term.parent }),
    state: term.state,
    ...(term.status === null || term.status === undefined
      ? {}
      : { status: term.status.state }),
    where: term.cwd,
  }));

  return {
    agents,
    nowMs: Date.parse(scenario.state.generated_at),
    spaces,
    terminals,
  };
}

describe("E2E shared dev scenarios (fixtures/scenarios)", () => {
  test("all five shared scenario files mount in the Spaces sidebar without live tools or network", async () => {
    for (const name of SCENARIO_NAMES) {
      const loaded = loadScenario(name, process.cwd());
      expect(loaded.ok, loaded.ok ? "" : loaded.error).toBe(true);
      if (loaded.ok) {
        const host = projectScenarioHost(loaded.scenario);
        const sidebar = await mountSidebar({
          agents: host.agents,
          locale: "fr",
          nowMs: host.nowMs,
          spaces: host.spaces,
          state: loaded.scenario.state,
          terminals: host.terminals,
        });
        mounted.push(sidebar);
        expect(sidebar.visibleText()).toContain("Espaces");
      }
    }
  });

  test("nominal shared scenario shows working and waiting worktrees and focuses terminals on click", async () => {
    const loaded = loadScenario("nominal", process.cwd());
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) {
      return;
    }
    const host = projectScenarioHost(loaded.scenario);
    const sidebar = await mountSidebar({
      agents: host.agents,
      locale: "fr",
      nowMs: host.nowMs,
      spaces: host.spaces,
      state: loaded.scenario.state,
      terminals: host.terminals,
    });
    mounted.push(sidebar);

    const wtRows = sidebar.visibleWorktreeRows();
    const issue17 = wtRows.find((row) => row.text.includes("#17"));
    const issue21 = wtRows.find((row) => row.text.includes("#21"));
    expect(issue17?.indicator).toBe("working");
    expect(issue17?.indicatorColor).toBe(TEST_THEME.muted);
    expect(issue21?.indicator).toBe("waiting");
    expect(issue21?.indicatorColor).toBe(TEST_THEME.blocked);

    const commands = issue17 === undefined ? [] : sidebar.clickRow(issue17);
    expect(commands.some((call) => isTerminalOpenCommand(call, "t1"))).toBe(
      true,
    );
  });
});

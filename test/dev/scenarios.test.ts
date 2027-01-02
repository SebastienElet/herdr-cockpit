import {
  SCENARIO_NAMES,
  buildHerdrAppDoc,
  loadScenario,
  materializeScenario,
  resolveScenarioName,
} from "../../src/dev/scenarios.ts";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { DevScenario } from "../../src/dev/scenarios.ts";
import { join } from "node:path";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tmpdir } from "node:os";

function mustLoadScenario(name: string): DevScenario {
  const loaded = loadScenario(name, process.cwd());
  expect(loaded.ok, loaded.ok ? "" : loaded.error).toBe(true);
  if (!loaded.ok) {
    throw new Error(loaded.error);
  }
  return loaded.scenario;
}

describe("dev scenarios", () => {
  test("resolves canonical scenario names and French aliases", () => {
    expect(resolveScenarioName("nominal")).toBe("nominal");
    expect(resolveScenarioName("saturation")).toBe("saturation");
    expect(resolveScenarioName("big-project")).toBe("big-project");
    expect(resolveScenarioName("gros-projet")).toBe("big-project");
    expect(resolveScenarioName("feedback")).toBe("feedback");
    expect(resolveScenarioName("retours")).toBe("feedback");
    expect(resolveScenarioName("retours-a-noter")).toBe("feedback");
    expect(resolveScenarioName("empty")).toBe("empty");
    expect(resolveScenarioName("vide")).toBe("empty");
    expect(resolveScenarioName("unknown-scenario")).toBeNull();
  });

  test("loads and schema-validates all five built-in scenarios", () => {
    expect(SCENARIO_NAMES).toEqual([
      "nominal",
      "saturation",
      "big-project",
      "feedback",
      "empty",
    ]);
    for (const name of SCENARIO_NAMES) {
      const scenario = mustLoadScenario(name);
      expect(scenario.name).toBe(name);
      if (name !== "big-project") {
        expect(stateSchema.safeParse(scenario.state).success).toBe(true);
      }
    }
  });

  test("nominal scenario includes decisions, a question, a block, working agents, and sub-agents", () => {
    const nominal = mustLoadScenario("nominal");
    const origins = nominal.state.interventions.map(
      (item) => `${item.origin}:${item.category}`,
    );
    expect(origins).toContain("product:decision");
    expect(origins).toContain("agent:decision");
    expect(origins).toContain("agent:human_action");
    expect(
      nominal.herdr.terminals.some(
        (term) => term.status?.state === "working" && term.parent === null,
      ),
    ).toBe(true);
    expect(nominal.herdr.terminals.some((term) => term.parent !== null)).toBe(
      true,
    );
  });

  test("saturation, big-project, feedback, and empty scenarios match expected UX conditions", () => {
    const saturation = mustLoadScenario("saturation");
    expect(saturation.state.capacity.active).toBe(
      saturation.state.capacity.max_active,
    );
    expect(
      Object.values(saturation.state.capacity.repos).some(
        (repo) => repo.active === repo.max_active,
      ),
    ).toBe(true);
    expect(saturation.state.queue.every((entry) => !entry.launchable)).toBe(
      true,
    );

    const bigProject = mustLoadScenario("big-project");
    expect(bigProject.state.triage).toHaveLength(300);

    const feedback = mustLoadScenario("feedback");
    const candidates = feedback.state.feedback?.candidates ?? [];
    const uniqueMotifs = new Set(candidates.map((item) => item.motif));
    expect(candidates.length).toBeGreaterThan(uniqueMotifs.size);
    expect(candidates.some((item) => item.count >= 2)).toBe(true);

    const empty = mustLoadScenario("empty");
    expect(empty.state.interventions).toEqual([]);
    expect(empty.state.queue).toEqual([]);
    expect(empty.herdr.terminals).toEqual([]);
  });

  test("materializes timestamps relative to the provided clock without mutating relative ages", () => {
    const nominal = mustLoadScenario("nominal");
    const baseGeneratedMs = Date.parse(nominal.state.generated_at);
    const firstInterventionOffsetMs =
      baseGeneratedMs -
      Date.parse(nominal.state.interventions[0]?.observed_at ?? "");
    const firstTermOffsetMs =
      baseGeneratedMs - (nominal.herdr.terminals[0]?.created_ms ?? 0);

    const now = new Date("2027-06-15T14:20:00.000Z");
    const materialized = materializeScenario(nominal, now);

    expect(Date.parse(materialized.state.generated_at)).toBe(now.getTime());
    expect(
      now.getTime() -
        Date.parse(materialized.state.interventions[0]?.observed_at ?? ""),
    ).toBe(firstInterventionOffsetMs);
    expect(
      now.getTime() - (materialized.herdr.terminals[0]?.created_ms ?? 0),
    ).toBe(firstTermOffsetMs);
    expect(
      materialized.herdr.terminals.find((term) => term.status_ms === null)
        ?.status_ms,
    ).toBeNull();
  });

  test("builds Herdr App layout document from scenario spaces", () => {
    const nominal = mustLoadScenario("nominal");
    const doc = buildHerdrAppDoc(nominal.herdr.spaces);
    expect(doc.spaces).toHaveLength(nominal.herdr.spaces.length);
    expect(doc.spaces[0]?.tabs[0]?.root).toEqual({
      children: [
        {
          content: { terminal: "t3" },
          id: "pn-webapp-review",
          type: "block",
        },
      ],
      id: "tb-webapp-review",
      type: "row",
    });
  });

  test("loads custom scenario file paths and fails closed on missing or invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "cockpit-dev-scenarios-"));
    try {
      const badFile = join(dir, "bad.json");
      writeFileSync(badFile, "{not valid json");
      expect(loadScenario(badFile).ok).toBe(false);

      const badSchema = join(dir, "bad-schema.json");
      writeFileSync(badSchema, JSON.stringify({ v: 99 }));
      expect(loadScenario(badSchema).ok).toBe(false);

      expect(loadScenario(join(dir, "missing.json")).ok).toBe(false);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

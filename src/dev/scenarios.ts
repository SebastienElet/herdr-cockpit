import type {
  DevScenario,
  DevSpace,
  DevTerminal,
  HerdrAppDocument,
  ScenarioName,
} from "./scenario-schema.ts";
import {
  SCENARIO_NAMES,
  devScenarioSchema,
  devStateSchema,
} from "./scenario-schema.ts";
import { join, resolve } from "node:path";
import bigProjectBuiltin from "../../fixtures/scenarios/big-project.json" with { type: "json" };
import emptyBuiltin from "../../fixtures/scenarios/empty.json" with { type: "json" };
import feedbackBuiltin from "../../fixtures/scenarios/feedback.json" with { type: "json" };
import { formatSchemaError } from "../tick/schemas.ts";
import nominalBuiltin from "../../fixtures/scenarios/nominal.json" with { type: "json" };
import { readFileSync } from "node:fs";
import saturationBuiltin from "../../fixtures/scenarios/saturation.json" with { type: "json" };

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;

const SCENARIO_ALIASES: Readonly<Record<string, ScenarioName>> = {
  "big-project": "big-project",
  empty: "empty",
  feedback: "feedback",
  "gros-projet": "big-project",
  nominal: "nominal",
  retours: "feedback",
  "retours-a-noter": "feedback",
  saturation: "saturation",
  vide: "empty",
};

const BUILTIN_SCENARIOS: Readonly<Record<ScenarioName, unknown>> = {
  "big-project": bigProjectBuiltin,
  empty: emptyBuiltin,
  feedback: feedbackBuiltin,
  nominal: nominalBuiltin,
  saturation: saturationBuiltin,
};

type ScenarioLoadResult =
  | {
      readonly ok: true;
      readonly scenario: DevScenario;
      readonly source: string;
    }
  | { readonly ok: false; readonly error: string };

function resolveScenarioName(input: string): ScenarioName | null {
  return SCENARIO_ALIASES[input.trim().toLowerCase()] ?? null;
}

function parseScenarioPayload(
  raw: unknown,
  source: string,
): ScenarioLoadResult {
  const parsed = devScenarioSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      error: `invalid scenario (${source}): ${formatSchemaError(parsed.error.issues)}`,
      ok: false,
    };
  }
  return { ok: true, scenario: parsed.data, source };
}

function readJsonFile(
  filePath: string,
):
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly error: string } {
  try {
    const raw = readFileSync(filePath, "utf8");
    return { data: JSON.parse(raw) as unknown, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: `cannot read scenario ${filePath}: ${message}`, ok: false };
  }
}

function loadScenario(input: string, sourceRoot?: string): ScenarioLoadResult {
  const canonical = resolveScenarioName(input);
  if (canonical !== null) {
    if (sourceRoot !== undefined) {
      const diskPath = join(
        resolve(sourceRoot),
        "fixtures",
        "scenarios",
        `${canonical}.json`,
      );
      const fromDisk = readJsonFile(diskPath);
      if (fromDisk.ok) {
        return parseScenarioPayload(fromDisk.data, diskPath);
      }
    }
    return parseScenarioPayload(
      BUILTIN_SCENARIOS[canonical],
      `builtin:${canonical}`,
    );
  }
  const explicitPath = resolve(input);
  const fromFile = readJsonFile(explicitPath);
  return fromFile.ok
    ? parseScenarioPayload(fromFile.data, explicitPath)
    : fromFile;
}

function shiftIsoStrings(value: unknown, deltaMs: number): unknown {
  if (typeof value === "string") {
    if (!ISO_TIMESTAMP_RE.test(value)) {
      return value;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed)
      ? new Date(parsed + deltaMs).toISOString()
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => shiftIsoStrings(item, deltaMs));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        shiftIsoStrings(entry, deltaMs),
      ]),
    );
  }
  return value;
}

function shiftTerminalTimestamps(
  terminal: DevTerminal,
  deltaMs: number,
): DevTerminal {
  return {
    ...terminal,
    created_ms: Math.max(0, terminal.created_ms + deltaMs),
    ...(terminal.status_ms === undefined
      ? {}
      : {
          status_ms:
            terminal.status_ms === null
              ? null
              : Math.max(0, terminal.status_ms + deltaMs),
        }),
  };
}

function materializeScenario(scenario: DevScenario, now: Date): DevScenario {
  const baseMs = Date.parse(scenario.state.generated_at);
  const deltaMs = Number.isFinite(baseMs) ? now.getTime() - baseMs : 0;
  if (deltaMs === 0) {
    return scenario;
  }
  const shiftedState = devStateSchema.parse(
    shiftIsoStrings(scenario.state, deltaMs),
  );
  const shiftedTerminals = scenario.herdr.terminals.map((term) =>
    shiftTerminalTimestamps(term, deltaMs),
  );
  return {
    ...scenario,
    herdr: { ...scenario.herdr, terminals: shiftedTerminals },
    state: shiftedState,
  };
}

function buildHerdrAppDoc(spaces: readonly DevSpace[]): HerdrAppDocument {
  return {
    spaces: spaces.map((space) => ({
      folder: space.folder,
      id: space.id,
      name: space.name,
      tabs: space.tabs.map((tab) => ({
        id: tab.id,
        name: tab.name,
        root: {
          children: tab.panes.map((pane) => ({
            content: { terminal: pane.terminal },
            id: pane.id,
            type: "block" as const,
          })),
          id: tab.id,
          type: "row" as const,
        },
      })),
    })),
  };
}

function listScenarioSummaries(sourceRoot?: string): readonly Readonly<{
  readonly name: ScenarioName;
  readonly description: string;
}>[] {
  return SCENARIO_NAMES.map((name) => {
    const loaded = loadScenario(name, sourceRoot);
    return {
      description: loaded.ok ? loaded.scenario.description : "",
      name,
    };
  });
}

export type {
  DevHerdrFixture,
  DevScenario,
  DevSpace,
  DevTerminal,
  HerdrAppDocument,
  ScenarioName,
} from "./scenario-schema.ts";
export {
  SCENARIO_NAMES,
  devHerdrSchema,
  devScenarioSchema,
  devStateSchema,
} from "./scenario-schema.ts";
export type { ScenarioLoadResult };
export {
  buildHerdrAppDoc,
  listScenarioSummaries,
  loadScenario,
  materializeScenario,
  resolveScenarioName,
};

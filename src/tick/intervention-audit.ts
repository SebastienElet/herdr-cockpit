import {
  BLOCKED_STATUS_LIST,
  type BlockedStatus,
  hashFingerprint,
} from "./prune-interventions.ts";
import { type Environment, expandHome } from "../paths.ts";
import type { Repo, WorkId } from "../contracts.ts";
import type { RunRow, State, StateIntervention } from "./types.ts";
import { readFileSync, statSync } from "node:fs";
import type { DeliveryRow } from "./run-store.ts";
import { appendAudit } from "../arbitrate/store.ts";
import { createHash } from "node:crypto";
import { join } from "node:path";
import packageJson from "../../package.json" with { type: "json" };

const MAX_HARNESS_BYTES = 1_048_576;

const HARNESS_RELATIVE_PATHS: readonly (readonly string[])[] = [
  [".dotfiles", "harness", "AGENTS.md"],
  [".codex", "AGENTS.md"],
  [".claude", "CLAUDE.md"],
  [".gemini", "GEMINI.md"],
];

interface AuditTarget {
  readonly environment: Environment;
  readonly now: Readonly<Date>;
  readonly stateDirectory: string;
}

interface InterventionAuditBase {
  readonly fingerprint: string;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly terminalId: string | null;
  readonly workId: WorkId | null;
}

type InterventionAuditInput =
  | (InterventionAuditBase & {
      readonly event: "intervention_replied";
      readonly delivery: "applied" | "uncertain" | "stale";
    })
  | (InterventionAuditBase & {
      readonly event: "intervention_closed";
      readonly state: "abandoned" | "to_resume";
    })
  | (InterventionAuditBase & {
      readonly event: "intervention_dismissed";
      readonly state: "dismissed";
    })
  | (InterventionAuditBase & {
      readonly event: "intervention_interrupted";
      readonly state: "abandoned" | "closed" | null;
    })
  | (InterventionAuditBase & {
      readonly event: "intervention_resumed";
      readonly fromStatus: BlockedStatus | "waiting";
      readonly state: "working";
      readonly via: "reply" | "cli";
    });

interface ResumedIntervention {
  readonly fingerprint: string;
  readonly fromStatus: BlockedStatus | "waiting";
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly terminalId: string;
  readonly via: "reply" | "cli";
  readonly workId: WorkId | null;
}

interface AgentsSummary {
  readonly status: Readonly<{ ok: boolean }>;
  readonly terminals: readonly Readonly<{
    address: string;
    state: string;
    status?: string | null | undefined;
  }>[];
}

interface DetectResumedInput {
  readonly previous: State | null;
  readonly current: State;
  readonly agents: AgentsSummary;
  readonly runs: readonly RunRow[];
  readonly deliveries: ReadonlyMap<string, DeliveryRow>;
}

function resolveHome(environment: Environment): string | null {
  return environment.HOME === undefined
    ? expandHome("~", environment)
    : environment.HOME || null;
}

function hashFile(path: string): string | null {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size > MAX_HARNESS_BYTES) {
      return null;
    }
    const content = readFileSync(path);
    return `sha256:${createHash("sha256").update(content).digest("hex")}`;
  } catch {
    return null;
  }
}

function candidateHarnessPaths(environment: Environment): readonly string[] {
  const explicit = environment.HERDR_HARNESS_PATH;
  if (explicit !== undefined) {
    return explicit === "" ? [] : [expandHome(explicit, environment)];
  }
  const home = resolveHome(environment);
  if (home === null) {
    return [];
  }
  return HARNESS_RELATIVE_PATHS.map((segments) => join(home, ...segments));
}

function readHarnessFingerprint(environment: Environment): string | null {
  for (const path of candidateHarnessPaths(environment)) {
    const digest = hashFile(path);
    if (digest !== null) {
      return digest;
    }
  }
  return null;
}

function buildDetail(
  input: InterventionAuditInput,
  harnessFingerprint: string | null,
): Readonly<Record<string, unknown>> {
  const common = {
    cockpit_version: packageJson.version,
    fingerprint: input.fingerprint,
    harness_fingerprint: harnessFingerprint,
    run_id: input.runId,
    terminal_id: input.terminalId,
    work_id: input.workId,
  };
  if (input.event === "intervention_replied") {
    return { ...common, delivery: input.delivery };
  }
  if (input.event === "intervention_resumed") {
    return {
      ...common,
      from_status: input.fromStatus,
      state: input.state,
      via: input.via,
    };
  }
  return { ...common, state: input.state };
}

function runAuditMeta(run: RunRow | null): Readonly<{
  repo: RunRow["repo"] | null;
  runId: string | null;
  workId: RunRow["work_id"] | null;
}> {
  return {
    repo: run?.repo ?? null,
    runId: run?.run_id ?? null,
    workId: run?.work_id ?? null,
  };
}

function appendInterventionAudit(
  target: AuditTarget,
  input: InterventionAuditInput,
): void {
  const detail = buildDetail(input, readHarnessFingerprint(target.environment));
  appendAudit(
    target.stateDirectory,
    { detail, event: input.event, repo: input.repo },
    target.now,
  );
}

function inferFromStatus(
  terminalId: string,
  fingerprint: string,
): BlockedStatus | "waiting" {
  for (const status of BLOCKED_STATUS_LIST) {
    if (hashFingerprint(["terminal", terminalId, status]) === fingerprint) {
      return status;
    }
  }
  return "waiting";
}

function indexRunsByTerminal(runs: readonly RunRow[]): Map<string, RunRow> {
  const byTerminal = new Map<string, RunRow>();
  for (const run of runs) {
    if (run.terminal_id !== null && !byTerminal.has(run.terminal_id)) {
      byTerminal.set(run.terminal_id, run);
    }
  }
  return byTerminal;
}

function toResumedItem(
  prev: StateIntervention,
  context: Readonly<{
    currentFingerprints: ReadonlySet<string>;
    deliveries: ReadonlyMap<string, DeliveryRow>;
    runByTerminal: ReadonlyMap<string, RunRow>;
    workingTerminals: ReadonlySet<string>;
  }>,
): ResumedIntervention | null {
  if (
    prev.origin !== "agent" ||
    prev.terminal_id === null ||
    !context.workingTerminals.has(prev.terminal_id) ||
    context.currentFingerprints.has(prev.fingerprint)
  ) {
    return null;
  }
  const run = context.runByTerminal.get(prev.terminal_id) ?? null;
  if (run !== null && run.state === "abandoned") {
    return null;
  }
  const deliveryState =
    context.deliveries.get(prev.fingerprint)?.state ?? prev.delivery;
  return {
    fingerprint: prev.fingerprint,
    fromStatus: inferFromStatus(prev.terminal_id, prev.fingerprint),
    repo: run?.repo ?? prev.repo,
    runId: run?.run_id ?? null,
    terminalId: prev.terminal_id,
    via:
      deliveryState === "applied" || deliveryState === "sent" ? "reply" : "cli",
    workId: run?.work_id ?? null,
  };
}

function detectResumedInterventions(
  input: DetectResumedInput,
): ResumedIntervention[] {
  const { agents, current, deliveries, previous, runs } = input;
  if (previous === null || !agents.status.ok) {
    return [];
  }
  const workingTerminals = new Set(
    agents.terminals
      .filter((term) => term.state === "live" && term.status === "working")
      .map((term) => term.address),
  );
  if (workingTerminals.size === 0) {
    return [];
  }
  const context = {
    currentFingerprints: new Set(
      current.interventions.map((item) => item.fingerprint),
    ),
    deliveries,
    runByTerminal: indexRunsByTerminal(runs),
    workingTerminals,
  };
  return previous.interventions
    .map((prev) => toResumedItem(prev, context))
    .filter((item): item is ResumedIntervention => item !== null);
}

function recordResumedInterventions(
  target: AuditTarget,
  input: DetectResumedInput,
): void {
  for (const item of detectResumedInterventions(input)) {
    appendInterventionAudit(target, {
      event: "intervention_resumed",
      fingerprint: item.fingerprint,
      fromStatus: item.fromStatus,
      repo: item.repo,
      runId: item.runId,
      state: "working",
      terminalId: item.terminalId,
      via: item.via,
      workId: item.workId,
    });
  }
}

export type {
  AuditTarget,
  DetectResumedInput,
  InterventionAuditInput,
  ResumedIntervention,
};
export {
  appendInterventionAudit,
  detectResumedInterventions,
  readHarnessFingerprint,
  recordResumedInterventions,
  runAuditMeta,
};

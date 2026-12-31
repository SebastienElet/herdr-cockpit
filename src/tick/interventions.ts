import type { Repo, Timestamp } from "../contracts.ts";
import type { RunRow, StateIntervention } from "./types.ts";
import type { DeliveryRow } from "./run-store.ts";
import type { LiveTerminal } from "./hc.ts";
import type { Snapshot } from "./collect.ts";
import { createHash } from "node:crypto";
import { evaluateClosure } from "./lifecycle.ts";

const FINGERPRINT_HEX_LEN = 24;
const MAX_INTERVENTIONS = 50;
const BLOCKED_STATUSES = new Set(["blocked", "auth", "trust", "error"]);

interface ArbitrationNote {
  readonly run: RunRow;
  readonly reason: string;
}

function hashFingerprint(parts: readonly string[]): string {
  return createHash("sha256")
    .update(parts.join("|"))
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_LEN);
}

function deliveryFor(
  fingerprint: string,
  deliveries: ReadonlyMap<string, DeliveryRow>,
): StateIntervention["delivery"] {
  return deliveries.get(fingerprint)?.state ?? "none";
}

interface InterventionContext {
  readonly deliveries: ReadonlyMap<string, DeliveryRow>;
  readonly now: Timestamp;
}

function terminalIntervention(
  terminal: LiveTerminal,
  run: RunRow | undefined,
  context: InterventionContext,
): StateIntervention {
  const status = terminal.status ?? "blocked";
  const fingerprint = hashFingerprint(["terminal", terminal.address, status]);
  const label = terminal.name ?? terminal.where ?? terminal.address;
  return {
    body: `Terminal ${terminal.address} (${label}) est en état ${status}. Ouvrir la CLI pour répondre ou débloquer.`,
    category: "human_action",
    delivery: deliveryFor(fingerprint, context.deliveries),
    fingerprint,
    observed_at: context.now,
    origin: "agent",
    repo: run?.repo ?? null,
    terminal_id: terminal.address,
    title: `${label} : ${status}`,
  };
}

function runIntervention(
  note: ArbitrationNote,
  deliveries: ReadonlyMap<string, DeliveryRow>,
  now: Timestamp,
): StateIntervention {
  const { reason, run } = note;
  const fingerprint = hashFingerprint(["run", run.run_id, reason]);
  return {
    body: `Run ${run.run_id} (${run.kind} sur ${run.work_id}) : ${reason}.`,
    category: "human_action",
    delivery: deliveryFor(fingerprint, deliveries),
    fingerprint,
    observed_at: now,
    origin: "agent",
    repo: run.repo,
    terminal_id: run.terminal_id,
    title: `${reason} (${run.work_id})`,
  };
}

function inferArbitrations(
  snapshot: Snapshot,
  stateDirectory: string,
): ArbitrationNote[] {
  const terminalByAddress = new Map(
    snapshot.agents.terminals.map((term) => [term.address, term]),
  );
  const notes: ArbitrationNote[] = [];
  for (const run of snapshot.runs) {
    if (run.state === "uncertain" || run.state === "lost") {
      notes.push({
        reason:
          run.state === "lost" ? "Terminal introuvable" : "Lancement incertain",
        run,
      });
    } else if (
      run.state === "active" &&
      run.terminal_id !== null &&
      run.kind !== "arbitrate"
    ) {
      const term = terminalByAddress.get(run.terminal_id);
      if (term !== undefined) {
        const repoSnap = snapshot.repos.find(
          (entry) => entry.repo === run.repo,
        );
        const review = repoSnap?.reviews.items.find(
          (item) => item.work_id === run.work_id,
        );
        const pr =
          run.kind === "review"
            ? review
            : snapshot.ticketPullRequests.get(run.work_id);
        const decision = evaluateClosure(
          { state: term.state, status: term.status ?? null },
          {
            forgeReview: review?.my_review ?? null,
            kind: run.kind,
            pr,
            run,
            stateDirectory,
          },
        );
        if (decision.action === "arbitrate") {
          notes.push({ reason: decision.reason, run });
        }
      }
    }
  }
  return notes;
}

function buildInterventions(
  input: Readonly<{
    snapshot: Snapshot;
    deliveries: ReadonlyMap<string, DeliveryRow>;
    arbitrations: readonly ArbitrationNote[];
    stateDirectory: string;
    now: Timestamp;
  }>,
): StateIntervention[] {
  const { deliveries, now, snapshot } = input;
  const runByTerminal = new Map<string, RunRow>();
  for (const run of snapshot.runs) {
    if (run.terminal_id !== null && !runByTerminal.has(run.terminal_id)) {
      runByTerminal.set(run.terminal_id, run);
    }
  }
  const context = { deliveries, now };
  const byFingerprint = new Map<string, StateIntervention>();
  for (const term of snapshot.agents.terminals) {
    if (term.state === "live" && BLOCKED_STATUSES.has(term.status ?? "")) {
      const item = terminalIntervention(
        term,
        runByTerminal.get(term.address),
        context,
      );
      byFingerprint.set(item.fingerprint, item);
    }
  }
  const notes =
    input.arbitrations.length > 0
      ? input.arbitrations
      : inferArbitrations(snapshot, input.stateDirectory);
  for (const note of notes) {
    const item = runIntervention(note, deliveries, now);
    byFingerprint.set(item.fingerprint, item);
  }
  const byRepo = (repo: Repo | null): string => repo ?? "";
  return [...byFingerprint.values()]
    .toSorted(
      (left, right) =>
        byRepo(left.repo).localeCompare(byRepo(right.repo)) ||
        left.fingerprint.localeCompare(right.fingerprint),
    )
    .slice(0, MAX_INTERVENTIONS);
}

export type { ArbitrationNote };
export { buildInterventions };

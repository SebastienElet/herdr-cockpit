import type { LiveTerminal, TerminalDetails } from "./hc.ts";
import type { Repo, SourceError, Timestamp, WorkId } from "../contracts.ts";
import type {
  RunRow,
  StateIntervention,
  StateReview,
  StateTicket,
} from "./types.ts";
import {
  type WorkSummary,
  buildWorkIndex,
  formatRunIntervention,
  formatTerminalIntervention,
  liveTerminalToDetails,
  resolveWork,
} from "./intervention-format.ts";
import type { DeliveryRow } from "./run-store.ts";
import type { ProductDecision } from "../arbitrate/inbox.ts";
import type { Snapshot } from "./collect.ts";
import { createHash } from "node:crypto";
import { evaluateClosure } from "./lifecycle.ts";
import { loadProposals } from "../arbitrate/store.ts";

const FINGERPRINT_HEX_LEN = 24;
const MAX_INTERVENTIONS = 50;
const MAX_TITLE_LEN = 300;
const BLOCKED_STATUS_LIST = ["blocked", "auth", "trust", "error"] as const;
type BlockedStatus = (typeof BLOCKED_STATUS_LIST)[number];
const BLOCKED_STATUSES: ReadonlySet<string> = new Set(BLOCKED_STATUS_LIST);

interface ArbitrationNote {
  readonly run: RunRow;
  readonly reason: string;
  readonly terminal?: TerminalDetails | undefined;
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
  readonly workIndex: ReadonlyMap<WorkId, WorkSummary>;
  readonly terminalByAddress: ReadonlyMap<string, LiveTerminal>;
}

function terminalIntervention(
  terminal: LiveTerminal,
  run: RunRow | undefined,
  context: InterventionContext,
): StateIntervention {
  const status = terminal.status ?? "blocked";
  const fingerprint = hashFingerprint(["terminal", terminal.address, status]);
  const work =
    run === undefined ? null : resolveWork(run.work_id, context.workIndex);
  const { body, title } = formatTerminalIntervention({
    status,
    terminal,
    work,
  });
  return {
    body,
    category: "human_action",
    delivery: deliveryFor(fingerprint, context.deliveries),
    fingerprint,
    observed_at: context.now,
    origin: "agent",
    repo: run?.repo ?? null,
    terminal_id: terminal.address,
    title,
  };
}

function productIntervention(
  decision: ProductDecision,
  now: Timestamp,
): StateIntervention {
  const fingerprint = hashFingerprint([
    "product",
    decision.id,
    decision.revision,
  ]);
  return {
    body: decision.note || decision.subject,
    category: "decision",
    delivery: "none",
    fingerprint,
    observed_at: now,
    origin: "product",
    product: {
      affects: decision.affects,
      id: decision.id,
      options: decision.options,
      project: decision.project,
      revision: decision.revision,
      unlocks: decision.unlocks,
    },
    repo: decision.repo,
    terminal_id: null,
    title: `${decision.id} · ${decision.subject}`.slice(0, MAX_TITLE_LEN),
  };
}

function runIntervention(
  note: ArbitrationNote,
  context: InterventionContext,
): StateIntervention {
  const { reason, run } = note;
  const fingerprint = hashFingerprint(["run", run.run_id, reason]);
  const liveTerminal =
    run.terminal_id === null
      ? undefined
      : context.terminalByAddress.get(run.terminal_id);
  const terminal =
    note.terminal ??
    (liveTerminal === undefined
      ? undefined
      : liveTerminalToDetails(liveTerminal));
  const { body, title } = formatRunIntervention({
    reason,
    terminal,
    work: resolveWork(run.work_id, context.workIndex),
  });
  return {
    body,
    category: "human_action",
    delivery: deliveryFor(fingerprint, context.deliveries),
    fingerprint,
    observed_at: context.now,
    origin: "agent",
    repo: run.repo,
    terminal_id: run.terminal_id,
    title,
  };
}

function inferActiveNote(
  run: RunRow & { readonly kind: "ticket" | "review" | "fix" },
  term: LiveTerminal,
  input: Readonly<{ snapshot: Snapshot; stateDirectory: string }>,
): ArbitrationNote | null {
  const { snapshot, stateDirectory } = input;
  const review = snapshot.repos
    .find((entry) => entry.repo === run.repo)
    ?.reviews.items.find((item) => item.work_id === run.work_id);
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
  return decision.action === "arbitrate"
    ? { reason: decision.reason, run, terminal: liveTerminalToDetails(term) }
    : null;
}

function inferArbitrations(
  snapshot: Snapshot,
  stateDirectory: string,
  terminalByAddress: ReadonlyMap<string, LiveTerminal>,
): ArbitrationNote[] {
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
      const note =
        term === undefined
          ? null
          : inferActiveNote({ ...run, kind: run.kind }, term, {
              snapshot,
              stateDirectory,
            });
      if (note !== null) {
        notes.push(note);
      }
    }
  }
  return notes;
}

function attachProposals(
  items: readonly StateIntervention[],
  stateDirectory: string,
): { items: StateIntervention[]; errors: readonly SourceError[] } {
  if (stateDirectory === "") {
    return { errors: [], items: [...items] };
  }
  const { byFingerprint, errors } = loadProposals(
    stateDirectory,
    new Set(items.map((item) => item.fingerprint)),
  );
  const enriched = items.map((item) => {
    const proposal = byFingerprint.get(item.fingerprint);
    return proposal !== undefined &&
      item.repo !== null &&
      proposal.repo === item.repo
      ? { ...item, proposal }
      : item;
  });
  const byRepo = (repo: Repo | null): string => repo ?? "";
  return {
    errors,
    items: enriched
      .toSorted(
        (left, right) =>
          byRepo(left.repo).localeCompare(byRepo(right.repo)) ||
          left.fingerprint.localeCompare(right.fingerprint),
      )
      .slice(0, MAX_INTERVENTIONS),
  };
}

interface BuildInterventionsInput {
  readonly snapshot: Snapshot;
  readonly deliveries: ReadonlyMap<string, DeliveryRow>;
  readonly arbitrations: readonly ArbitrationNote[];
  readonly stateDirectory: string;
  readonly now: Timestamp;
  readonly tickets?: readonly StateTicket[] | undefined;
  readonly reviews?: readonly StateReview[] | undefined;
}

function buildInterventions(input: BuildInterventionsInput): {
  items: StateIntervention[];
  errors: readonly SourceError[];
} {
  const { deliveries, now, snapshot } = input;
  const terminalByAddress = new Map(
    snapshot.agents.terminals.map((term) => [term.address, term]),
  );
  const context: InterventionContext = {
    deliveries,
    now,
    terminalByAddress,
    workIndex: buildWorkIndex(snapshot, input),
  };
  const runByTerminal = new Map<string, RunRow>();
  for (const run of snapshot.runs) {
    if (run.terminal_id !== null && !runByTerminal.has(run.terminal_id)) {
      runByTerminal.set(run.terminal_id, run);
    }
  }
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
      : inferArbitrations(snapshot, input.stateDirectory, terminalByAddress);
  for (const note of notes) {
    const item = runIntervention(note, context);
    byFingerprint.set(item.fingerprint, item);
  }
  for (const decision of snapshot.inbox?.decisions ?? []) {
    const item = productIntervention(decision, now);
    byFingerprint.set(item.fingerprint, item);
  }
  return attachProposals([...byFingerprint.values()], input.stateDirectory);
}

export type { ArbitrationNote, BlockedStatus };
export { BLOCKED_STATUS_LIST, buildInterventions, hashFingerprint };

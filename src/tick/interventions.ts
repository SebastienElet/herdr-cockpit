import {
  BLOCKED_STATUS_LIST,
  deliveryFor,
  hashFingerprint,
  pruneFailureIntervention,
  sortAndCapInterventions,
} from "./prune-interventions.ts";
import type { LiveTerminal, TerminalDetails } from "./hc.ts";
import type {
  RunInterventionReasonCode,
  RunRow,
  StateIntervention,
  StateMyPullRequest,
  StateReview,
  StateTicket,
} from "./types.ts";
import type { SourceError, Timestamp, WorkId } from "../contracts.ts";
import {
  type WorkSummary,
  buildWorkIndex,
  formatRunIntervention,
  formatTerminalIntervention,
  liveTerminalToDetails,
  resolveWork,
} from "./intervention-format.ts";
import { buildCloseEvidence, evaluateClosure } from "./lifecycle.ts";
import type { DeliveryRow } from "./run-store.ts";
import type { ProductDecision } from "../arbitrate/inbox.ts";
import type { Snapshot } from "./collect.ts";
import { loadProposals } from "../arbitrate/store.ts";

const MAX_TITLE_LEN = 300;
const BLOCKED_STATUSES: ReadonlySet<string> = new Set(BLOCKED_STATUS_LIST);

interface ArbitrationNote {
  readonly run: RunRow;
  readonly reason: RunInterventionReasonCode;
  readonly summary?: string | undefined;
  readonly terminal?: TerminalDetails | undefined;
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
  const formatted = formatTerminalIntervention({
    status,
    terminal,
    work,
  });
  return {
    ...formatted,
    category: "human_action",
    delivery: deliveryFor(fingerprint, context.deliveries),
    fingerprint,
    observed_at: context.now,
    origin: "agent",
    repo: run?.repo ?? null,
    terminal_id: terminal.address,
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
    reason: { code: "product_decision" },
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
  const formatted = formatRunIntervention({
    reason,
    ...(note.summary === undefined ? {} : { summary: note.summary }),
    terminal,
    work: resolveWork(run.work_id, context.workIndex),
  });
  return {
    ...formatted,
    category: "human_action",
    delivery: deliveryFor(fingerprint, context.deliveries),
    fingerprint,
    observed_at: context.now,
    origin: "agent",
    repo: run.repo,
    terminal_id: run.terminal_id,
  };
}

function inferActiveNote(
  run: RunRow,
  term: LiveTerminal,
  input: Readonly<{ snapshot: Snapshot; stateDirectory: string }>,
): ArbitrationNote | null {
  const evidence = buildCloseEvidence(
    run,
    input.snapshot,
    input.stateDirectory,
  );
  if (evidence === null) {
    return null;
  }
  const decision = evaluateClosure(
    { state: term.state, status: term.status ?? null },
    evidence,
  );
  return decision.action === "arbitrate"
    ? {
        reason: decision.reason,
        run,
        ...(decision.summary === undefined
          ? {}
          : { summary: decision.summary }),
        terminal: liveTerminalToDetails(term),
      }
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
          run.state === "lost" ? "terminal_not_found" : "launch_uncertain",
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
    return { errors: [], items: sortAndCapInterventions(items) };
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
  return { errors, items: sortAndCapInterventions(enriched) };
}

interface BuildInterventionsInput {
  readonly snapshot: Snapshot;
  readonly deliveries: ReadonlyMap<string, DeliveryRow>;
  readonly arbitrations: readonly ArbitrationNote[];
  readonly stateDirectory: string;
  readonly now: Timestamp;
  readonly tickets?: readonly StateTicket[] | undefined;
  readonly reviews?: readonly StateReview[] | undefined;
  readonly myPullRequests?: readonly StateMyPullRequest[] | undefined;
}

function collectInterventions(
  input: BuildInterventionsInput,
  context: InterventionContext,
): StateIntervention[] {
  const { deliveries, now, snapshot } = input;
  const runByTerminal = new Map<string, RunRow>();
  for (const run of snapshot.runs) {
    if (run.terminal_id !== null && !runByTerminal.has(run.terminal_id)) {
      runByTerminal.set(run.terminal_id, run);
    }
  }
  const byFingerprint = new Map<string, StateIntervention>();
  const add = (item: StateIntervention): void => {
    byFingerprint.set(item.fingerprint, item);
  };
  for (const term of snapshot.agents.terminals) {
    const run = runByTerminal.get(term.address);
    if (
      term.state === "live" &&
      BLOCKED_STATUSES.has(term.status ?? "") &&
      run?.state !== "abandoned"
    ) {
      add(terminalIntervention(term, run, context));
    }
  }
  const notes =
    input.arbitrations.length > 0
      ? input.arbitrations
      : inferArbitrations(
          snapshot,
          input.stateDirectory,
          context.terminalByAddress,
        );
  for (const note of notes) {
    add(runIntervention(note, context));
  }
  for (const decision of snapshot.inbox?.decisions ?? []) {
    add(productIntervention(decision, now));
  }
  for (const failure of snapshot.pruneFailures ?? []) {
    add(pruneFailureIntervention(failure, deliveries));
  }
  return [...byFingerprint.values()];
}

function buildInterventions(input: BuildInterventionsInput): {
  items: StateIntervention[];
  errors: readonly SourceError[];
} {
  const terminalByAddress = new Map(
    input.snapshot.agents.terminals.map((term) => [term.address, term]),
  );
  const context: InterventionContext = {
    deliveries: input.deliveries,
    now: input.now,
    terminalByAddress,
    workIndex: buildWorkIndex(input.snapshot, input),
  };
  return attachProposals(
    collectInterventions(input, context),
    input.stateDirectory,
  );
}

export type { ArbitrationNote };
export { buildInterventions };

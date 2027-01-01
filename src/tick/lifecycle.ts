import type {
  ObservedReview,
  PullRequestItem,
  TicketItem,
} from "../contracts.ts";
import type { RunRow, TicketPullRequest } from "./types.ts";
import { closeTerminal, getTerminal } from "./hc-actions.ts";
import { readRunResult, readVerdict } from "./runs.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { TerminalDetails } from "./hc.ts";
import { timestamp } from "../contracts.ts";
import { updateRun } from "./run-store.ts";

const DONE_STATUSES = new Set(["done", "idle"]);

interface CloseEvidence {
  readonly kind: "ticket" | "review" | "fix";
  readonly run: RunRow;
  readonly stateDirectory: string;
  readonly ticket?: TicketItem | undefined;
  readonly pr?: TicketPullRequest | PullRequestItem | undefined;
  readonly forgeReview?: ObservedReview | null | undefined;
}

type ClosureDecision =
  | { readonly action: "keep" }
  | { readonly action: "close"; readonly verdict?: string | null | undefined }
  | {
      readonly action: "arbitrate";
      readonly reason: string;
      readonly terminal?: TerminalDetails | undefined;
    };

function evaluateReview(evidence: CloseEvidence): ClosureDecision {
  const { run } = evidence;
  const file = readVerdict(evidence.stateDirectory, run.run_id);
  if (
    file.kind === "valid" &&
    (run.sha === null || file.value.head_sha === run.sha)
  ) {
    return { action: "close", verdict: file.value.verdict };
  }
  const forge = evidence.forgeReview;
  if (
    forge !== undefined &&
    forge !== null &&
    forge.observed_at >= run.started_at &&
    (run.sha === null || forge.sha === run.sha)
  ) {
    return { action: "close", verdict: forge.value };
  }
  return { action: "arbitrate", reason: "Review sans verdict" };
}

function evaluateTicket(evidence: CloseEvidence): ClosureDecision {
  const { run } = evidence;
  if (evidence.pr !== undefined) {
    return { action: "close" };
  }
  const file = readRunResult(evidence.stateDirectory, run.run_id);
  if (
    file.kind === "valid" &&
    file.value.outcome === "pr_opened" &&
    file.value.pr !== null
  ) {
    return { action: "close" };
  }
  return { action: "arbitrate", reason: "Terminé sans PR" };
}

function evaluateFix(evidence: CloseEvidence): ClosureDecision {
  const { run } = evidence;
  const currentSha = evidence.pr?.head_sha ?? null;
  if (currentSha !== null && run.sha !== null && currentSha !== run.sha) {
    return { action: "close" };
  }
  const file = readRunResult(evidence.stateDirectory, run.run_id);
  if (file.kind === "valid") {
    if (
      file.value.outcome === "pushed" &&
      file.value.head_sha !== null &&
      file.value.head_sha !== run.sha
    ) {
      return { action: "close" };
    }
    if (file.value.outcome === "no_change") {
      return { action: "close" };
    }
  }
  return { action: "arbitrate", reason: "Fix sans push" };
}

function evaluateClosure(
  terminalState: Readonly<{ state: string; status: string | null }>,
  evidence: CloseEvidence,
): ClosureDecision {
  if (evidence.run.state === "abandoned" || evidence.run.state === "closed") {
    return { action: "keep" };
  }
  const ended =
    terminalState.state === "finished" ||
    (terminalState.state === "live" &&
      terminalState.status !== null &&
      DONE_STATUSES.has(terminalState.status));
  if (!ended) {
    return { action: "keep" };
  }
  if (evidence.kind === "review") {
    return evaluateReview(evidence);
  }
  if (evidence.kind === "fix") {
    return evaluateFix(evidence);
  }
  return evaluateTicket(evidence);
}

function markClosed(
  database: Database,
  input: Readonly<{
    evidence: CloseEvidence;
    verdict: string | null;
    now: ReturnType<typeof timestamp>;
  }>,
): void {
  const { evidence, now, verdict } = input;
  updateRun(database, {
    now,
    runId: evidence.run.run_id,
    state: "closed",
    verdict,
  });
  if (evidence.kind === "review") {
    database
      .query(
        "UPDATE worktrees SET finished_at = ? WHERE work_key = ? AND finished_at IS NULL",
      )
      .run(now, evidence.run.work_id);
  }
}

async function reconcileRun(
  evidence: CloseEvidence,
  database: Database,
  io: Io,
): Promise<ClosureDecision> {
  const { run } = evidence;
  if (run.terminal_id === null) {
    return { action: "keep" };
  }
  const lookup = await getTerminal(run.terminal_id, io);
  if (lookup.kind === "error") {
    return { action: "keep" };
  }
  if (lookup.kind === "not_found") {
    updateRun(database, {
      now: timestamp(io.now()),
      runId: run.run_id,
      state: "lost",
    });
    return { action: "arbitrate", reason: "Terminal introuvable" };
  }
  const { kind: _kind, ...details } = lookup;
  const decision = evaluateClosure(
    { state: lookup.state, status: lookup.status },
    evidence,
  );
  if (decision.action !== "close") {
    return decision.action === "arbitrate"
      ? { ...decision, terminal: details }
      : decision;
  }
  const closed = await closeTerminal(run.terminal_id, io);
  if (!closed.ok) {
    return { action: "arbitrate", reason: closed.error, terminal: details };
  }
  markClosed(database, {
    evidence,
    now: timestamp(io.now()),
    verdict: decision.verdict ?? null,
  });
  return decision;
}

export type { CloseEvidence, ClosureDecision };
export { evaluateClosure, reconcileRun };

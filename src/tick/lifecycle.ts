import type {
  Envelope,
  ObservedReview,
  PullRequestItem,
  Repo,
  TicketItem,
  WorkId,
} from "../contracts.ts";
import type {
  RunInterventionReasonCode,
  RunRow,
  TicketPullRequest,
} from "./types.ts";
import { closeTerminal, getTerminal } from "./hc-actions.ts";
import { readRunResult, readVerdict } from "./runs.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { TerminalDetails } from "./hc.ts";
import { recordAutoClosedActivity } from "./activity-close.ts";
import { timestamp } from "../contracts.ts";
import { updateRun } from "./run-store.ts";

const DONE_STATUSES = new Set(["done", "idle"]);
const REASON_NO_PR: RunInterventionReasonCode = "run_no_pr";
const REASON_NO_CHANGE: RunInterventionReasonCode = "run_no_change";
const REASON_BLOCKED: RunInterventionReasonCode = "run_blocked";
const REASON_REVIEW_NO_VERDICT: RunInterventionReasonCode = "review_no_verdict";
const REASON_FIX_NO_PUSH: RunInterventionReasonCode = "fix_no_push";
const REASON_TERMINAL_NOT_FOUND: RunInterventionReasonCode =
  "terminal_not_found";
const REASON_TERMINAL_CLOSE_FAILED: RunInterventionReasonCode =
  "terminal_close_failed";

interface CloseEvidenceSource {
  readonly repos: readonly Readonly<{
    readonly repo: Repo;
    readonly reviews: Envelope<PullRequestItem>;
    readonly tickets: Envelope<TicketItem>;
  }>[];
  readonly ticketPullRequests: ReadonlyMap<WorkId, TicketPullRequest>;
  readonly closedTicketPullRequests?:
    | ReadonlyMap<WorkId, TicketPullRequest>
    | undefined;
}

interface CloseEvidence {
  readonly kind: "ticket" | "review" | "fix";
  readonly run: RunRow;
  readonly stateDirectory: string;
  readonly ticket?: TicketItem | undefined;
  readonly ticketTrackerComplete?: boolean | undefined;
  readonly pr?: TicketPullRequest | PullRequestItem | undefined;
  readonly forgeReview?: ObservedReview | null | undefined;
}

type ClosureDecision =
  | { readonly action: "keep" }
  | {
      readonly action: "close";
      readonly verdict?: string | null | undefined;
    }
  | {
      readonly action: "arbitrate";
      readonly reason: RunInterventionReasonCode;
      readonly summary?: string | undefined;
      readonly terminal?: TerminalDetails | undefined;
    };

function buildCloseEvidence(
  run: RunRow,
  source: CloseEvidenceSource,
  stateDirectory: string,
): CloseEvidence | null {
  if (run.kind === "arbitrate") {
    return null;
  }
  const repoSnap = source.repos.find((entry) => entry.repo === run.repo);
  if (run.kind === "review") {
    const pr = repoSnap?.reviews.items.find(
      (item) => item.work_id === run.work_id,
    );
    return {
      forgeReview: pr?.my_review ?? null,
      kind: "review",
      pr,
      run,
      stateDirectory,
    };
  }
  const pr =
    source.ticketPullRequests.get(run.work_id) ??
    source.closedTicketPullRequests?.get(run.work_id);
  if (run.kind === "fix") {
    return { kind: "fix", pr, run, stateDirectory };
  }
  return {
    kind: "ticket",
    pr,
    run,
    stateDirectory,
    ticket: repoSnap?.tickets.items.find(
      (item) => item.work_id === run.work_id,
    ),
    ticketTrackerComplete:
      repoSnap !== undefined &&
      repoSnap.tickets.complete &&
      repoSnap.tickets.errors.length === 0,
  };
}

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
  return { action: "arbitrate", reason: REASON_REVIEW_NO_VERDICT };
}

function isTicketNoLongerOpen(evidence: CloseEvidence): boolean {
  return (
    evidence.ticketTrackerComplete === true &&
    (evidence.ticket === undefined || evidence.ticket.state === "closed")
  );
}

function evaluateTicket(evidence: CloseEvidence): ClosureDecision {
  const { run } = evidence;
  if (evidence.pr !== undefined) {
    return { action: "close" };
  }
  const file = readRunResult(evidence.stateDirectory, run.run_id);
  if (file.kind === "valid") {
    if (file.value.outcome === "pr_opened" && file.value.pr !== null) {
      return { action: "close" };
    }
    if (file.value.outcome === "no_change") {
      return isTicketNoLongerOpen(evidence)
        ? { action: "close" }
        : {
            action: "arbitrate",
            reason: REASON_NO_CHANGE,
            summary: file.value.summary,
          };
    }
    if (file.value.outcome === "blocked") {
      return {
        action: "arbitrate",
        reason: REASON_BLOCKED,
        summary: file.value.summary,
      };
    }
  }
  return { action: "arbitrate", reason: REASON_NO_PR };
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
  return { action: "arbitrate", reason: REASON_FIX_NO_PUSH };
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
    nowDate: Readonly<Date>;
  }>,
): void {
  const { evidence, nowDate, verdict } = input;
  const now = timestamp(nowDate);
  updateRun(database, {
    now,
    runId: evidence.run.run_id,
    state: "closed",
    verdict,
  });
  database
    .query(
      "UPDATE worktrees SET finished_at = ? WHERE work_key = ? AND finished_at IS NULL",
    )
    .run(now, evidence.run.work_id);
  recordAutoClosedActivity(database, {
    forgeReview: evidence.forgeReview,
    kind: evidence.kind,
    nowDate,
    pr: evidence.pr,
    run: evidence.run,
    stateDirectory: evidence.stateDirectory,
    verdict,
  });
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
    return { action: "arbitrate", reason: REASON_TERMINAL_NOT_FOUND };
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
    return {
      action: "arbitrate",
      reason: REASON_TERMINAL_CLOSE_FAILED,
      summary: closed.error,
      terminal: details,
    };
  }
  markClosed(database, {
    evidence,
    nowDate: io.now(),
    verdict: decision.verdict ?? null,
  });
  return decision;
}

export type { CloseEvidence, CloseEvidenceSource, ClosureDecision };
export { buildCloseEvidence, evaluateClosure, reconcileRun };

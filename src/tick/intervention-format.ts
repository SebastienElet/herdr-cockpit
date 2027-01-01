import type {
  InterventionReason,
  RunInterventionReasonCode,
  StateMyPullRequest,
  StateReview,
  StateTicket,
} from "./types.ts";
import type { LiveTerminal, TerminalDetails } from "./hc.ts";
import {
  MAX_HUMAN_BODY_LEN,
  MAX_KEY_LEN,
  RUN_REASON_COPY,
  TERMINAL_STATUS_COPY,
  buildReasonPayload,
  collapseText,
  truncateText,
} from "./intervention-reasons.ts";
import type { Snapshot } from "./collect.ts";
import type { WorkId } from "../contracts.ts";

const MAX_HUMAN_TITLE_LEN = 180;
const MAX_SUFFIX_LEN = 80;
const MIN_TITLE_BUDGET = 12;
const MIN_DETAIL_BUDGET = 16;
const CONTEXT_WRAPPER_LEN = 4;
const TITLE_KEY_SEP = " · ";
const TITLE_REASON_SEP = " — ";

const GITHUB_ISSUE_RE = /^github:[^/]+\/[^/]+\/issues\/(?<num>[1-9][0-9]*)$/u;
const PULL_REQUEST_RE =
  /^(?:github|bitbucket):[^/]+\/[^/]+\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;
const LINEAR_RE = /^linear:(?<key>[A-Z][A-Z0-9]*-[1-9][0-9]*)$/u;
const ARBITRATE_RE = /^arbitrate:(?<repo>[^/]+\/[^/]+)$/u;

interface WorkSummary {
  readonly key: string;
  readonly title: string | null;
}

interface FormattedIntervention {
  readonly title: string;
  readonly body: string;
  readonly reason: InterventionReason;
}

function shortKeyFromWorkId(workId: WorkId): string {
  const issueNum = GITHUB_ISSUE_RE.exec(workId)?.groups?.num;
  if (issueNum !== undefined) {
    return `#${issueNum}`;
  }
  const prNum = PULL_REQUEST_RE.exec(workId)?.groups?.num;
  if (prNum !== undefined) {
    return `PR #${prNum}`;
  }
  const linearKey = LINEAR_RE.exec(workId)?.groups?.key;
  if (linearKey !== undefined) {
    return linearKey;
  }
  const arbRepo = ARBITRATE_RE.exec(workId)?.groups?.repo;
  if (arbRepo !== undefined) {
    return `Arbitrate ${arbRepo}`;
  }
  const colon = workId.indexOf(":");
  return colon === -1 ? workId : workId.slice(colon + 1);
}

function buildWorkIndex(
  snapshot: Snapshot,
  projected?: Readonly<{
    tickets?: readonly StateTicket[] | undefined;
    reviews?: readonly StateReview[] | undefined;
    myPullRequests?: readonly StateMyPullRequest[] | undefined;
  }>,
): Map<WorkId, WorkSummary> {
  const index = new Map<WorkId, WorkSummary>();
  const add = (id: WorkId, key: string, title: string): void => {
    index.set(id, index.get(id) ?? { key, title });
  };
  for (const ticket of [
    ...(projected?.tickets ?? []),
    ...snapshot.repos.flatMap((repo) => repo.tickets.items),
  ]) {
    add(ticket.work_id, ticket.key, ticket.title);
  }
  for (const pr of [
    ...(projected?.reviews ?? []),
    ...(projected?.myPullRequests ?? []),
    ...snapshot.repos.flatMap((repo) => repo.reviews.items),
    ...snapshot.repos.flatMap((repo) => repo.myPullRequests?.items ?? []),
  ]) {
    add(pr.work_id, `PR #${pr.number}`, pr.title);
  }
  for (const [id, title] of snapshot.trackedPullRequestTitles ?? []) {
    add(id, shortKeyFromWorkId(id), title);
  }
  return index;
}

function resolveWork(
  workId: WorkId,
  index: ReadonlyMap<WorkId, WorkSummary>,
): WorkSummary {
  return index.get(workId) ?? { key: shortKeyFromWorkId(workId), title: null };
}

function liveTerminalToDetails(terminal: LiveTerminal): TerminalDetails {
  return {
    exitCode: terminal.exit_code ?? null,
    message: null,
    reason: terminal.reason ?? null,
    signal: terminal.signal ?? null,
    state: terminal.state,
    status: terminal.status ?? null,
    title: terminal.title ?? null,
  };
}

function terminationNote(terminal: TerminalDetails): string | null {
  const reason = collapseText(terminal.reason ?? "");
  const { exitCode, signal } = terminal;
  if (reason === "killed" && signal !== null && signal !== undefined) {
    return `killed by signal ${signal}`;
  }
  if (exitCode !== null && exitCode !== undefined) {
    return `exit code ${exitCode}`;
  }
  if (signal !== null && signal !== undefined) {
    return `signal ${signal}`;
  }
  return reason === "" ? null : `reason ${reason}`;
}

function pickDetailText(
  terminal: TerminalDetails,
  skipTitle: string | null | undefined,
): string {
  const message = collapseText(terminal.message ?? "");
  const title = collapseText(terminal.title ?? "");
  return message || (title === collapseText(skipTitle ?? "") ? "" : title);
}

function formatTerminalContext(
  terminal: TerminalDetails | undefined,
  options: Readonly<{
    includeStatus: boolean;
    skipTitle?: string | null | undefined;
  }>,
): string | null {
  if (terminal === undefined) {
    return null;
  }
  const parts: string[] = [];
  const termination = terminationNote(terminal);
  if (termination !== null) {
    parts.push(termination);
  }
  const status = collapseText(terminal.status ?? "");
  if (options.includeStatus && status !== "") {
    parts.push(`status ${status}`);
  }
  const detail = pickDetailText(terminal, options.skipTitle);
  const meta = parts.join(", ");
  if (meta !== "" && detail !== "") {
    return `${meta}: ${detail}`;
  }
  return detail || meta || null;
}

function formatTitle(
  key: string,
  itemTitle: string | null,
  suffix: string,
): string {
  const cleanKey = truncateText(collapseText(key), MAX_KEY_LEN);
  const cleanSuffix = truncateText(collapseText(suffix), MAX_SUFFIX_LEN);
  const cleanItem = itemTitle === null ? "" : collapseText(itemTitle);
  const shortForm = `${cleanKey}${TITLE_REASON_SEP}${cleanSuffix}`;
  if (cleanItem === "") {
    return truncateText(shortForm, MAX_HUMAN_TITLE_LEN);
  }
  const full = `${cleanKey}${TITLE_KEY_SEP}${cleanItem}${TITLE_REASON_SEP}${cleanSuffix}`;
  if (full.length <= MAX_HUMAN_TITLE_LEN) {
    return full;
  }
  const budget = MAX_HUMAN_TITLE_LEN - shortForm.length - TITLE_KEY_SEP.length;
  if (budget >= MIN_TITLE_BUDGET) {
    return `${cleanKey}${TITLE_KEY_SEP}${truncateText(cleanItem, budget)}${TITLE_REASON_SEP}${cleanSuffix}`;
  }
  return truncateText(shortForm, MAX_HUMAN_TITLE_LEN);
}

function appendContext(base: string, detail: string | null): string {
  const cleanBase = collapseText(base).replace(/\.$/u, "");
  if (detail === null || detail === "") {
    return `${truncateText(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
  }
  const full = `${cleanBase} (${detail}).`;
  if (full.length <= MAX_HUMAN_BODY_LEN) {
    return full;
  }
  const budget = MAX_HUMAN_BODY_LEN - cleanBase.length - CONTEXT_WRAPPER_LEN;
  if (budget >= MIN_DETAIL_BUDGET) {
    return `${cleanBase} (${truncateText(detail, budget)}).`;
  }
  return `${truncateText(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
}

function formatRunIntervention(
  input: Readonly<{
    reason: RunInterventionReasonCode;
    work: WorkSummary;
    summary?: string | undefined;
    terminal?: TerminalDetails | undefined;
  }>,
): FormattedIntervention {
  const copy = RUN_REASON_COPY[input.reason];
  const summaryText = collapseText(input.summary ?? "");
  const terminalDetail =
    input.terminal === undefined
      ? ""
      : pickDetailText(input.terminal, input.work.title);
  const detailText = summaryText || terminalDetail;
  const detail =
    summaryText ||
    formatTerminalContext(input.terminal, {
      includeStatus: true,
      skipTitle: input.work.title,
    });
  return {
    body: appendContext(copy.description, detail),
    reason: buildReasonPayload({
      code: input.reason,
      ...(detailText === "" ? {} : { detail: detailText }),
      ...(input.terminal === undefined ? {} : { terminal: input.terminal }),
      workKey: input.work.key,
      workTitle: input.work.title,
    }),
    title: formatTitle(input.work.key, input.work.title, copy.label),
  };
}

function formatTerminalIntervention(
  input: Readonly<{
    terminal: LiveTerminal;
    status: string;
    work: WorkSummary | null;
  }>,
): FormattedIntervention {
  const copy = TERMINAL_STATUS_COPY[input.status] ?? {
    code: "terminal_status" as const,
    description: `Terminal in ${input.status} state; human intervention required`,
    label: input.status,
  };
  const fallbackLabel =
    collapseText(
      input.terminal.name ?? input.terminal.where ?? input.terminal.address,
    ) || input.terminal.address;
  const details = liveTerminalToDetails(input.terminal);
  const title =
    input.work === null
      ? formatTitle(fallbackLabel, null, copy.label)
      : formatTitle(input.work.key, input.work.title, copy.label);
  const detailText = pickDetailText(
    details,
    input.work?.title ?? fallbackLabel,
  );
  const detail = formatTerminalContext(details, {
    includeStatus: false,
    skipTitle: input.work?.title ?? fallbackLabel,
  });
  return {
    body: appendContext(copy.description, detail),
    reason: buildReasonPayload({
      code: copy.code,
      ...(detailText === "" ? {} : { detail: detailText }),
      terminal: details,
      terminalStatus: input.status,
      workKey: input.work?.key ?? fallbackLabel,
      workTitle: input.work?.title ?? null,
    }),
    title,
  };
}

export type { FormattedIntervention, WorkSummary };
export {
  buildWorkIndex,
  formatRunIntervention,
  formatTerminalIntervention,
  liveTerminalToDetails,
  resolveWork,
};

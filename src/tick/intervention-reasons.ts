import type {
  InterventionReason,
  RunInterventionReasonCode,
  TerminalInterventionReasonCode,
} from "./types.ts";
import type { TerminalDetails } from "./hc.ts";

const MAX_KEY_LEN = 48;
const MAX_WORK_TITLE_LEN = 300;
const MAX_HUMAN_TITLE_LEN = 180;
const MAX_SUFFIX_LEN = 80;
const MIN_TITLE_BUDGET = 12;
const MIN_DETAIL_BUDGET = 16;
const CONTEXT_WRAPPER_LEN = 4;
const TITLE_KEY_SEP = " · ";
const TITLE_REASON_SEP = " — ";
const MAX_HUMAN_BODY_LEN = 200;
const MAX_TERMINAL_STATUS_LEN = 64;

const RUN_REASON_COPY: Readonly<
  Record<
    RunInterventionReasonCode,
    Readonly<{ label: string; description: string }>
  >
> = {
  fix_no_push: {
    description: "Fix finished without pushing a new commit to the PR",
    label: "Fix without push",
  },
  launch_uncertain: {
    description:
      "Uncertain launch: check whether the terminal is running before relaunching",
    label: "Uncertain launch",
  },
  review_no_verdict: {
    description: "Review finished without a verdict on the current SHA",
    label: "Review without verdict",
  },
  run_blocked: {
    description: "Agent reported blocked",
    label: "Blocked (blocked)",
  },
  run_no_change: {
    description: "Agent reported no_change",
    label: "No change (no_change)",
  },
  run_no_pr: {
    description: "Terminal finished without a linked PR or result file",
    label: "Finished without PR",
  },
  terminal_close_failed: {
    description: "Failed to close terminal",
    label: "Close failed",
  },
  terminal_not_found: {
    description:
      "Terminal not found in hc; check progress before relaunching or closing",
    label: "Terminal not found",
  },
};

const TERMINAL_STATUS_COPY: Readonly<
  Record<
    string,
    Readonly<{
      code: TerminalInterventionReasonCode;
      label: string;
      description: string;
    }>
  >
> = {
  auth: {
    code: "terminal_auth",
    description: "Terminal waiting for authorization or authentication",
    label: "Authorization required",
  },
  blocked: {
    code: "terminal_blocked",
    description: "Terminal waiting for a human reply to continue",
    label: "Blocked",
  },
  error: {
    code: "terminal_error",
    description: "Terminal stopped with an error; check output before resuming",
    label: "Error",
  },
  question: {
    code: "terminal_question",
    description: "Agent is asking a question and waiting for your reply",
    label: "Agent question",
  },
  trust: {
    code: "terminal_trust",
    description: "Terminal waiting for folder trust confirmation",
    label: "Trust required",
  },
};

function collapseText(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return maxLength <= 1
    ? value.slice(0, maxLength)
    : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildReasonPayload(
  input: Readonly<{
    code: InterventionReason["code"];
    workKey: string | null;
    workTitle: string | null;
    detail?: string | undefined;
    terminal?: TerminalDetails | undefined;
    terminalStatus?: string | undefined;
  }>,
): InterventionReason {
  const cleanKey =
    input.workKey === null
      ? ""
      : truncateText(collapseText(input.workKey), MAX_KEY_LEN);
  const cleanTitle =
    input.workTitle === null
      ? ""
      : truncateText(collapseText(input.workTitle), MAX_WORK_TITLE_LEN);
  const cleanDetail =
    input.detail === undefined
      ? ""
      : truncateText(collapseText(input.detail), MAX_HUMAN_BODY_LEN);
  const cleanStatus = truncateText(
    collapseText(input.terminalStatus ?? input.terminal?.status ?? ""),
    MAX_TERMINAL_STATUS_LEN,
  );
  const cleanTermReason = truncateText(
    collapseText(input.terminal?.reason ?? ""),
    MAX_TERMINAL_STATUS_LEN,
  );
  return {
    code: input.code,
    ...(cleanDetail === "" ? {} : { detail: cleanDetail }),
    ...(typeof input.terminal?.exitCode === "number" &&
    Number.isInteger(input.terminal.exitCode)
      ? { exit_code: input.terminal.exitCode }
      : {}),
    ...(typeof input.terminal?.signal === "number" &&
    Number.isInteger(input.terminal.signal)
      ? { signal: input.terminal.signal }
      : {}),
    ...(cleanStatus === "" ? {} : { terminal_status: cleanStatus }),
    ...(cleanTermReason === "" ? {} : { termination_reason: cleanTermReason }),
    ...(cleanKey === "" ? {} : { work_key: cleanKey }),
    ...(cleanTitle === "" ? {} : { work_title: cleanTitle }),
  };
}

function formatTitle(
  key: string | null,
  itemTitle: string | null,
  reasonLabel: string,
): string {
  const cleanKey =
    key === null ? "" : truncateText(collapseText(key), MAX_KEY_LEN);
  const cleanReason = truncateText(collapseText(reasonLabel), MAX_SUFFIX_LEN);
  const cleanItem = itemTitle === null ? "" : collapseText(itemTitle);
  const lead =
    cleanKey === "" ? cleanReason : `${cleanKey}${TITLE_KEY_SEP}${cleanReason}`;
  if (cleanItem === "") {
    return truncateText(lead, MAX_HUMAN_TITLE_LEN);
  }
  const full = `${lead}${TITLE_REASON_SEP}${cleanItem}`;
  if (full.length <= MAX_HUMAN_TITLE_LEN) {
    return full;
  }
  const budget = MAX_HUMAN_TITLE_LEN - lead.length - TITLE_REASON_SEP.length;
  if (budget >= MIN_TITLE_BUDGET) {
    return `${lead}${TITLE_REASON_SEP}${truncateText(cleanItem, budget)}`;
  }
  return truncateText(lead, MAX_HUMAN_TITLE_LEN);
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

export {
  MAX_HUMAN_BODY_LEN,
  MAX_KEY_LEN,
  RUN_REASON_COPY,
  TERMINAL_STATUS_COPY,
  appendContext,
  buildReasonPayload,
  collapseText,
  formatTitle,
  truncateText,
};

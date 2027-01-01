import type {
  InterventionReason,
  RunInterventionReasonCode,
  TerminalInterventionReasonCode,
} from "./types.ts";
import type { TerminalDetails } from "./hc.ts";

const MAX_KEY_LEN = 48;
const MAX_WORK_TITLE_LEN = 300;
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
    workKey: string;
    workTitle: string | null;
    detail?: string | undefined;
    terminal?: TerminalDetails | undefined;
    terminalStatus?: string | undefined;
  }>,
): InterventionReason {
  const cleanKey = truncateText(collapseText(input.workKey), MAX_KEY_LEN);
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

export {
  MAX_HUMAN_BODY_LEN,
  MAX_KEY_LEN,
  RUN_REASON_COPY,
  TERMINAL_STATUS_COPY,
  buildReasonPayload,
  collapseText,
  truncateText,
};

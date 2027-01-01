import { EXIT, parseRepo, parseSha, workId } from "../contracts.ts";
import type { Sha, WorkId } from "../contracts.ts";
import { runClose, runDismiss, runInterrupt, runReply } from "./actions.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { dispatchArbitrate } from "../arbitrate/dispatch.ts";
import { runLaunch } from "./launch.ts";
import { runTriage } from "./triage.ts";

const ACTIONS_USAGE = `Usage: cockpit-tick once [--read-only] [--json]
       cockpit-tick watch [--interval-seconds <n>] [--prune-interval-seconds <n>]
       cockpit-tick launch --kind <ticket|review> --id <work_id> [--template <name>] [--if-updated-at <ts> | --if-sha <sha>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick fix --id <pr_work_id> --if-sha <sha> [--template <name>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick close --terminal <t> --fingerprint <fp> [--state <abandoned|to_resume>]
       cockpit-tick dismiss --fingerprint <fp>
       cockpit-tick reply --id <item_id> --terminal <t> --fingerprint <fp> --answer <text> [--confirm-retry]
       cockpit-tick interrupt --terminal <t> --fingerprint <fp>
       cockpit-tick arbitrate --repo <owner/name> --mode <prepare|full_auto> [--template <name>] [--space <id>] [--tab <id>]
       cockpit-tick decide|defer --id <D001> --if-revision <rev> --note <text> [--option <key>]
       cockpit-tick triage --action <assign|close> --id <github_issue_work_id>
`;

const GITHUB_WORK =
  /^github:(?<repo>[^/]+\/[^/]+)\/(?<kind>issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BITBUCKET_WORK =
  /^bitbucket:(?<repo>[^/]+\/[^/]+)\/pull-requests\/(?<num>[1-9][0-9]*)$/u;

const LAUNCH_VALUE_FLAGS = new Set([
  "--kind",
  "--id",
  "--template",
  "--if-updated-at",
  "--if-sha",
  "--space",
  "--tab",
  "--branch",
]);
const FIX_VALUE_FLAGS = new Set([
  "--id",
  "--template",
  "--if-sha",
  "--space",
  "--tab",
  "--branch",
]);
const CLOSE_VALUE_FLAGS = new Set(["--terminal", "--fingerprint", "--state"]);
const DISMISS_VALUE_FLAGS = new Set(["--fingerprint"]);
const REPLY_VALUE_FLAGS = new Set([
  "--id",
  "--terminal",
  "--fingerprint",
  "--answer",
]);
const REPLY_BOOL_FLAGS = new Set(["--confirm-retry"]);
const INTERRUPT_VALUE_FLAGS = new Set(["--terminal", "--fingerprint"]);
const TRIAGE_VALUE_FLAGS = new Set(["--action", "--id"]);
const GITHUB_ISSUE_WORK =
  /^github:(?<repo>[^/]+\/[^/]+)\/issues\/(?<num>[1-9][0-9]*)$/u;

function parseFlags(
  argv: readonly string[],
  valueFlags: ReadonlySet<string>,
  boolFlags: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (values.has(token)) {
      return null;
    }
    if (valueFlags.has(token)) {
      const next = argv[index + 1];
      if (
        next === undefined ||
        (token !== "--answer" && next.startsWith("--"))
      ) {
        return null;
      }
      values.set(token, next);
      index += 1;
    } else if (boolFlags.has(token)) {
      values.set(token, "true");
    } else {
      return null;
    }
    index += 1;
  }
  return values;
}

function parseWorkId(raw: string | undefined): WorkId | null {
  if (raw === undefined) {
    return null;
  }
  if (raw.startsWith("linear:")) {
    return workId.linear(raw.slice("linear:".length));
  }
  const gh = GITHUB_WORK.exec(raw)?.groups;
  if (gh !== undefined) {
    const repo = parseRepo(gh.repo ?? "");
    if (repo === null) {
      return null;
    }
    const number = Number(gh.num);
    return gh.kind === "issues"
      ? workId.githubIssue(repo, number)
      : workId.githubPullRequest(repo, number);
  }
  const bb = BITBUCKET_WORK.exec(raw)?.groups;
  if (bb !== undefined) {
    const repo = parseRepo(bb.repo ?? "");
    return repo === null
      ? null
      : workId.bitbucketPullRequest(repo, Number(bb.num));
  }
  return null;
}

function parseShaOption(
  value: string | undefined,
): Sha | undefined | "invalid" {
  if (value === undefined) {
    return undefined;
  }
  return parseSha(value) ?? "invalid";
}

function dispatchLaunch(
  input: Readonly<{
    verb: "launch" | "fix";
    flags: readonly string[];
    sources: Sources;
  }>,
  io: Io,
): Promise<number> {
  const { flags, sources, verb } = input;
  const parsed = parseFlags(
    flags,
    verb === "fix" ? FIX_VALUE_FLAGS : LAUNCH_VALUE_FLAGS,
  );
  if (parsed === null) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  const kind = verb === "fix" ? "fix" : parsed.get("--kind");
  const parsedId = parseWorkId(parsed.get("--id"));
  const sha = parseShaOption(parsed.get("--if-sha"));
  if (
    (kind !== "ticket" && kind !== "review" && kind !== "fix") ||
    parsedId === null ||
    sha === "invalid"
  ) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runLaunch(
    {
      branch: parsed.get("--branch"),
      ifSha: sha,
      ifUpdatedAt: parsed.get("--if-updated-at"),
      kind,
      space: parsed.get("--space"),
      tab: parsed.get("--tab"),
      template: parsed.get("--template"),
      workId: parsedId,
    },
    sources,
    io,
  );
}

function dispatchClose(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, CLOSE_VALUE_FLAGS);
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  const rawState = parsed?.get("--state") ?? "abandoned";
  if (
    parsed === null ||
    terminal === "" ||
    fingerprint === "" ||
    (rawState !== "abandoned" && rawState !== "to_resume")
  ) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runClose({ fingerprint, state: rawState, terminal }, io);
}

function dispatchDismiss(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, DISMISS_VALUE_FLAGS);
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  if (parsed === null || fingerprint === "") {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runDismiss({ fingerprint }, io);
}

function dispatchReply(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, REPLY_VALUE_FLAGS, REPLY_BOOL_FLAGS);
  const itemId = parsed?.get("--id") ?? "";
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  const answer = parsed?.get("--answer") ?? "";
  if (
    parsed === null ||
    itemId === "" ||
    terminal === "" ||
    fingerprint === ""
  ) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runReply(
    {
      answer,
      confirmRetry: parsed.has("--confirm-retry"),
      fingerprint,
      itemId,
      terminal,
    },
    io,
  );
}

function dispatchInterrupt(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, INTERRUPT_VALUE_FLAGS);
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  if (parsed === null || terminal === "" || fingerprint === "") {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runInterrupt({ fingerprint, terminal }, io);
}

function dispatchTriage(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, TRIAGE_VALUE_FLAGS);
  const action = parsed?.get("--action");
  const groups = GITHUB_ISSUE_WORK.exec(parsed?.get("--id") ?? "")?.groups;
  const repo = parseRepo(groups?.repo ?? "");
  const number = Number(groups?.num ?? "0");
  if (
    parsed === null ||
    (action !== "assign" && action !== "close") ||
    repo === null ||
    !Number.isInteger(number) ||
    number < 1
  ) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runTriage(
    { action, number, repo, workId: workId.githubIssue(repo, number) },
    io,
  );
}

function dispatchTickAction(
  verb: string,
  flags: readonly string[],
  context: Readonly<{ sources: Sources; io: Io }>,
): Promise<number> {
  const { io, sources } = context;
  if (verb === "launch" || verb === "fix") {
    return dispatchLaunch({ flags, sources, verb }, io);
  }
  if (verb === "close") {
    return dispatchClose(flags, io);
  }
  if (verb === "dismiss") {
    return dispatchDismiss(flags, io);
  }
  if (verb === "reply") {
    return dispatchReply(flags, io);
  }
  if (verb === "interrupt") {
    return dispatchInterrupt(flags, io);
  }
  if (verb === "triage") {
    return dispatchTriage(flags, io);
  }
  const arbitrate = dispatchArbitrate(verb, flags, io);
  if (arbitrate !== null) {
    return arbitrate;
  }
  io.err(ACTIONS_USAGE);
  return Promise.resolve(EXIT.usage);
}

export { ACTIONS_USAGE, dispatchTickAction };

import { EXIT, parseRepo, parseSha, workId } from "../contracts.ts";
import { dispatchActivity, parseCliFlags } from "./activity-cli.ts";
import {
  parseQuickLaunchFlags,
  runLaunch,
  runLaunchPreview,
  runQuickLaunch,
} from "./launch.ts";
import {
  parseRestorableRunState,
  runClose,
  runDismiss,
  runInterrupt,
  runReply,
  runRestore,
} from "./actions.ts";
import type { Io } from "../tool.ts";
import type { Sha } from "../contracts.ts";
import type { Sources } from "./types.ts";
import { dispatchArbitrate } from "../arbitrate/dispatch.ts";
import { dispatchFeedback } from "./feedback-cli.ts";
import { parseOptionalWorkId } from "./feedback-audit.ts";
import { runTriage } from "./triage.ts";

const ACTIONS_USAGE = `Usage: cockpit-tick once [--read-only] [--json]
       cockpit-tick watch [--interval-seconds <n>] [--prune-interval-seconds <n>]
       cockpit-tick launch --kind <ticket|review> --id <work_id> [--template <name>] [--if-updated-at <ts> | --if-sha <sha>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick quick-launch (--repo <owner/name> | --folder <path>) --agent <codex|agy> [--mode <main|worktree>] [--branch <b>] [--prompt <text>] [--space <id>] [--label <name>]
       cockpit-tick fix --id <pr_work_id> --if-sha <sha> [--template <name>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick preview-prompt --kind <ticket|review|fix> --id <work_id> [--if-updated-at <ts> | --if-sha <sha>] [--branch <b>]
       cockpit-tick close --terminal <t> --fingerprint <fp> [--state <abandoned|to_resume>] [--defer-terminal]
       cockpit-tick dismiss --fingerprint <fp>
       cockpit-tick reply --id <item_id> --terminal <t> --fingerprint <fp> --answer <text> [--confirm-retry]
       cockpit-tick interrupt --terminal <t> --fingerprint <fp> [--defer-terminal]
       cockpit-tick restore --run <run_id> --state <state> [--fingerprint <fp>]
       cockpit-tick arbitrate --repo <owner/name> --mode <prepare|full_auto> [--template <name>] [--space <id>] [--tab <id>]
       cockpit-tick decide|defer --id <D001> --if-revision <rev> --note <text> [--option <key>]
       cockpit-tick triage --action <assign|close> --id <github_issue_work_id>
       cockpit-tick feedback preview --target <cockpit|harness> --title <text> [--note <text>] [--fingerprint <fp>] [--repo <owner/name>]
       cockpit-tick feedback create --target <cockpit|harness> --title <text> [--note <text>] [--fingerprint <fp>] [--repo <owner/name>] [--if-preview-hash <sha256>] [--yes]
       cockpit-tick feedback dismiss --fingerprint <fp>
       cockpit-tick activity [--repo <owner/name>] [--event <event>] [--limit <n>] [--json]
`;

const GITHUB_ISSUE_WORK =
  /^github:(?<repo>[^/]+\/[^/]+)\/issues\/(?<num>[1-9][0-9]*)$/u;

const FIX_VALUE_FLAGS = new Set([
  "--id",
  "--template",
  "--if-sha",
  "--space",
  "--tab",
  "--branch",
]);
const LAUNCH_FLAGS_BY_VERB = {
  fix: FIX_VALUE_FLAGS,
  launch: new Set(["--kind", "--if-updated-at", ...FIX_VALUE_FLAGS]),
  "preview-prompt": new Set([
    "--kind",
    "--id",
    "--if-updated-at",
    "--if-sha",
    "--branch",
  ]),
} as const;
const DEFER_BOOL_FLAGS = new Set(["--defer-terminal"]);
const REPLY_VALUE_FLAGS = new Set([
  "--id",
  "--terminal",
  "--fingerprint",
  "--answer",
]);

function usageError(io: Io): Promise<number> {
  io.err(ACTIONS_USAGE);
  return Promise.resolve(EXIT.usage);
}

const parseFlags = parseCliFlags;

function parseShaOption(
  value: string | undefined,
): Sha | undefined | "invalid" {
  return value === undefined ? undefined : (parseSha(value) ?? "invalid");
}

function dispatchLaunch(
  input: Readonly<{
    verb: "launch" | "fix" | "preview-prompt";
    flags: readonly string[];
    sources: Sources;
  }>,
  io: Io,
): Promise<number> {
  const { flags, sources, verb } = input;
  const parsed = parseFlags(flags, LAUNCH_FLAGS_BY_VERB[verb]);
  if (parsed === null) {
    return usageError(io);
  }
  const kind = verb === "fix" ? "fix" : parsed.get("--kind");
  const parsedId = parseOptionalWorkId(parsed.get("--id"));
  const sha = parseShaOption(parsed.get("--if-sha"));
  if (
    (kind !== "ticket" && kind !== "review" && kind !== "fix") ||
    parsedId === null ||
    sha === "invalid"
  ) {
    return usageError(io);
  }
  const runner = verb === "preview-prompt" ? runLaunchPreview : runLaunch;
  return runner(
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
  const parsed = parseFlags(
    flags,
    new Set(["--terminal", "--fingerprint", "--state"]),
    DEFER_BOOL_FLAGS,
  );
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  const rawState = parsed?.get("--state") ?? "abandoned";
  const deferTerminal = parsed?.has("--defer-terminal") ?? false;
  return parsed === null ||
    terminal === "" ||
    fingerprint === "" ||
    (rawState !== "abandoned" && rawState !== "to_resume") ||
    (deferTerminal && rawState !== "abandoned")
    ? usageError(io)
    : runClose({ deferTerminal, fingerprint, state: rawState, terminal }, io);
}

function dispatchDismiss(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, new Set(["--fingerprint"]));
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  return parsed === null || fingerprint === ""
    ? usageError(io)
    : runDismiss({ fingerprint }, io);
}

function dispatchReply(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(
    flags,
    REPLY_VALUE_FLAGS,
    new Set(["--confirm-retry"]),
  );
  const itemId = parsed?.get("--id") ?? "";
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  return parsed === null ||
    itemId === "" ||
    terminal === "" ||
    fingerprint === ""
    ? usageError(io)
    : runReply(
        {
          answer: parsed.get("--answer") ?? "",
          confirmRetry: parsed.has("--confirm-retry"),
          fingerprint,
          itemId,
          terminal,
        },
        io,
      );
}

function dispatchInterrupt(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(
    flags,
    new Set(["--terminal", "--fingerprint"]),
    DEFER_BOOL_FLAGS,
  );
  const terminal = parsed?.get("--terminal") ?? "";
  const fingerprint = parsed?.get("--fingerprint") ?? "";
  return parsed === null || terminal === "" || fingerprint === ""
    ? usageError(io)
    : runInterrupt(
        {
          deferTerminal: parsed.has("--defer-terminal"),
          fingerprint,
          terminal,
        },
        io,
      );
}

function dispatchRestore(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(
    flags,
    new Set(["--run", "--state", "--fingerprint"]),
  );
  const runId = parsed?.get("--run") ?? "";
  const state = parseRestorableRunState(parsed?.get("--state") ?? "");
  return parsed === null || runId === "" || state === null
    ? usageError(io)
    : runRestore(
        { fingerprint: parsed.get("--fingerprint"), runId, state },
        io,
      );
}

function dispatchTriage(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseFlags(flags, new Set(["--action", "--id"]));
  const action = parsed?.get("--action");
  const groups = GITHUB_ISSUE_WORK.exec(parsed?.get("--id") ?? "")?.groups;
  const repo = parseRepo(groups?.repo ?? "");
  const number = Number(groups?.num ?? "0");
  const invalid =
    parsed === null ||
    (action !== "assign" && action !== "close") ||
    repo === null ||
    !Number.isInteger(number) ||
    number < 1;
  return invalid
    ? usageError(io)
    : runTriage(
        { action, number, repo, workId: workId.githubIssue(repo, number) },
        io,
      );
}

function dispatchQuickLaunch(
  flags: readonly string[],
  io: Io,
): Promise<number> {
  const command = parseQuickLaunchFlags(flags);
  return command === null ? usageError(io) : runQuickLaunch(command, io);
}

const ACTION_HANDLERS: Readonly<
  Record<string, (flags: readonly string[], io: Io) => Promise<number>>
> = {
  activity: (flags, io) => dispatchActivity(flags, io, ACTIONS_USAGE),
  close: dispatchClose,
  dismiss: dispatchDismiss,
  feedback: dispatchFeedback,
  interrupt: dispatchInterrupt,
  "quick-launch": dispatchQuickLaunch,
  reply: dispatchReply,
  restore: dispatchRestore,
  triage: dispatchTriage,
};

function dispatchTickAction(
  verb: string,
  flags: readonly string[],
  context: Readonly<{ sources: Sources; io: Io }>,
): Promise<number> {
  const { io, sources } = context;
  if (verb === "launch" || verb === "fix" || verb === "preview-prompt") {
    return dispatchLaunch({ flags, sources, verb }, io);
  }
  const handler = ACTION_HANDLERS[verb];
  return handler === undefined
    ? (dispatchArbitrate(verb, flags, io) ?? usageError(io))
    : handler(flags, io);
}

export { ACTIONS_USAGE, dispatchTickAction };

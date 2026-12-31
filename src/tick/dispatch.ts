import { EXIT, parseRepo, parseSha, workId } from "../contracts.ts";
import type { Sha, WorkId } from "../contracts.ts";
import { runClose, runInterrupt, runReply } from "./actions.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { runLaunch } from "./launch.ts";

const ACTIONS_USAGE = `Usage: cockpit-tick once [--read-only] [--json]
       cockpit-tick launch --kind <ticket|review> --id <work_id> [--template <name>] [--if-updated-at <ts> | --if-sha <sha>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick fix --id <pr_work_id> --if-sha <sha> [--template <name>] [--space <id>] [--tab <id>] [--branch <b>]
       cockpit-tick close --terminal <t> --fingerprint <fp> [--state <abandoned|to_resume>]
       cockpit-tick reply --id <item_id> --terminal <t> --fingerprint <fp> --answer <text> [--confirm-retry]
       cockpit-tick interrupt --terminal <t> --fingerprint <fp>
`;

const GITHUB_WORK =
  /^github:(?<repo>[^/]+\/[^/]+)\/(?<kind>issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BITBUCKET_WORK =
  /^bitbucket:(?<repo>[^/]+\/[^/]+)\/pull-requests\/(?<num>[1-9][0-9]*)$/u;

function flag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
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
  const kind = verb === "fix" ? "fix" : flag(flags, "--kind");
  const parsedId = parseWorkId(flag(flags, "--id"));
  const sha = parseShaOption(flag(flags, "--if-sha"));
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
      branch: flag(flags, "--branch"),
      ifSha: sha,
      ifUpdatedAt: flag(flags, "--if-updated-at"),
      kind,
      space: flag(flags, "--space"),
      tab: flag(flags, "--tab"),
      template: flag(flags, "--template"),
      workId: parsedId,
    },
    sources,
    io,
  );
}

function dispatchClose(flags: readonly string[], io: Io): Promise<number> {
  const terminal = flag(flags, "--terminal") ?? "";
  const fingerprint = flag(flags, "--fingerprint") ?? "";
  const rawState = flag(flags, "--state") ?? "abandoned";
  if (
    terminal === "" ||
    fingerprint === "" ||
    (rawState !== "abandoned" && rawState !== "to_resume")
  ) {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runClose({ fingerprint, state: rawState, terminal }, io);
}

function dispatchReply(flags: readonly string[], io: Io): Promise<number> {
  const itemId = flag(flags, "--id") ?? "";
  const terminal = flag(flags, "--terminal") ?? "";
  const fingerprint = flag(flags, "--fingerprint") ?? "";
  const answer = flag(flags, "--answer") ?? "";
  if (itemId === "" || terminal === "" || fingerprint === "") {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runReply(
    {
      answer,
      confirmRetry: flags.includes("--confirm-retry"),
      fingerprint,
      itemId,
      terminal,
    },
    io,
  );
}

function dispatchInterrupt(flags: readonly string[], io: Io): Promise<number> {
  const terminal = flag(flags, "--terminal") ?? "";
  const fingerprint = flag(flags, "--fingerprint") ?? "";
  if (terminal === "" || fingerprint === "") {
    io.err(ACTIONS_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runInterrupt({ fingerprint, terminal }, io);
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
  if (verb === "reply") {
    return dispatchReply(flags, io);
  }
  if (verb === "interrupt") {
    return dispatchInterrupt(flags, io);
  }
  io.err(ACTIONS_USAGE);
  return Promise.resolve(EXIT.usage);
}

export { ACTIONS_USAGE, dispatchTickAction };

import { EXIT, timestamp } from "../contracts.ts";
import type { Environment, Paths } from "../paths.ts";
import type { LaunchCommand, ResolvedTarget } from "./launch-target.ts";
import { type LaunchSpec, launchTerminal } from "./hc-actions.ts";
import { type PromptResolution, renderPrompt } from "../prompts/render.ts";
import { reserveRun, updateRun } from "./run-store.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import { ensureWorktree } from "../wt/ensure.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

const MAX_NAME_LEN = 32;
const DEFAULT_TEMPLATE = "agy";
const RADIX_HEX = 16;
const HEX_BYTES = 3;
const BYTE_HEX_LEN = 2;

type ReadyTarget = Extract<ResolvedTarget, { ok: true }>;

interface LaunchOutcome {
  readonly code: number;
  readonly runId: string | null;
  readonly branch: string | null;
  readonly sha: ReadyTarget["sha"];
}

interface LaunchContext {
  readonly command: LaunchCommand;
  readonly target: ReadyTarget;
  readonly paths: Paths;
  readonly database: Database;
  readonly io: Io;
}

interface PreparedLaunch {
  readonly runId: string;
  readonly prompt: string;
  readonly entrySkill: string | null;
  readonly worktree: string;
}

function makeRunId(now: Readonly<Date>): string {
  const iso = now
    .toISOString()
    .replaceAll(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
  const bytes = new Uint8Array(HEX_BYTES);
  crypto.getRandomValues(bytes);
  const hex = [...bytes]
    .map((byte) => byte.toString(RADIX_HEX).padStart(BYTE_HEX_LEN, "0"))
    .join("");
  return `${iso}-${hex}`;
}

function shortName(kind: string, key: string): string {
  const cleaned = `${kind}-${key}`
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return cleaned.slice(0, MAX_NAME_LEN) || `${kind}-agent`;
}

function templateFor(command: LaunchCommand, target: ReadyTarget): string {
  if (command.template !== undefined && command.template !== "") {
    return command.template;
  }
  return command.kind === "review"
    ? (target.repoConfig.review_template ?? DEFAULT_TEMPLATE)
    : (target.repoConfig.ticket_template ?? DEFAULT_TEMPLATE);
}

function ensureForLaunch(
  context: LaunchContext,
): ReturnType<typeof ensureWorktree> {
  const { command, database, io, target } = context;
  const request =
    command.kind === "review" && target.sha !== null
      ? {
          checkout: target.repoConfig.checkout,
          kind: "review" as const,
          number: target.prNumber ?? 1,
          repo: target.repo,
          sha: target.sha,
          workKey: command.workId,
        }
      : {
          branch: target.branch,
          checkout: target.repoConfig.checkout,
          kind: "branch" as const,
          repo: target.repo,
          workKey: command.workId,
        };
  return ensureWorktree(request, io, database);
}

function buildLaunchSpec(
  context: LaunchContext,
  prepared: PreparedLaunch,
): LaunchSpec {
  const { command, target } = context;
  return {
    cwd: prepared.worktree,
    labels: {
      kind: command.kind,
      repo: target.repo,
      runId: prepared.runId,
      sha: target.sha ?? undefined,
      space: command.space,
      tab: command.tab,
      workId: command.workId,
    },
    name: shortName(command.kind, target.nameKey),
    prompt: prepared.prompt,
    spaceLabel: target.spaceLabel,
    template: templateFor(command, target),
  };
}

async function spawnAndRecord(
  context: LaunchContext,
  prepared: PreparedLaunch,
): Promise<LaunchOutcome> {
  const { command, database, io, target } = context;
  const launched = await launchTerminal(buildLaunchSpec(context, prepared), io);
  if (!launched.ok) {
    const state = launched.uncertain ? "uncertain" : "abandoned";
    updateRun(database, {
      now: timestamp(io.now()),
      runId: prepared.runId,
      state,
    });
    io.err(`cockpit-tick: ${launched.error}\n`);
    return {
      branch: target.branch,
      code: launched.uncertain ? EXIT.uncertain : EXIT.source,
      runId: prepared.runId,
      sha: target.sha,
    };
  }
  updateRun(database, {
    now: timestamp(io.now()),
    runId: prepared.runId,
    state: launched.firstMessageSent ? "active" : "uncertain",
    terminalId: launched.address,
  });
  const payload = {
    entry_skill: prepared.entrySkill,
    first_message_sent: launched.firstMessageSent,
    reason: launched.reason,
    run_id: prepared.runId,
    terminal_id: launched.address,
    v: 1,
    work_id: command.workId,
    worktree: prepared.worktree,
  };
  io.out(`${JSON.stringify(payload)}\n`);
  return {
    branch: target.branch,
    code: launched.firstMessageSent ? EXIT.ok : EXIT.uncertain,
    runId: prepared.runId,
    sha: target.sha,
  };
}

function renderLaunchPrompt(
  options: Readonly<{
    environment: Environment;
    kind: LaunchCommand["kind"];
    runId: string;
    stateDirectory: string;
    target: ReadyTarget;
  }>,
): PromptResolution {
  return renderPrompt({
    environment: options.environment,
    kind: options.kind,
    previousMergedPr: options.target.previousMergedPr,
    prompts: options.target.repoConfig.prompts,
    variables: {
      ...options.target.variables,
      result_path: `${options.stateDirectory}/runs/${options.runId}.json`,
      verdict_path: `${options.stateDirectory}/verdicts/${options.runId}.json`,
    },
  });
}

async function executeLaunch(context: LaunchContext): Promise<LaunchOutcome> {
  const { command, database, io, paths, target } = context;
  const runId = makeRunId(io.now());
  const promptResult = renderLaunchPrompt({
    environment: io.env,
    kind: command.kind,
    runId,
    stateDirectory: paths.stateDirectory,
    target,
  });
  if (!promptResult.ok) {
    io.err(`cockpit-tick: ${promptResult.error}\n`);
    return { branch: null, code: EXIT.usage, runId: null, sha: null };
  }
  const wt = await ensureForLaunch(context);
  if (!wt.ok) {
    io.err(`cockpit-tick: ${wt.message}\n`);
    return {
      branch: null,
      code: wt.code === "conflict" ? EXIT.conflict : EXIT.source,
      runId: null,
      sha: null,
    };
  }
  const reserved = reserveRun(database, {
    kind: command.kind,
    now: timestamp(io.now()),
    repo: target.repo,
    runId,
    sha: target.sha,
    title: target.title,
    workId: command.workId,
  });
  if (!reserved.ok) {
    io.err(`cockpit-tick: ${reserved.reason}\n`);
    return { branch: null, code: EXIT.conflict, runId: null, sha: null };
  }
  return spawnAndRecord(context, {
    entrySkill: promptResult.entrySkill,
    prompt: promptResult.prompt,
    runId,
    worktree: wt.path,
  });
}

function withLaunchLock<Result>(
  lockPath: string,
  critical: () => Promise<Result>,
): Promise<Result> {
  return withLock(lockPath, LOCK_TIMEOUT_SECONDS, critical);
}

export type { LaunchContext, LaunchOutcome, ReadyTarget };
export { executeLaunch, makeRunId, renderLaunchPrompt, withLaunchLock };

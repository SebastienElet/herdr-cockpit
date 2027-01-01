import { EXIT, timestamp } from "../contracts.ts";
import type { InspectedGithubIssue, TriageAction } from "../issues/triage.ts";
import type { Repo, WorkId } from "../contracts.ts";
import { inspectGithubIssue, mutateGithubTriage } from "../issues/triage.ts";
import type { Io } from "../tool.ts";
import { loadConfig } from "../config.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

interface TriageCommand {
  readonly action: TriageAction;
  readonly repo: Repo;
  readonly number: number;
  readonly workId: WorkId;
}

function conflictReason(
  workId: WorkId,
  issue: InspectedGithubIssue,
): string | null {
  if (!issue.isIssue) {
    return `${workId} is not a GitHub issue`;
  }
  if (issue.state !== "OPEN") {
    return `${workId} is already ${issue.state.toLowerCase()}`;
  }
  if (issue.assignees.length > 0) {
    return `${workId} is already assigned (${issue.assignees.join(", ")})`;
  }
  return null;
}

function validateRepoTarget(repo: Repo, io: Io): string | null {
  const loaded = loadConfig(resolvePaths(io.env).config);
  if (!loaded.ok) {
    return loaded.error;
  }
  const repoConfig = loaded.config.repos.get(repo);
  if (repoConfig === undefined) {
    return `${repo} is not configured`;
  }
  if (repoConfig.tracker !== "github") {
    return `${repo} does not use tracker = "github"`;
  }
  return null;
}

async function applyTriage(command: TriageCommand, io: Io): Promise<number> {
  const inspected = await inspectGithubIssue(command.repo, command.number, io);
  if (!inspected.ok) {
    io.err(`cockpit-tick triage: ${inspected.error.message}\n`);
    return EXIT.source;
  }
  const conflict = conflictReason(command.workId, inspected.issue);
  if (conflict !== null) {
    io.err(`cockpit-tick triage: ${conflict}\n`);
    return EXIT.conflict;
  }
  const mutated = await mutateGithubTriage(
    { action: command.action, number: command.number, repo: command.repo },
    io,
  );
  if (!mutated.ok) {
    io.err(`cockpit-tick triage: ${mutated.error.message}\n`);
    return mutated.uncertain ? EXIT.uncertain : EXIT.source;
  }
  const payload = {
    action: command.action,
    number: command.number,
    ...(command.action === "close" ? { reason: "not_planned" } : {}),
    recorded_at: timestamp(io.now()),
    repo: command.repo,
    state: command.action === "assign" ? "assigned" : "closed",
    v: 1,
    work_id: command.workId,
  };
  io.out(`${JSON.stringify(payload)}\n`);
  return EXIT.ok;
}

function runTriage(command: TriageCommand, io: Io): Promise<number> {
  const repoError = validateRepoTarget(command.repo, io);
  if (repoError !== null) {
    io.err(`cockpit-tick triage: ${repoError}\n`);
    return Promise.resolve(EXIT.usage);
  }
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () =>
    applyTriage(command, io),
  );
}

export type { TriageCommand };
export { runTriage };

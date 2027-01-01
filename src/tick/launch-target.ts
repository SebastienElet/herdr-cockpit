import type { EffectiveConfig, EffectiveRepo } from "../overrides/store.ts";
import type { Repo, Sha, WorkId } from "../contracts.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Sources } from "./types.ts";
import { slug } from "../wt/convention.ts";

interface LaunchCommand {
  readonly kind: "ticket" | "review" | "fix";
  readonly workId: WorkId;
  readonly template?: string | undefined;
  readonly ifUpdatedAt?: string | undefined;
  readonly ifSha?: Sha | undefined;
  readonly space?: string | undefined;
  readonly tab?: string | undefined;
  readonly branch?: string | undefined;
}

type ResolvedTarget =
  | {
      readonly ok: true;
      readonly repo: Repo;
      readonly repoConfig: EffectiveRepo;
      readonly sha: Sha | null;
      readonly prNumber?: number | undefined;
      readonly branch: string;
      readonly nameKey: string;
      readonly spaceLabel: string;
      readonly variables: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly code: number; readonly error: string };

function defaultTicketBranch(
  tracker: "github" | "linear",
  key: string,
): string {
  const keySlug = slug(key);
  return tracker === "github" ? `issue-${keySlug}` : keySlug;
}

const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

function failTarget(code: number, error: string): ResolvedTarget {
  return { code, error, ok: false };
}

function repoFromWorkId(
  workId: WorkId,
  repos: ReadonlyMap<Repo, EffectiveRepo>,
): Repo | null {
  for (const [repo] of repos) {
    if (
      workId.startsWith(`github:${repo}/`) ||
      workId.startsWith(`bitbucket:${repo}/`)
    ) {
      return repo;
    }
  }
  if (workId.startsWith("linear:")) {
    const [team] = workId.slice("linear:".length).split("-");
    for (const [repo, repoConfig] of repos) {
      if (repoConfig.linear?.team === team) {
        return repo;
      }
    }
  }
  return null;
}

interface TargetContext {
  readonly repo: Repo;
  readonly repoConfig: EffectiveRepo;
  readonly sources: Sources;
}

async function resolveTicket(
  command: LaunchCommand,
  context: TargetContext,
  io: Io,
): Promise<ResolvedTarget> {
  const { repo, repoConfig, sources } = context;
  const tickets = await sources.listTickets(repo, repoConfig, io);
  const item = tickets.items.find(
    (ticket) => ticket.work_id === command.workId,
  );
  if (item === undefined) {
    return failTarget(EXIT.conflict, `ticket ${command.workId} not found`);
  }
  if (item.blocked_by.length > 0 || item.state === "blocked") {
    const detail =
      item.blocked_by.length > 0 ? ` by ${item.blocked_by.join(", ")}` : "";
    return failTarget(
      EXIT.conflict,
      `ticket ${command.workId} is blocked${detail}`,
    );
  }
  if (
    command.ifUpdatedAt !== undefined &&
    item.updated_at !== command.ifUpdatedAt
  ) {
    return failTarget(
      EXIT.conflict,
      `ticket ${command.workId} updated_at mismatch`,
    );
  }
  const branch = command.branch ?? defaultTicketBranch(item.tracker, item.key);
  return {
    branch,
    nameKey: slug(item.key),
    ok: true,
    repo,
    repoConfig,
    sha: null,
    spaceLabel: item.key,
    variables: {
      branch,
      repo,
      "ticket.key": item.key,
      "ticket.title": item.title,
      "ticket.url": item.url,
    },
  };
}

async function resolvePullRequest(
  command: LaunchCommand,
  context: TargetContext,
  io: Io,
): Promise<ResolvedTarget> {
  const { repo, repoConfig, sources } = context;
  const prNumber = Number(
    PR_NUMBER_RE.exec(command.workId)?.groups?.num ?? "0",
  );
  if (!Number.isInteger(prNumber) || prNumber < 1) {
    return failTarget(EXIT.usage, `invalid PR work_id: ${command.workId}`);
  }
  const envelope = await sources.getPullRequest(
    { config: repoConfig, number: prNumber, repo },
    io,
  );
  const [item] = envelope.items;
  if (item === undefined) {
    return failTarget(
      EXIT.source,
      envelope.errors[0]?.message ?? `PR ${command.workId} unavailable`,
    );
  }
  if (command.ifSha !== undefined && item.head_sha !== command.ifSha) {
    return failTarget(EXIT.conflict, `PR ${command.workId} head_sha mismatch`);
  }
  const branch = command.branch ?? item.head_ref ?? `pr-${item.number}`;
  const variables = {
    branch,
    "ci.failing_checks": item.ci,
    "pr.head_sha": item.head_sha,
    "pr.number": String(item.number),
    "pr.title": item.title,
    "pr.url": item.url,
    repo,
  };
  return {
    branch,
    nameKey: `pr-${item.number}`,
    ok: true,
    prNumber: item.number,
    repo,
    repoConfig,
    sha: item.head_sha,
    spaceLabel: `PR #${item.number}`,
    variables,
  };
}

function resolveLaunchTarget(
  command: LaunchCommand,
  context: Readonly<{ effective: EffectiveConfig; sources: Sources }>,
  io: Io,
): Promise<ResolvedTarget> {
  const repo = repoFromWorkId(command.workId, context.effective.repos);
  const repoConfig =
    repo === null ? undefined : context.effective.repos.get(repo);
  if (repo === null || repoConfig === undefined) {
    return Promise.resolve(
      failTarget(
        EXIT.usage,
        `no configured repository matches ${command.workId}`,
      ),
    );
  }
  const targetContext = { repo, repoConfig, sources: context.sources };
  return command.kind === "ticket"
    ? resolveTicket(command, targetContext, io)
    : resolvePullRequest(command, targetContext, io);
}

function checkCapacity(
  effective: EffectiveConfig,
  repo: Repo,
  agents: Readonly<{ active: number; byRepo: ReadonlyMap<Repo, number> }>,
): string | null {
  if (agents.active >= effective.max_active) {
    return `global capacity reached (${agents.active}/${effective.max_active})`;
  }
  const repoCap = effective.repos.get(repo)?.max_active ?? 0;
  const repoActive = agents.byRepo.get(repo) ?? 0;
  if (repoActive >= repoCap) {
    return `repo capacity reached for ${repo} (${repoActive}/${repoCap})`;
  }
  return null;
}

export type { LaunchCommand, ResolvedTarget };
export { checkCapacity, resolveLaunchTarget };

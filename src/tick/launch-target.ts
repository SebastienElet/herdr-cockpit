import type { EffectiveConfig, EffectiveRepo } from "../overrides/store.ts";
import type {
  HistoryLookupContext,
  PreviousMergedPr,
} from "./ticket-history.ts";
import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  WorkId,
} from "../contracts.ts";
import { defaultTicketBranch, inspectTicketHistory } from "./ticket-history.ts";
import type { Database } from "bun:sqlite";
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
      readonly previousMergedPr?: PreviousMergedPr | null | undefined;
      readonly branch: string;
      readonly nameKey: string;
      readonly spaceLabel: string;
      readonly variables: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly code: number; readonly error: string };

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

function validateTicketItem(
  command: LaunchCommand,
  item: TicketItem | undefined,
): ResolvedTarget | null {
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
  return null;
}

async function resolveTicket(
  command: LaunchCommand,
  context: HistoryLookupContext,
  io: Io,
): Promise<ResolvedTarget> {
  const { repo, repoConfig, sources } = context;
  const tickets = await sources.listTickets(repo, repoConfig, io);
  const item = tickets.items.find(
    (ticket) => ticket.work_id === command.workId,
  );
  const invalid = validateTicketItem(command, item);
  if (invalid !== null || item === undefined) {
    return (
      invalid ?? failTarget(EXIT.conflict, `ticket ${command.workId} not found`)
    );
  }
  const history = await inspectTicketHistory(command.workId, context, io);
  if (!history.ok) {
    return failTarget(history.code, history.error);
  }
  const branch =
    command.branch ??
    defaultTicketBranch(
      item.tracker,
      item.key,
      history.useAttemptBranch ? history.nextAttempt : undefined,
    );
  const prev = history.previousMergedPr;
  return {
    branch,
    nameKey: slug(item.key),
    ok: true,
    previousMergedPr: prev,
    repo,
    repoConfig,
    sha: null,
    spaceLabel: item.key,
    variables: {
      branch,
      "previous_pr.number": prev === null ? "" : String(prev.number),
      "previous_pr.url": prev?.url ?? "",
      repo,
      "ticket.key": item.key,
      "ticket.title": item.title,
      "ticket.url": item.url,
    },
  };
}

function formatFixReasons(item: PullRequestItem): string {
  const reasons: string[] = [];
  if (item.mergeable === "conflicting") {
    reasons.push(
      item.base_ref === undefined
        ? "merge conflict"
        : `merge conflict with ${item.base_ref}`,
    );
  }
  if (item.codex_review === "findings") {
    const count = item.codex_unresolved_threads ?? 0;
    const prefix = count > 0 ? `${count} ` : "";
    reasons.push(
      `${prefix}unresolved Codex review finding${count === 1 ? "" : "s"}`,
    );
  }
  if (item.unresolved_threads > 0) {
    reasons.push(
      item.unresolved_threads === 1
        ? "1 unresolved review thread"
        : `${item.unresolved_threads} unresolved review threads`,
    );
  }
  if (item.ci === "fail") {
    reasons.push("CI failing");
  }
  if (item.review_decision === "changes-needed") {
    reasons.push("changes requested");
  }
  return reasons.length === 0 ? "none" : reasons.join(", ");
}

function pullRequestVariables(
  branch: string,
  item: PullRequestItem,
  repo: Repo,
): Readonly<Record<string, string>> {
  return {
    branch,
    "ci.failing_checks": item.ci,
    "fix.reasons": formatFixReasons(item),
    "pr.base_ref": item.base_ref ?? "unknown",
    "pr.ci": item.ci,
    "pr.head_sha": item.head_sha,
    "pr.mergeable": item.mergeable,
    "pr.number": String(item.number),
    "pr.review_decision": item.review_decision,
    "pr.title": item.title,
    "pr.unresolved_threads": String(item.unresolved_threads),
    "pr.url": item.url,
    repo,
  };
}

async function resolvePullRequest(
  command: LaunchCommand,
  context: HistoryLookupContext,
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
  if (command.kind === "fix" && item.state !== "open") {
    return failTarget(EXIT.conflict, `PR ${command.workId} is ${item.state}`);
  }
  if (command.ifSha !== undefined && item.head_sha !== command.ifSha) {
    return failTarget(EXIT.conflict, `PR ${command.workId} head_sha mismatch`);
  }
  const branch = command.branch ?? item.head_ref ?? `pr-${item.number}`;
  return {
    branch,
    nameKey: `pr-${item.number}`,
    ok: true,
    prNumber: item.number,
    repo,
    repoConfig,
    sha: item.head_sha,
    spaceLabel: `PR #${item.number}`,
    variables: pullRequestVariables(branch, item, repo),
  };
}

function resolveLaunchTarget(
  command: LaunchCommand,
  context: Readonly<{
    effective: EffectiveConfig;
    sources: Sources;
    database?: Database | undefined;
    stateDirectory?: string | undefined;
  }>,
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
  const targetContext: HistoryLookupContext = {
    database: context.database,
    repo,
    repoConfig,
    sources: context.sources,
    stateDirectory: context.stateDirectory,
  };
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
export type { PreviousMergedPr } from "./ticket-history.ts";
export { checkCapacity, resolveLaunchTarget };
export { defaultTicketBranch } from "./ticket-history.ts";

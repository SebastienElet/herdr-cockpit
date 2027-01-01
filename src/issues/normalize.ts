import type {
  Priority,
  Repo,
  TicketItem,
  TicketState,
  WorkId,
} from "../contracts.ts";
import { parseRepo, parseTimestamp, workId } from "../contracts.ts";
import { z } from "zod";

interface Normalized {
  readonly items: readonly TicketItem[];
  readonly rejected: number;
}

const MAX_TITLE = 300;
const MAX_BLOCKERS = 20;
const LINEAR_PRIORITIES: readonly Priority[] = [null, "P0", "P1", "P2", "P3"];
const GITHUB_PRIORITIES: Readonly<Record<string, Priority>> = {
  P0: "P0",
  P1: "P1",
  P2: "P2",
  P3: "P3",
};
const LINEAR_STATES: Readonly<Record<string, TicketState>> = {
  backlog: "ready",
  canceled: "closed",
  completed: "closed",
  started: "started",
  triage: "ready",
  unstarted: "ready",
};
const LINEAR_FINISHED = new Set(["completed", "canceled"]);
const GITHUB_STATES: Readonly<Record<string, TicketState>> = {
  CLOSED: "closed",
  OPEN: "ready",
};
const GITHUB_ISSUE_URL =
  /^https:\/\/github\.com\/(?<repo>[^/]+\/[^/]+)\/issues\/(?<number>[1-9][0-9]*)$/u;
const GITHUB_PRIORITY_LABEL = /^(?:priority[\s:/_-]*)?(?<level>P[0-3])$/iu;

const title = z
  .string()
  .min(1)
  .transform((value) => value.slice(0, MAX_TITLE));
const url = z.string().startsWith("https://");
const workflowState = z.object({ type: z.string() });

const linearIssue = z.object({
  identifier: z.string(),
  inverseRelations: z.array(
    z.object({
      issue: z.object({ identifier: z.string(), state: workflowState }),
      type: z.string(),
    }),
  ),
  priority: z
    .int()
    .min(0)
    .max(LINEAR_PRIORITIES.length - 1),
  state: workflowState,
  title,
  updatedAt: z.string(),
  url,
});

const githubRelation = z.object({ state: z.string(), url: z.string() });
const githubConnection = z.object({
  nodes: z.array(githubRelation.nullable()).nullable(),
});
const githubSubIssuesSummary = z.object({
  completed: z.int().min(0),
  total: z.int().min(0),
});

const githubIssue = z.object({
  blockedBy: githubConnection,
  labels: z.array(z.object({ name: z.string() })),
  number: z.int().min(1),
  state: z.string(),
  subIssues: githubConnection,
  subIssuesSummary: githubSubIssuesSummary,
  title,
  updatedAt: z.string(),
  url,
});

interface WorkflowState {
  readonly type: string;
}

interface LinearIssue {
  readonly identifier: string;
  readonly inverseRelations: readonly {
    readonly issue: {
      readonly identifier: string;
      readonly state: WorkflowState;
    };
    readonly type: string;
  }[];
  readonly priority: number;
  readonly state: WorkflowState;
  readonly title: string;
  readonly updatedAt: string;
  readonly url: string;
}

interface GithubRelation {
  readonly state: string;
  readonly url: string;
}

interface GithubConnection {
  readonly nodes: readonly (GithubRelation | null)[] | null;
}

interface GithubSubIssuesSummary {
  readonly completed: number;
  readonly total: number;
}

interface GithubIssue {
  readonly blockedBy: GithubConnection;
  readonly labels: readonly { readonly name: string }[];
  readonly number: number;
  readonly state: string;
  readonly subIssues: GithubConnection;
  readonly subIssuesSummary: GithubSubIssuesSummary;
  readonly title: string;
  readonly updatedAt: string;
  readonly url: string;
}

function withBlockers(state: TicketState, blocked: boolean): TicketState {
  if (state === "closed" || state === "unknown" || !blocked) {
    return state;
  }
  return "blocked";
}

function linearBlockers(issue: LinearIssue): readonly WorkId[] {
  return issue.inverseRelations
    .filter(
      (relation) =>
        relation.type === "blocks" &&
        !LINEAR_FINISHED.has(relation.issue.state.type),
    )
    .map((relation) => workId.linear(relation.issue.identifier))
    .filter((blocker) => blocker !== null)
    .slice(0, MAX_BLOCKERS);
}

function fromLinear(issue: LinearIssue, repo: Repo): TicketItem | null {
  const id = workId.linear(issue.identifier);
  const updated = parseTimestamp(issue.updatedAt);
  if (id === null || updated === null) {
    return null;
  }
  const blockers = linearBlockers(issue);
  return {
    blocked_by: blockers,
    key: issue.identifier,
    priority: LINEAR_PRIORITIES[issue.priority] ?? null,
    repo,
    state: withBlockers(
      LINEAR_STATES[issue.state.type] ?? "unknown",
      blockers.length > 0,
    ),
    title: issue.title,
    tracker: "linear",
    updated_at: updated,
    url: issue.url,
    work_id: id,
  };
}

function githubBlocker(href: string): WorkId | null {
  const groups = GITHUB_ISSUE_URL.exec(href)?.groups;
  const repo = parseRepo(groups?.repo ?? "");
  return repo === null
    ? null
    : workId.githubIssue(repo, Number(groups?.number));
}

function openGithubRelations(
  connection: GithubConnection,
): readonly GithubRelation[] {
  return (connection.nodes ?? []).filter(
    (node): node is GithubRelation => node !== null && node.state === "OPEN",
  );
}

function githubBlockers(
  openBlockedBy: readonly GithubRelation[],
  openSubIssues: readonly GithubRelation[],
): readonly WorkId[] {
  const unique = new Set<WorkId>();
  for (const relation of [...openBlockedBy, ...openSubIssues]) {
    const id = githubBlocker(relation.url);
    if (id !== null) {
      unique.add(id);
      if (unique.size >= MAX_BLOCKERS) {
        break;
      }
    }
  }
  return [...unique];
}

function githubPriority(issue: GithubIssue): Priority {
  for (const label of issue.labels) {
    const level = GITHUB_PRIORITY_LABEL.exec(label.name)?.groups?.level;
    if (level !== undefined) {
      return GITHUB_PRIORITIES[level.toUpperCase()] ?? null;
    }
  }
  return null;
}

function fromGithub(issue: GithubIssue, repo: Repo): TicketItem | null {
  const updated = parseTimestamp(issue.updatedAt);
  if (updated === null) {
    return null;
  }
  const openBlockedBy = openGithubRelations(issue.blockedBy);
  const openSubIssues = openGithubRelations(issue.subIssues);
  const blockers = githubBlockers(openBlockedBy, openSubIssues);
  const blocked =
    openBlockedBy.length > 0 ||
    openSubIssues.length > 0 ||
    issue.subIssuesSummary.completed < issue.subIssuesSummary.total;
  return {
    blocked_by: blockers,
    key: `#${String(issue.number)}`,
    priority: githubPriority(issue),
    repo,
    state: withBlockers(GITHUB_STATES[issue.state] ?? "unknown", blocked),
    title: issue.title,
    tracker: "github",
    updated_at: updated,
    url: issue.url,
    work_id: workId.githubIssue(repo, issue.number),
  };
}

function normalizeEach(
  raw: unknown,
  toItem: (entry: unknown) => TicketItem | null,
): Normalized | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const entries: readonly unknown[] = raw;
  const items = entries
    .map((entry) => toItem(entry))
    .filter((item) => item !== null);
  return { items, rejected: entries.length - items.length };
}

function normalizeLinear(raw: unknown, repo: Repo): Normalized | null {
  return normalizeEach(raw, (entry) => {
    const parsed = linearIssue.safeParse(entry);
    return parsed.success ? fromLinear(parsed.data, repo) : null;
  });
}

function normalizeGithub(raw: unknown, repo: Repo): Normalized | null {
  return normalizeEach(raw, (entry) => {
    const parsed = githubIssue.safeParse(entry);
    return parsed.success ? fromGithub(parsed.data, repo) : null;
  });
}

export type { Normalized };
export { normalizeGithub, normalizeLinear };

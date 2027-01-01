import type {
  Envelope,
  ErrorCode,
  Repo,
  SourceError,
  TicketItem,
  Timestamp,
} from "../contracts.ts";
import { normalizeGithub, normalizeLinear } from "./normalize.ts";
import type { Io } from "../tool.ts";
import type { Normalized } from "./normalize.ts";
import type { RepoConfig } from "../config.ts";
import type { ToolResult } from "../process.ts";
import { timestamp } from "../contracts.ts";

type Route =
  | { readonly tracker: "github"; readonly repo: Repo }
  | {
      readonly tracker: "linear";
      readonly repo: Repo;
      readonly workspace: string;
      readonly team: string;
    };

type Failure = Extract<ToolResult, { kind: "failed" }>;

const CALL_TIMEOUT_MS = 10_000;
const PAGE_CAP = 500;
const FETCH_LIMIT = String(PAGE_CAP + 1);
const MAX_MESSAGE = 500;
const GH_AUTH_EXIT = 4;
const LINEAR_USAGE_EXIT = 2;
const AUTH_HINT = /auth|log ?in|credential|unauthori[sz]ed|\b401\b|token/iu;
const GITHUB_FIELDS =
  "number,title,url,state,labels,blockedBy,subIssues,subIssuesSummary,updatedAt";
const LINEAR_OPEN_STATES = ["triage", "backlog", "unstarted", "started"];

function routeOf(repo: Repo, config: RepoConfig): Route | null {
  if (config.tracker === "github") {
    return { repo, tracker: "github" };
  }
  return config.linear === undefined
    ? null
    : { repo, tracker: "linear", ...config.linear };
}

function commandFor(route: Route): readonly string[] {
  if (route.tracker === "github") {
    return [
      "gh",
      "issue",
      "list",
      "-R",
      route.repo,
      "--assignee",
      "@me",
      "--state",
      "open",
      "--limit",
      FETCH_LIMIT,
      "--json",
      GITHUB_FIELDS,
    ];
  }
  const states = LINEAR_OPEN_STATES.flatMap((state) => ["--state", state]);
  return [
    "linear",
    "--workspace",
    route.workspace,
    "--no-input",
    "issue",
    "mine",
    "--team",
    route.team,
    "--json",
    "--no-pager",
    "--limit",
    FETCH_LIMIT,
    ...states,
  ];
}

const firstLine = (text: string, fallback: string): string =>
  (text.trim().split("\n")[0]?.trim() ?? "").slice(0, MAX_MESSAGE) || fallback;

function failureCode(
  tracker: Route["tracker"],
  result: Readonly<Failure>,
): ErrorCode {
  if (tracker === "github" && result.code === GH_AUTH_EXIT) {
    return "auth";
  }
  if (tracker === "linear" && result.code === LINEAR_USAGE_EXIT) {
    return "invalid_config";
  }
  return AUTH_HINT.test(result.stderr) ? "auth" : "source";
}

function sourceToolError(
  tracker: Route["tracker"],
  source: string,
  result: Exclude<ToolResult, { kind: "ok" }>,
): SourceError {
  if (result.kind === "timeout") {
    return { code: "timeout", message: "timed out", source };
  }
  if (result.kind === "missing") {
    const message = firstLine(result.message, "missing tool");
    return { code: "source", message, source };
  }
  const message = firstLine(result.stderr, `exit ${String(result.code)}`);
  return { code: failureCode(tracker, result), message, source };
}

function githubToolError(
  source: string,
  result: Exclude<ToolResult, { kind: "ok" }>,
): SourceError {
  return sourceToolError("github", source, result);
}

function toolError(
  route: Route,
  result: Exclude<ToolResult, { kind: "ok" }>,
): SourceError {
  return sourceToolError(route.tracker, `tracker:${route.repo}`, result);
}

function parse(route: Route, stdout: string): Normalized | null {
  let raw: unknown = null;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  return route.tracker === "github"
    ? normalizeGithub(raw, route.repo)
    : normalizeLinear(raw, route.repo);
}

function incompleteness(normalized: Normalized): string | null {
  if (normalized.items.length > PAGE_CAP) {
    return `more than ${String(PAGE_CAP)} issues; list truncated`;
  }
  return normalized.rejected > 0
    ? `${String(normalized.rejected)} malformed issues skipped`
    : null;
}

interface Outcome {
  readonly items: readonly TicketItem[];
  readonly error: SourceError | null;
}

function envelope(
  repo: Repo,
  observedAt: Timestamp,
  outcome: Outcome,
): Envelope<TicketItem> {
  return {
    complete: outcome.error === null,
    errors: outcome.error === null ? [] : [outcome.error],
    items: outcome.items,
    observed_at: observedAt,
    source: `tracker:${repo}`,
    v: 1,
  };
}

async function fetchTickets(
  route: Route | null,
  source: string,
  io: Io,
): Promise<Outcome> {
  if (route === null) {
    const message = "linear routing { workspace, team } is missing";
    return { error: { code: "invalid_config", message, source }, items: [] };
  }
  const result = await io.runTool(commandFor(route), {
    timeoutMs: CALL_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    return { error: toolError(route, result), items: [] };
  }
  const normalized = parse(route, result.stdout);
  if (normalized === null) {
    const message = "output is not a JSON list of issues";
    return { error: { code: "schema", message, source }, items: [] };
  }
  const partial = incompleteness(normalized);
  return {
    error:
      partial === null ? null : { code: "partial", message: partial, source },
    items: normalized.items.slice(0, PAGE_CAP),
  };
}

async function listTickets(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<TicketItem>> {
  const outcome = await fetchTickets(
    routeOf(repo, config),
    `tracker:${repo}`,
    io,
  );
  return envelope(repo, timestamp(io.now()), outcome);
}

export {
  CALL_TIMEOUT_MS,
  FETCH_LIMIT,
  PAGE_CAP,
  commandFor,
  githubToolError,
  listTickets,
};

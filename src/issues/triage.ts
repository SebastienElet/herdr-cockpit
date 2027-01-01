import {
  CALL_TIMEOUT_MS,
  FETCH_LIMIT,
  PAGE_CAP,
  githubToolError,
} from "./index.ts";
import type { Envelope, Repo, SourceError, TriageItem } from "../contracts.ts";
import { isGithubIssueUrl, normalizeGithubTriage } from "./triage-normalize.ts";
import type { Io } from "../tool.ts";
import type { NormalizedTriage } from "./triage-normalize.ts";
import type { RepoConfig } from "../config.ts";
import { timestamp } from "../contracts.ts";
import { z } from "zod";

type TriageAction = "assign" | "close";

interface InspectedGithubIssue {
  readonly number: number;
  readonly state: string;
  readonly assignees: readonly string[];
  readonly url: string;
  readonly isIssue: boolean;
}

type GithubIssueInspection =
  | { readonly ok: true; readonly issue: InspectedGithubIssue }
  | { readonly ok: false; readonly error: SourceError };

type GithubTriageMutation =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly uncertain: boolean;
      readonly error: SourceError;
    };

interface TriageOutcome {
  readonly items: readonly TriageItem[];
  readonly error: SourceError | null;
}

const GITHUB_TRIAGE_FIELDS =
  "number,title,url,state,assignees,author,createdAt,labels,body";
const GITHUB_VIEW_FIELDS = "number,state,assignees,url";

const actorSchema = z.looseObject({ login: z.string() }).readonly();
const githubInspectedIssueSchema = z.looseObject({
  assignees: z.array(actorSchema).readonly(),
  number: z.int().min(1),
  state: z.string(),
  url: z.string().startsWith("https://"),
});

function triageCommandFor(repo: Repo): readonly string[] {
  return [
    "gh",
    "issue",
    "list",
    "-R",
    repo,
    "--state",
    "open",
    "--search",
    "no:assignee",
    "--limit",
    FETCH_LIMIT,
    "--json",
    GITHUB_TRIAGE_FIELDS,
  ];
}

function parseJson(
  stdout: string,
): Readonly<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: JSON.parse(stdout) };
  } catch {
    return { ok: false };
  }
}

function incompleteness(normalized: NormalizedTriage): string | null {
  if (normalized.items.length > PAGE_CAP) {
    return `more than ${String(PAGE_CAP)} issues; list truncated`;
  }
  return normalized.rejected > 0
    ? `${String(normalized.rejected)} malformed issues skipped`
    : null;
}

function triageEnvelope(
  source: string,
  io: Io,
  outcome: TriageOutcome,
): Envelope<TriageItem> {
  return {
    complete: outcome.error === null,
    errors: outcome.error === null ? [] : [outcome.error],
    items: outcome.items,
    observed_at: timestamp(io.now()),
    source,
    v: 1,
  };
}

async function listTriage(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<TriageItem>> {
  const source = `triage:${repo}`;
  if (config.tracker !== "github") {
    return triageEnvelope(source, io, { error: null, items: [] });
  }
  const result = await io.runTool(triageCommandFor(repo), {
    timeoutMs: CALL_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    return triageEnvelope(source, io, {
      error: githubToolError(source, result),
      items: [],
    });
  }
  const json = parseJson(result.stdout);
  const normalized = json.ok ? normalizeGithubTriage(json.value, repo) : null;
  if (normalized === null) {
    return triageEnvelope(source, io, {
      error: {
        code: "schema",
        message: "output is not a JSON list of issues",
        source,
      },
      items: [],
    });
  }
  const partial = incompleteness(normalized);
  return triageEnvelope(source, io, {
    error:
      partial === null ? null : { code: "partial", message: partial, source },
    items: normalized.items.slice(0, PAGE_CAP),
  });
}

async function inspectGithubIssue(
  repo: Repo,
  number: number,
  io: Io,
): Promise<GithubIssueInspection> {
  const source = `triage:${repo}`;
  const argv = [
    "gh",
    "issue",
    "view",
    String(number),
    "-R",
    repo,
    "--json",
    GITHUB_VIEW_FIELDS,
  ];
  const result = await io.runTool(argv, { timeoutMs: CALL_TIMEOUT_MS });
  if (result.kind !== "ok") {
    return { error: githubToolError(source, result), ok: false };
  }
  const json = parseJson(result.stdout);
  const parsed = json.ok
    ? githubInspectedIssueSchema.safeParse(json.value)
    : null;
  if (parsed === null || !parsed.success) {
    return {
      error: {
        code: "schema",
        message: "gh issue view did not return a valid issue payload",
        source,
      },
      ok: false,
    };
  }
  const issue = parsed.data;
  return {
    issue: {
      assignees: issue.assignees.map(
        (assignee) => assignee.login.trim() || "unknown",
      ),
      isIssue:
        issue.number === number && isGithubIssueUrl(issue.url, repo, number),
      number: issue.number,
      state: issue.state,
      url: issue.url,
    },
    ok: true,
  };
}

function mutationCommandFor(
  repo: Repo,
  number: number,
  action: TriageAction,
): readonly string[] {
  if (action === "assign") {
    return [
      "gh",
      "issue",
      "edit",
      String(number),
      "-R",
      repo,
      "--add-assignee",
      "@me",
    ];
  }
  return [
    "gh",
    "issue",
    "close",
    String(number),
    "-R",
    repo,
    "--reason",
    "not planned",
  ];
}

async function mutateGithubTriage(
  input: Readonly<{ repo: Repo; number: number; action: TriageAction }>,
  io: Io,
): Promise<GithubTriageMutation> {
  const source = `triage:${input.repo}`;
  const argv = mutationCommandFor(input.repo, input.number, input.action);
  const result = await io.runTool(argv, { timeoutMs: CALL_TIMEOUT_MS });
  if (result.kind === "ok") {
    return { ok: true };
  }
  return {
    error: githubToolError(source, result),
    ok: false,
    uncertain: result.kind === "timeout",
  };
}

export type {
  GithubIssueInspection,
  GithubTriageMutation,
  InspectedGithubIssue,
  TriageAction,
};
export type { NormalizedTriage } from "./triage-normalize.ts";
export { inspectGithubIssue, listTriage, mutateGithubTriage, triageCommandFor };
export { normalizeGithubTriage } from "./triage-normalize.ts";

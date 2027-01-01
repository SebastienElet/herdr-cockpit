import type { Envelope, TicketItem } from "../../src/contracts.ts";
import {
  GITHUB_CONFIG,
  LINEAR_CONFIG,
  WEBAPP,
  failed,
  manyIssues,
  noTeam,
  ok,
  workIds,
} from "./support.ts";
import { commandFor, listTickets } from "../../src/issues/index.ts";
import { describe, expect, test } from "bun:test";
import type { RepoConfig } from "../../src/config.ts";
import type { ToolResult } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import githubIssues from "../../fixtures/gh/issue-list-assigned.json" with { type: "json" };
import linearIssues from "../../fixtures/linear/issue-mine.json" with { type: "json" };

const tickets = (
  config: RepoConfig,
  result: ToolResult,
): Promise<Envelope<TicketItem>> =>
  listTickets(
    WEBAPP,
    config,
    captureIo({ runTool: () => Promise.resolve(result) }),
  );

describe("commandFor", () => {
  test("asks gh for open assigned issues with blockers and sub-issues, one past the cap", () => {
    expect(commandFor({ repo: WEBAPP, tracker: "github" })).toEqual([
      "gh",
      "issue",
      "list",
      "-R",
      "acme/webapp",
      "--assignee",
      "@me",
      "--state",
      "open",
      "--limit",
      "501",
      "--json",
      "number,title,url,state,labels,blockedBy,subIssues,subIssuesSummary,updatedAt",
    ]);
  });

  test("asks linear for my open issues of the routed team without prompting", () => {
    const route = {
      repo: WEBAPP,
      team: "REP",
      tracker: "linear",
      workspace: "acme",
    } as const;
    expect(commandFor(route)).toEqual([
      "linear",
      "--workspace",
      "acme",
      "--no-input",
      "issue",
      "mine",
      "--team",
      "REP",
      "--json",
      "--no-pager",
      "--limit",
      "501",
      "--state",
      "triage",
      "--state",
      "backlog",
      "--state",
      "unstarted",
      "--state",
      "started",
    ]);
  });
});

describe("listTickets", () => {
  test("publishes Linear tickets routed to the repository", async () => {
    const timeouts: number[] = [];
    const io = captureIo({
      runTool: (_argv, options) => {
        timeouts.push(options.timeoutMs);
        return Promise.resolve(ok(linearIssues));
      },
    });
    const result = await listTickets(WEBAPP, LINEAR_CONFIG, io);
    expect(timeouts).toEqual([10_000]);
    expect(result).toMatchObject({
      complete: true,
      errors: [],
      observed_at: "2026-12-31T22:30:00.000Z",
      source: "tracker:acme/webapp",
      v: 1,
    });
    expect(workIds(result.items)).toEqual([
      "linear:REP-11",
      "linear:REP-10",
      "linear:REP-12",
      "linear:REP-13",
      "linear:REP-14",
    ]);
  });

  test("publishes GitHub tickets with normalized timestamps", async () => {
    const result = await tickets(GITHUB_CONFIG, ok(githubIssues));
    expect(result.complete).toBe(true);
    expect(result.items[0]).toMatchObject({
      repo: "acme/webapp",
      state: "blocked",
      updated_at: "2026-12-31T19:39:10.000Z",
      work_id: "github:acme/webapp/issues/42",
    });
  });

  test("maps the missing Linear team to a configuration error", async () => {
    const result = await tickets(LINEAR_CONFIG, failed(2, noTeam));
    expect(result).toMatchObject({ complete: false, items: [] });
    expect(result.errors).toEqual([
      {
        code: "invalid_config",
        message:
          "✗ Failed to list issues: No team given and no default team configured",
        source: "tracker:acme/webapp",
      },
    ]);
  });

  test("maps gh exit 4 and credential messages to auth errors", async () => {
    const gh = await tickets(
      GITHUB_CONFIG,
      failed(4, "To get started with GitHub CLI, please run:  gh auth login"),
    );
    const linear = await tickets(
      LINEAR_CONFIG,
      failed(1, "error: no credential stored for workspace acme"),
    );
    expect([gh.errors[0]?.code, linear.errors[0]?.code]).toEqual([
      "auth",
      "auth",
    ]);
  });

  test("reports timeouts, missing tools and other failures as errors", async () => {
    const results = await Promise.all([
      tickets(GITHUB_CONFIG, { kind: "timeout" }),
      tickets(GITHUB_CONFIG, { kind: "missing", message: "ENOENT: gh" }),
      tickets(GITHUB_CONFIG, failed(1, "")),
    ]);
    expect(results.map((result) => result.errors[0])).toEqual([
      { code: "timeout", message: "timed out", source: "tracker:acme/webapp" },
      { code: "source", message: "ENOENT: gh", source: "tracker:acme/webapp" },
      { code: "source", message: "exit 1", source: "tracker:acme/webapp" },
    ]);
  });

  test("reports unreadable output as a schema error, never as an empty list", async () => {
    const results = await Promise.all([
      tickets(GITHUB_CONFIG, { kind: "ok", stderr: "", stdout: "<html>" }),
      tickets(LINEAR_CONFIG, ok({ data: [] })),
    ]);
    for (const result of results) {
      expect(result).toMatchObject({ complete: false, items: [] });
      expect(result.errors[0]?.code).toBe("schema");
    }
  });

  test("keeps valid issues and flags skipped malformed ones as partial", async () => {
    const result = await tickets(
      GITHUB_CONFIG,
      ok([{ number: 0 }, ...githubIssues]),
    );
    expect(result.items).toHaveLength(3);
    expect(result.complete).toBe(false);
    expect(result.errors[0]).toMatchObject({
      code: "partial",
      message: "1 malformed issues skipped",
    });
  });

  test("truncates past 500 issues and marks the source incomplete", async () => {
    const result = await tickets(
      GITHUB_CONFIG,
      ok(manyIssues(githubIssues[1] ?? {}, 501)),
    );
    expect(result.items).toHaveLength(500);
    expect(result.complete).toBe(false);
    expect(result.errors[0]).toMatchObject({
      code: "partial",
      message: "more than 500 issues; list truncated",
    });
  });
});

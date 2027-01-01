import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import { collectAgents, parseTerminalGet } from "../../src/tick/hc.ts";
import { describe, expect, test } from "bun:test";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import {
  stateInterventionSchema,
  stateSchema,
} from "../../src/tick/schemas.ts";
import type { EffectiveConfig } from "../../src/overrides/store.ts";
import type { Io } from "../../src/tool.ts";
import type { LiveTerminal } from "../../src/tick/hc.ts";
import type { RunRow } from "../../src/tick/types.ts";
import type { Snapshot } from "../../src/tick/collect.ts";
import { buildInterventions } from "../../src/tick/interventions.ts";
import { project } from "../../src/tick/project.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const NOW: Timestamp =
  parseTimestamp("2026-12-31T22:30:00.000Z") ?? fail("now");
const NOW_DATE = new Date("2026-12-31T22:30:00.000Z");

function makeConfig(): EffectiveConfig {
  return {
    max_active: 3,
    paused: false,
    pinned_ids: [],
    repos: new Map([
      [
        REPO,
        {
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          checkout: "/tmp/webapp",
          forge: "github",
          max_active: 1,
          overridden: [],
          preserve_ignored: [],
          public: false,
          tracker: "github",
          trusted: true,
        },
      ],
    ]),
  };
}

function makeTicket(overrides: Partial<TicketItem> = {}): TicketItem {
  return {
    blocked_by: [],
    key: "PROJ-123",
    priority: "P1",
    repo: REPO,
    state: "started",
    title: "Fix notification retry backoff",
    tracker: "linear",
    updated_at: NOW,
    url: "https://linear.app/acme/issue/PROJ-123",
    work_id: workId.linear("PROJ-123") ?? fail("linear"),
    ...overrides,
  };
}

function makeReview(overrides: Partial<PullRequestItem> = {}): PullRequestItem {
  return {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_sha: SHA_A,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number: 42,
    repo: REPO,
    review_decision: "pending",
    state: "open",
    title: "Repair CI workflow",
    unresolved_threads: 0,
    updated_at: NOW,
    url: "https://github.com/acme/webapp/pull/42",
    work_id: workId.githubPullRequest(REPO, 42),
    ...overrides,
  };
}

function makeRun(overrides: Partial<RunRow> = {}): RunRow {
  return {
    attempt: 1,
    kind: "ticket",
    repo: REPO,
    run_id: "20270101T012041Z-11266e",
    sha: null,
    started_at: NOW,
    state: "active",
    terminal_id: "t42",
    updated_at: NOW,
    verdict: null,
    work_id: workId.linear("PROJ-123") ?? fail("linear"),
    ...overrides,
  };
}

function makeSnapshot(
  options: Readonly<{
    tickets?: readonly TicketItem[];
    reviews?: readonly PullRequestItem[];
    runs?: readonly RunRow[];
    terminals?: readonly LiveTerminal[];
  }> = {},
): Snapshot {
  const config = makeConfig();
  const repoConfig = config.repos.get(REPO) ?? fail("repoConfig");
  return {
    agents: {
      active: 1,
      byRepo: new Map([[REPO, 1]]),
      status: { complete: true, error: null, observed_at: NOW, ok: true },
      terminals: options.terminals ?? [],
    },
    config,
    errors: [],
    repos: [
      {
        config: repoConfig,
        repo: REPO,
        reviews: {
          complete: true,
          errors: [],
          items: options.reviews ?? [],
          observed_at: NOW,
          source: `forge:${REPO}`,
          v: 1,
        },
        tickets: {
          complete: true,
          errors: [],
          items: options.tickets ?? [],
          observed_at: NOW,
          source: `tracker:${REPO}`,
          v: 1,
        },
      },
    ],
    runs: options.runs ?? [],
    ticketPullRequests: new Map(),
    verdicts: new Map(),
  };
}

function makeIo(runTool: Io["runTool"]): Io {
  const sink: string[] = [];
  return {
    env: {},
    err: (chunk: string): void => {
      sink.push(chunk);
    },
    now: () => NOW_DATE,
    out: (chunk: string): void => {
      sink.push(chunk);
    },
    runTool,
  };
}

describe("agent questions, structured options, and key-first titles (#56)", () => {
  test("schema validates structured agent options and terminal_question reason code", () => {
    const valid = stateInterventionSchema.safeParse({
      body: "Which retry strategy should we use?\n1. Keep fixed 30 s delay\n2. Use exponential backoff capped at 5 min",
      category: "human_action",
      delivery: "none",
      fingerprint: "9f2c4e7a1b3d5f60",
      observed_at: NOW,
      options: [
        {
          key: "1",
          label: "Keep fixed 30 s delay",
          value: "1. Keep fixed 30 s delay",
        },
        {
          key: "2",
          label: "Use exponential backoff capped at 5 min",
          value: "2. Use exponential backoff capped at 5 min",
        },
      ],
      origin: "agent",
      reason: {
        code: "terminal_question",
        terminal_status: "blocked",
        work_key: "PROJ-123",
        work_title: "Fix notification retry backoff",
      },
      repo: REPO,
      terminal_id: "t42",
      title: "PROJ-123 · Agent question — Fix notification retry backoff",
    });
    expect(valid.success).toBe(true);

    const invalidEmptyLabel = stateInterventionSchema.safeParse({
      body: "Question",
      category: "human_action",
      delivery: "none",
      fingerprint: "9f2c4e7a1b3d5f60",
      observed_at: NOW,
      options: [{ label: "", value: "1" }],
      origin: "agent",
      repo: REPO,
      terminal_id: "t42",
      title: "PROJ-123 · Agent question",
    });
    expect(invalidEmptyLabel.success).toBe(false);
  });

  test("parseTerminalGet preserves status.kind, multi-line message, and structured options", () => {
    const parsed = parseTerminalGet({
      state: "live",
      status: {
        kind: "question",
        msg: "Line 1 of the question.\nLine 2 with details.\n1. First choice\n2. Second choice",
        options: [
          { key: "1", label: "First choice", value: "1" },
          { key: "2", label: "Second choice", value: "2" },
        ],
        state: "blocked",
        title: "Agent needs a choice",
      },
    });
    expect(parsed).toMatchObject({
      message:
        "Line 1 of the question.\nLine 2 with details.\n1. First choice\n2. Second choice",
      options: [
        { key: "1", label: "First choice", value: "1" },
        { key: "2", label: "Second choice", value: "2" },
      ],
      state: "live",
      status: "blocked",
      statusKind: "question",
      title: "Agent needs a choice",
    });
  });

  test("collectAgents enriches blocked terminals via hc get and degrades gracefully when hc get fails", async () => {
    const longQuestion = [
      "The specification leaves the webhook retry behavior open for transient 503 responses.",
      "Should we keep a fixed 30 s retry interval or switch to exponential backoff with jitter capped at 5 minutes?",
      "",
      "1. Keep fixed 30 s retry interval",
      "2. Exponential backoff with jitter capped at 5 min",
    ].join("\n");

    const agents = await collectAgents(
      [REPO],
      makeIo((argv) => {
        if (argv[1] === "ls") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({
              terminals: [
                { address: "t42", state: "live", status: "blocked" },
                { address: "t43", state: "live", status: "blocked" },
              ],
            }),
          });
        }
        if (argv[1] === "get" && argv[2] === "t42") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({
              state: "live",
              status: {
                kind: "question",
                msg: longQuestion,
                state: "blocked",
              },
            }),
          });
        }
        return Promise.resolve({
          code: 1,
          kind: "failed",
          stderr: "transient error",
          stdout: "",
        });
      }),
    );

    expect(agents.status.ok).toBe(true);
    const t42 = agents.terminals.find((term) => term.address === "t42");
    expect(t42?.statusKind).toBe("question");
    expect(t42?.message).toBe(longQuestion);
    const t43 = agents.terminals.find((term) => term.address === "t43");
    expect(t43?.status).toBe("blocked");
    expect(t43?.message).toBeUndefined();
  });

  test("projects full multi-line question, structured options, and key-first title without terminal ID", () => {
    const ticket = makeTicket();
    const longQuestion = [
      "The specification does not specify whether notification retries keep a fixed delay or back off exponentially under sustained downstream outages.",
      "Please choose which behavior to implement before I write the retry scheduler and migration tests:",
      "",
      "1. Keep fixed 30 s delay",
      "2. Use exponential backoff capped at 5 min",
      "3. Make the strategy configurable per workspace",
    ].join("\n");

    const state = project(
      makeSnapshot({
        runs: [makeRun({ terminal_id: "t42", work_id: ticket.work_id })],
        terminals: [
          {
            address: "t42",
            message: longQuestion,
            state: "live",
            status: "blocked",
            statusKind: "question",
          },
        ],
        tickets: [ticket],
      }),
      null,
      NOW_DATE,
    );

    expect(stateSchema.safeParse(state)).toMatchObject({ success: true });
    const [item] = state.interventions;
    expect(item?.title).toBe(
      "PROJ-123 · Agent question — Fix notification retry backoff",
    );
    expect(item?.title).not.toContain("t42");
    expect(item?.reason?.code).toBe("terminal_question");
    expect(item?.body).toBe(longQuestion);
    expect(item?.body.length).toBeGreaterThan(200);
    expect(item?.options).toEqual([
      {
        key: "1",
        label: "Keep fixed 30 s delay",
        value: "1. Keep fixed 30 s delay",
      },
      {
        key: "2",
        label: "Use exponential backoff capped at 5 min",
        value: "2. Use exponential backoff capped at 5 min",
      },
      {
        key: "3",
        label: "Make the strategy configurable per workspace",
        value: "3. Make the strategy configurable per workspace",
      },
    ]);
  });

  test("extracts lettered and inline options on run_blocked and never falls back to terminal ID in title", () => {
    const review = makeReview();
    const inlineQuestion =
      "The ticket does not say whether the retry delay stays fixed. Option A: keep 30 s; Option B: use exponential backoff capped at 5 min.";

    const { items } = buildInterventions({
      arbitrations: [
        {
          reason: "run_blocked",
          run: makeRun({
            kind: "fix",
            run_id: "20270101T012042Z-223344",
            sha: SHA_A,
            terminal_id: "t77",
            work_id: review.work_id,
          }),
          summary: inlineQuestion,
        },
      ],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        reviews: [review],
        terminals: [{ address: "t99", state: "live", status: "blocked" }],
      }),
      stateDirectory: "",
    });

    const runItem = items.find((item) => item.terminal_id === "t77");
    expect(runItem?.title).toBe(
      "PR #42 · Blocked (blocked) — Repair CI workflow",
    );
    expect(runItem?.title).not.toContain("t77");
    expect(runItem?.body).toBe(inlineQuestion);
    expect(runItem?.options).toEqual([
      {
        key: "A",
        label: "keep 30 s",
        value: "Option A: keep 30 s",
      },
      {
        key: "B",
        label: "use exponential backoff capped at 5 min",
        value: "Option B: use exponential backoff capped at 5 min",
      },
    ]);

    const unnamedBlocked = items.find((item) => item.terminal_id === "t99");
    expect(unnamedBlocked?.title).toBe("Blocked");
    expect(unnamedBlocked?.title).not.toContain("t99");
    expect(unnamedBlocked?.reason?.work_key).toBeUndefined();
  });

  test("does not false-positive on single numbered lines or non-consecutive log text", () => {
    const ticket = makeTicket();
    const logMessage =
      "Build failed at step 1.\n1. Single note without a second option\n12:34 error in worker";
    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [makeRun({ terminal_id: "t42", work_id: ticket.work_id })],
        terminals: [
          {
            address: "t42",
            message: logMessage,
            state: "live",
            status: "blocked",
          },
        ],
        tickets: [ticket],
      }),
      stateDirectory: "",
    });

    const [item] = items;
    expect(item?.options).toBeUndefined();
    expect(item?.reason?.code).toBe("terminal_blocked");
  });
});

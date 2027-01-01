import type {
  Envelope,
  PullRequestItem,
  Repo,
  TicketItem,
} from "../src/contracts.ts";
import type { RunTool, ToolResult } from "../src/process.ts";
import type { Sources, State } from "../src/tick/types.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../src/contracts.ts";
import { captureIo } from "./support.ts";
import githubIssues from "../fixtures/gh/issue-list-assigned.json" with { type: "json" };
import { join } from "node:path";
import { listTickets } from "../src/issues/index.ts";
import { openRegistry } from "../src/registry.ts";
import { run } from "../src/cli.ts";
import { tick } from "../src/tick/main.ts";
import { tmpdir } from "node:os";

const must = <Value>(value: Value | null): Value => {
  if (value === null) {
    throw new Error("invalid fixture value");
  }
  return value;
};

const WEBAPP = must(parseRepo("acme/webapp"));
const BILLING = must(parseRepo("acme/billing-api"));
const SITE = must(parseRepo("acme/site"));
const SHA = must(parseSha("66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3"));
const PR_SHA = must(parseSha("4a1dfd320b8994044baa09deea0b153f899ef142"));
const AT = must(parseTimestamp("2026-12-31T22:00:00Z"));
const RUN_ID = "20261231T220500Z-c3d4e5";

const CONFIG = `# kept verbatim
paused = false

[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2

[repos."acme/site"]
checkout = "~/Code/site"
forge = "github"
tracker = "github"
public = true
trusted = true
auto_review = true

[repos."acme/billing-api"]
checkout = "~/Code/billing-api"
forge = "bitbucket"
tracker = "linear"
public = false
trusted = true
linear = { workspace = "acme", team = "REP" }
`;

let home = "";

const env = (): Record<string, string> => ({
  XDG_CONFIG_HOME: join(home, "config"),
  XDG_STATE_HOME: join(home, "state"),
});
const stateDirectory = (): string => join(home, "state", "herdr-cockpit");
const configPath = (): string =>
  join(home, "config", "herdr-cockpit", "config.toml");

function envelope<Item>(
  source: string,
  items: readonly Item[],
): Envelope<Item> {
  return { complete: true, errors: [], items, observed_at: AT, source, v: 1 };
}

function pullRequest(repo: Repo, number: number, sha = SHA): PullRequestItem {
  return {
    author: "fixture-alice",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: `pr-${number}`,
    head_sha: sha,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number,
    repo,
    review_decision: "pending",
    state: "open",
    title: `PR ${number}`,
    unresolved_threads: 0,
    updated_at: AT,
    url: `https://github.com/${repo}/pull/${number}`,
    work_id: workId.githubPullRequest(repo, number),
  };
}

function ticket(
  repo: Repo,
  number: number,
  priority: TicketItem["priority"],
): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority,
    repo,
    state: "ready",
    title: `Ticket ${number}`,
    tracker: "github",
    updated_at: AT,
    url: `https://github.com/${repo}/issues/${number}`,
    work_id: workId.githubIssue(repo, number),
  };
}

const hcListing: RunTool = (argv): Promise<ToolResult> => {
  const filtered = argv.includes("--label");
  const terminals = filtered
    ? [{ address: "t1", state: "live", status: "working" }]
    : [
        { address: "t1", state: "live", status: "working" },
        { address: "t2", state: "live", status: "done" },
        { address: "t3", state: "live" },
        { address: "t4", state: "live", template: "codex" },
      ];
  return Promise.resolve({
    kind: "ok",
    stderr: "",
    stdout: JSON.stringify({ terminals }),
  });
};

function healthySources(overrides: Partial<Sources> = {}): Sources {
  return {
    getPullRequest: ({ repo, number }) =>
      Promise.resolve(
        envelope(`forge:${repo}`, [
          { ...pullRequest(repo, number, PR_SHA), ci: "fail" },
        ]),
      ),
    listReviews: (repo) =>
      Promise.resolve(envelope(`forge:${repo}`, [pullRequest(repo, 101)])),
    listTickets: (repo) =>
      Promise.resolve(
        envelope(`tracker:${repo}`, [
          ticket(repo, 17, "P1"),
          ticket(repo, 18, "P0"),
        ]),
      ),
    ...overrides,
  };
}

async function runTick(
  sources: Sources,
): Promise<{ code: number; state: State }> {
  const io = captureIo({ env: env(), runTool: hcListing });
  const code = await tick(sources)(["once", "--read-only", "--json"], io);
  const state = JSON.parse(
    readFileSync(join(stateDirectory(), "state.json"), "utf8"),
  ) as State;
  return { code, state };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "herdr-cockpit-tick-"));
  mkdirSync(join(home, "config", "herdr-cockpit"), { recursive: true });
  writeFileSync(configPath(), CONFIG);
});

afterEach(() => {
  rmSync(home, { force: true, recursive: true });
});

describe("cockpit-tick once --read-only", () => {
  test("publishes a complete state with plan order, capacity and tracked PRs", async () => {
    const database = openRegistry(join(stateDirectory(), "registry.sqlite"));
    database.run(
      "INSERT INTO runs (work_key, attempt, kind, repo, run_id, state, started_at, updated_at) VALUES (?, 1, 'ticket', ?, ?, 'finished', ?, ?)",
      [workId.githubIssue(WEBAPP, 17), WEBAPP, RUN_ID, AT, AT],
    );
    database.close();
    mkdirSync(join(stateDirectory(), "runs"));
    writeFileSync(
      join(stateDirectory(), "runs", `${RUN_ID}.json`),
      readFileSync(
        join(import.meta.dir, "..", "fixtures", "runs", `${RUN_ID}.json`),
      ),
    );
    const { code, state } = await runTick(healthySources());
    expect(code).toBe(0);
    expect(state.capacity.active).toBe(2);
    expect(state.capacity.repos[WEBAPP]?.active).toBe(1);
    const tracked = state.tickets.find(
      (item) => item.work_id === workId.githubIssue(WEBAPP, 17),
    );
    expect(tracked?.state).toBe("started");
    expect(tracked?.pr).toEqual({
      ci: "fail",
      head_sha: PR_SHA,
      mergeable: "mergeable",
      number: 102,
      review: "pending",
      state: "open",
      unresolved_threads: 0,
      url: `https://github.com/${WEBAPP}/pull/102`,
    });
    expect(tracked?.run_id).toBe(RUN_ID);
    expect(
      state.queue.map((entry) => [entry.work_id, entry.wait_reason]),
    ).toEqual([
      [workId.githubIssue(BILLING, 18), "Repo cap reached (1/1)"],
      [workId.githubIssue(SITE, 18), "Repo cap reached (1/1)"],
      [workId.githubIssue(WEBAPP, 18), null],
      [workId.githubPullRequest(BILLING, 101), "Machine cap reached (3/3)"],
      [workId.githubPullRequest(SITE, 101), "Machine cap reached (3/3)"],
      [workId.githubPullRequest(WEBAPP, 101), "Machine cap reached (3/3)"],
      [workId.githubIssue(BILLING, 17), "Machine cap reached (3/3)"],
      [workId.githubIssue(SITE, 17), "Machine cap reached (3/3)"],
    ]);
    expect(readFileSync(configPath(), "utf8")).toBe(CONFIG);
  });

  test("isolates a failing forge and keeps its previous items with their age", async () => {
    await runTick(healthySources());
    const failing = healthySources({
      listReviews: (repo) =>
        Promise.resolve(
          repo === BILLING
            ? {
                ...envelope<PullRequestItem>(`forge:${repo}`, []),
                complete: false,
                errors: [
                  {
                    code: "auth",
                    message: "bkt: no active context",
                    source: `forge:${repo}`,
                  },
                ],
              }
            : envelope(`forge:${repo}`, [pullRequest(repo, 101)]),
        ),
    });
    const io = captureIo({
      env: env(),
      now: () => new Date("2026-12-31T23:00:00Z"),
      runTool: hcListing,
    });
    expect(await tick(failing)(["once", "--read-only"], io)).toBe(4);
    const state = JSON.parse(
      readFileSync(join(stateDirectory(), "state.json"), "utf8"),
    ) as State;
    expect(state.sources.repos[BILLING]?.forge).toEqual({
      complete: false,
      error: "bkt: no active context",
      observed_at: AT,
      ok: false,
    });
    expect(state.sources.repos[WEBAPP]?.forge.ok).toBe(true);
    expect(
      state.reviews.filter((review) => review.repo === BILLING),
    ).toHaveLength(1);
    expect(
      state.queue.find(
        (entry) => entry.work_id === workId.githubPullRequest(BILLING, 101),
      )?.wait_reason,
    ).toBe("Source unavailable");
    expect(state.errors).toContainEqual({
      code: "auth",
      message: "bkt: no active context",
      source: `forge:${BILLING}`,
    });
  });

  test("projects author:@me PRs separately from reviews with mergeable and unresolved_threads and queues only conflicting PRs", async () => {
    const conflictingPr: PullRequestItem = {
      ...pullRequest(WEBAPP, 301, PR_SHA),
      author: "fixture-me",
      base_ref: "main",
      ci: "pass",
      head_ref: "feat/conflict",
      mergeable: "conflicting",
      review_decision: "none",
      unresolved_threads: 0,
    };
    const codexPr: PullRequestItem = {
      ...pullRequest(WEBAPP, 302, SHA),
      author: "fixture-me",
      base_ref: "main",
      ci: "pass",
      head_ref: "feat/codex-feedback",
      mergeable: "mergeable",
      review_decision: "none",
      unresolved_threads: 2,
    };
    const sources = healthySources({
      listMyPullRequests: (repo) =>
        Promise.resolve(
          envelope(
            `forge:${repo}`,
            repo === WEBAPP ? [conflictingPr, codexPr] : [],
          ),
        ),
      listReviews: (repo) =>
        Promise.resolve(
          envelope(
            `forge:${repo}`,
            repo === WEBAPP
              ? [
                  {
                    ...pullRequest(repo, 101, SHA),
                    mergeable: "mergeable",
                    unresolved_threads: 1,
                  },
                ]
              : [],
          ),
        ),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
    });

    const { code, state } = await runTick(sources);
    expect(code).toBe(0);
    expect(state.reviews).toMatchObject([
      { mergeable: "mergeable", number: 101, unresolved_threads: 1 },
    ]);
    expect(state.my_pull_requests).toEqual([
      {
        base_ref: "main",
        ci: "pass",
        forge: "github",
        head_ref: "feat/conflict",
        head_sha: PR_SHA,
        is_draft: false,
        mergeable: "conflicting",
        number: 301,
        repo: WEBAPP,
        review: "none",
        run_id: null,
        title: "PR 301",
        unresolved_threads: 0,
        updated_at: AT,
        url: `https://github.com/${WEBAPP}/pull/301`,
        work_id: workId.githubPullRequest(WEBAPP, 301),
      },
      {
        base_ref: "main",
        ci: "pass",
        forge: "github",
        head_ref: "feat/codex-feedback",
        head_sha: SHA,
        is_draft: false,
        mergeable: "mergeable",
        number: 302,
        repo: WEBAPP,
        review: "none",
        run_id: null,
        title: "PR 302",
        unresolved_threads: 2,
        updated_at: AT,
        url: `https://github.com/${WEBAPP}/pull/302`,
        work_id: workId.githubPullRequest(WEBAPP, 302),
      },
    ]);
    expect(state.queue.map((entry) => [entry.work_id, entry.kind])).toEqual([
      [workId.githubPullRequest(WEBAPP, 101), "review"],
      [workId.githubPullRequest(WEBAPP, 301), "fix"],
    ]);

    const mineFailing = healthySources({
      listMyPullRequests: (repo) =>
        Promise.resolve(
          repo === WEBAPP
            ? {
                ...envelope<PullRequestItem>(`forge:${repo}`, []),
                complete: false,
                errors: [
                  {
                    code: "timeout",
                    message: "gh pr: timed out",
                    source: `forge:${repo}`,
                  },
                ],
              }
            : envelope(`forge:${repo}`, []),
        ),
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
    });
    const retryIo = captureIo({
      env: env(),
      now: () => new Date("2026-12-31T23:00:00Z"),
      runTool: hcListing,
    });
    expect(await tick(mineFailing)(["once", "--read-only"], retryIo)).toBe(4);
    const afterFailure = JSON.parse(
      readFileSync(join(stateDirectory(), "state.json"), "utf8"),
    ) as State;
    expect(afterFailure.my_pull_requests).toHaveLength(2);
    expect(afterFailure.sources.repos[WEBAPP]?.forge).toEqual({
      complete: false,
      error: "gh pr: timed out",
      observed_at: AT,
      ok: false,
    });
  });

  test("refuses an invalid config.toml without publishing", async () => {
    writeFileSync(configPath(), "paused = ");
    const io = captureIo({ env: env(), runTool: hcListing });
    expect(await tick(healthySources())(["once", "--read-only"], io)).toBe(2);
    expect(() => readFileSync(join(stateDirectory(), "state.json"))).toThrow();
  });

  test("excludes GitHub parent issues with open sub-issues from queue and launch until all sub-issues are closed", async () => {
    const parentOpen = {
      ...githubIssues[1],
      number: 1038,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1039",
          },
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1044" },
        ],
        totalCount: 2,
      },
      subIssuesSummary: { completed: 1, percentCompleted: 50, total: 2 },
      title: "Parent with open sub-issues",
      url: "https://github.com/acme/webapp/issues/1038",
    };
    const parentTruncated = {
      ...githubIssues[1],
      number: 1039,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1040",
          },
        ],
        totalCount: 4,
      },
      subIssuesSummary: { completed: 2, percentCompleted: 50, total: 4 },
      title: "Parent with truncated sub-issues",
      url: "https://github.com/acme/webapp/issues/1039",
    };
    const parentClosed = {
      ...githubIssues[1],
      number: 1040,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1041",
          },
        ],
        totalCount: 1,
      },
      subIssuesSummary: { completed: 1, percentCompleted: 100, total: 1 },
      title: "Parent with all sub-issues closed",
      url: "https://github.com/acme/webapp/issues/1040",
    };
    const payload = JSON.stringify([parentOpen, parentTruncated, parentClosed]);
    const sources = healthySources({
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo, repoConfig) =>
        repo === WEBAPP
          ? listTickets(
              repo,
              repoConfig,
              captureIo({
                runTool: () =>
                  Promise.resolve({ kind: "ok", stderr: "", stdout: payload }),
              }),
            )
          : Promise.resolve(envelope(`tracker:${repo}`, [])),
    });

    const { code, state } = await runTick(sources);
    expect(code).toBe(0);
    expect(
      state.tickets.map((item) => ({
        blocked_by: item.blocked_by.map(String),
        state: item.state,
        work_id: String(item.work_id),
      })),
    ).toEqual([
      {
        blocked_by: ["github:acme/webapp/issues/1044"],
        state: "blocked",
        work_id: "github:acme/webapp/issues/1038",
      },
      {
        blocked_by: [],
        state: "blocked",
        work_id: "github:acme/webapp/issues/1039",
      },
      {
        blocked_by: [],
        state: "ready",
        work_id: "github:acme/webapp/issues/1040",
      },
    ]);
    expect(
      state.queue.map((entry) => ({
        launchable: entry.launchable,
        work_id: String(entry.work_id),
      })),
    ).toEqual([
      { launchable: true, work_id: "github:acme/webapp/issues/1040" },
    ]);

    const launchOpenIo = captureIo({ env: env(), runTool: hcListing });
    expect(
      await tick(sources)(
        [
          "launch",
          "--kind",
          "ticket",
          "--id",
          "github:acme/webapp/issues/1038",
        ],
        launchOpenIo,
      ),
    ).toBe(5);
    expect(launchOpenIo.stderr()).toContain(
      "is blocked by github:acme/webapp/issues/1044",
    );

    const launchTruncatedIo = captureIo({ env: env(), runTool: hcListing });
    expect(
      await tick(sources)(
        [
          "launch",
          "--kind",
          "ticket",
          "--id",
          "github:acme/webapp/issues/1039",
        ],
        launchTruncatedIo,
      ),
    ).toBe(5);
    expect(launchTruncatedIo.stderr().trim()).toBe(
      "cockpit-tick: ticket github:acme/webapp/issues/1039 is blocked",
    );
  });
});

describe("cockpit-config", () => {
  const config = (...args: readonly string[]): Promise<number> =>
    run("cockpit-config", args, captureIo({ env: env() }));

  test("refuses public and trusted overrides and never rewrites config.toml", async () => {
    expect(await config("set", "repo.acme/webapp.public", "true")).toBe(2);
    expect(await config("set", "trusted", "false")).toBe(2);
    expect(await config("unset", "repo.acme/webapp.trusted")).toBe(2);
    expect(await config("set", "repo.acme/unknown.max_active", "1")).toBe(2);
    expect(await config("set", "max_active", '"three"')).toBe(2);
    expect(await config("set", "repo.acme/webapp.auto_review", "true")).toBe(0);
    expect(await config("unset", "repo.acme/webapp.auto_review")).toBe(0);
    expect(readFileSync(configPath(), "utf8")).toBe(CONFIG);
  });

  test("keeps auto_review off on public or untrusted repos", async () => {
    expect(await config("set", "repo.acme/site.auto_review", "true")).toBe(2);
    expect(await config("set", "repo.acme/site.auto_review", "false")).toBe(0);
    expect(await config("set", "repo.acme/webapp.auto_review", "true")).toBe(0);
    const { state } = await runTick(healthySources());
    expect(state.capacity.repos[SITE]?.auto_review).toBe(false);
    expect(state.capacity.repos[WEBAPP]?.auto_review).toBe(true);
  });

  test("overrides win over config.toml and pins lead the queue", async () => {
    expect(await config("set", "repo.acme/webapp.max_active", "0")).toBe(0);
    expect(await config("pin", workId.githubIssue(WEBAPP, 17))).toBe(0);
    const { state } = await runTick(healthySources());
    expect(state.capacity.repos[WEBAPP]?.max_active).toBe(0);
    expect(state.queue[0]).toMatchObject({
      pinned: true,
      wait: { active: 1, code: "repo_cap_reached", max_active: 0 },
      wait_reason: "Repo cap reached (1/0)",
      work_id: workId.githubIssue(WEBAPP, 17),
    });
  });
});

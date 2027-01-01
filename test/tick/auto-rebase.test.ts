import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunState, Sources, State } from "../../src/tick/types.ts";
import { autoDispatch, runWatch } from "../../src/tick/watch.ts";
import { captureIo, unexpectedTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import type { RunTool } from "../../src/process.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { plan } from "../../src/tick/plan.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { run } from "../../src/cli.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const PRIVATE_TRUSTED: Repo = parseRepo("acme/webapp") ?? fail("repo");
const PUBLIC_TRUSTED: Repo = parseRepo("acme/oss-lib") ?? fail("repo");
const UNTRUSTED: Repo = parseRepo("acme/external") ?? fail("repo");

const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:10:00.000Z") ?? fail("ts3");
const SHA_1: Sha = parseSha("1".repeat(40)) ?? fail("sha1");
const SHA_2: Sha = parseSha("2".repeat(40)) ?? fail("sha2");

interface Fixture {
  readonly base: string;
  readonly repoDir: string;
  readonly sha: Sha;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
  readonly configPath: string;
}

async function initGitRepo(
  base: string,
  name: string,
): Promise<{
  readonly path: string;
  readonly sha: Sha;
}> {
  const repoDir = join(base, name);
  mkdirSync(repoDir, { recursive: true });
  const runGit = async (args: readonly string[]): Promise<string> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
    return res.stdout.trim();
  };
  await runGit(["init", "-b", "main"]);
  await runGit(["config", "user.email", "probe@example.test"]);
  await runGit(["config", "user.name", "Probe"]);
  writeFileSync(join(repoDir, "README.md"), `${name}\n`);
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);
  const head = await runGit(["rev-parse", "HEAD"]);
  return { path: realpathSync(repoDir), sha: parseSha(head) ?? fail("sha") };
}

async function setupFixture(
  options: Readonly<{
    paused?: boolean;
    maxActive?: number;
    maxLaunchesPerTick?: number;
    privateAutoRebase?: boolean;
    publicAutoRebase?: boolean;
    untrustedAutoRebase?: boolean;
    repoMaxActive?: number;
  }> = {},
): Promise<Fixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "auto-rebase-")));
  const repo = await initGitRepo(base, "webapp");
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  const configPath = join(cfgDir, "config.toml");
  writeFileSync(
    configPath,
    `paused = ${options.paused ?? false}
max_active = ${options.maxActive ?? 4}
max_launches_per_tick = ${options.maxLaunchesPerTick ?? 2}

[repos."acme/webapp"]
checkout = "${repo.path}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = ${options.repoMaxActive ?? 2}
auto_tickets = false
auto_review = false
auto_rebase = ${options.privateAutoRebase ?? false}

[repos."acme/oss-lib"]
checkout = "${repo.path}"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = ${options.repoMaxActive ?? 2}
auto_tickets = false
auto_review = false
auto_rebase = ${options.publicAutoRebase ?? false}

[repos."acme/external"]
checkout = "${repo.path}"
forge = "github"
tracker = "github"
public = false
trusted = false
max_active = ${options.repoMaxActive ?? 2}
auto_tickets = false
auto_review = false
auto_rebase = ${options.untrustedAutoRebase ?? true}
`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    base,
    configPath,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    repoDir: repo.path,
    sha: repo.sha,
    stateDir,
    statePath: join(stateDir, "state.json"),
  };
}

function makePr(
  repo: Repo,
  number: number,
  overrides: Partial<PullRequestItem> = {},
): PullRequestItem {
  return {
    author: "fixture-me",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: `feat/pr-${number}`,
    head_sha: SHA_1,
    is_draft: false,
    mergeable: "conflicting",
    my_review: null,
    number,
    repo,
    review_decision: "none",
    state: "open",
    title: `PR #${number}`,
    unresolved_threads: 0,
    updated_at: TS_1,
    url: `https://github.com/${repo}/pull/${number}`,
    work_id: workId.githubPullRequest(repo, number),
    ...overrides,
  };
}

function makeTicket(
  repo: Repo,
  number: number,
  overrides: Partial<TicketItem> = {},
): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority: "P1",
    repo,
    state: "ready",
    title: `Ticket #${number}`,
    tracker: "github",
    updated_at: TS_1,
    url: `https://github.com/${repo}/issues/${number}`,
    work_id: workId.githubIssue(repo, number),
    ...overrides,
  };
}

function envelope<Item>(
  source: string,
  items: readonly Item[],
): Envelope<Item> {
  return {
    complete: true,
    errors: [],
    items,
    observed_at: TS_1,
    source,
    v: 1,
  };
}

function makeSources(
  input: Readonly<{
    mine?: readonly PullRequestItem[];
    reviews?: readonly PullRequestItem[];
    tickets?: readonly TicketItem[];
    prsByNumber?: ReadonlyMap<string, PullRequestItem>;
    failForgeRepos?: ReadonlySet<Repo>;
  }>,
): Sources {
  return {
    getPullRequest: ({ number, repo }): Promise<Envelope<PullRequestItem>> => {
      const item =
        input.prsByNumber?.get(`${repo}#${number}`) ??
        input.mine?.find((pr) => pr.repo === repo && pr.number === number) ??
        input.reviews?.find((pr) => pr.repo === repo && pr.number === number);
      return Promise.resolve(
        envelope(`forge:${repo}`, item === undefined ? [] : [item]),
      );
    },
    listMyPullRequests: (repo): Promise<Envelope<PullRequestItem>> => {
      if (input.failForgeRepos?.has(repo) === true) {
        return Promise.resolve({
          complete: false,
          errors: [
            {
              code: "timeout",
              message: "gh pr list timed out",
              source: `forge:${repo}`,
            },
          ],
          items: [],
          observed_at: TS_2,
          source: `forge:${repo}`,
          v: 1,
        });
      }
      return Promise.resolve(
        envelope(
          `forge:${repo}`,
          (input.mine ?? []).filter((item) => item.repo === repo),
        ),
      );
    },
    listReviews: (repo) =>
      Promise.resolve(
        envelope(
          `forge:${repo}`,
          (input.reviews ?? []).filter((item) => item.repo === repo),
        ),
      ),
    listTickets: (repo) =>
      Promise.resolve(
        envelope(
          `tracker:${repo}`,
          (input.tickets ?? []).filter((item) => item.repo === repo),
        ),
      ),
  };
}

const hcIdle: RunTool = (argv) => {
  if (argv[0] === "hc" && argv[1] === "ls") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ terminals: [] }),
    });
  }
  return Promise.resolve({ kind: "ok", stderr: "", stdout: "{}" });
};

function readState(path: string): State {
  return JSON.parse(readFileSync(path, "utf8")) as State;
}

function writeRunResult(
  stateDir: string,
  runId: string,
  payload: Readonly<{
    kind: "ticket" | "fix";
    work_id: string;
    repo: string;
    outcome: "pr_opened" | "pushed" | "no_change" | "blocked";
    branch: string;
    head_sha: string | null;
    pr: Readonly<{ number: number; url: string }> | null;
  }>,
): void {
  const runsDir = join(stateDir, "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${runId}.json`),
    JSON.stringify({
      ...payload,
      finished_at: TS_1,
      run_id: runId,
      summary: "fixture run",
      v: 1,
    }),
  );
}

function seedTicketPrRuns(
  fixture: Fixture,
  entries: readonly (readonly [
    string,
    TicketItem,
    PullRequestItem,
    RunState,
  ])[],
  extraRun?: Readonly<{
    runId: string;
    pr: PullRequestItem;
    state: RunState;
  }>,
): void {
  const db = openRegistry(fixture.dbPath);
  try {
    for (const [runId, ticket, pr, state] of entries) {
      reserveRun(db, {
        kind: "ticket",
        now: TS_1,
        repo: ticket.repo,
        runId,
        sha: null,
        workId: ticket.work_id,
      });
      updateRun(db, { now: TS_1, runId, state });
      writeRunResult(fixture.stateDir, runId, {
        branch: `issue-${ticket.key.slice(1)}`,
        head_sha: pr.head_sha,
        kind: "ticket",
        outcome: "pr_opened",
        pr: { number: pr.number, url: pr.url },
        repo: ticket.repo,
        work_id: ticket.work_id,
      });
    }
    if (extraRun !== undefined) {
      reserveRun(db, {
        kind: "fix",
        now: TS_1,
        repo: extraRun.pr.repo,
        runId: extraRun.runId,
        sha: extraRun.pr.head_sha,
        workId: extraRun.pr.work_id,
      });
      updateRun(db, {
        now: TS_1,
        runId: extraRun.runId,
        state: extraRun.state,
      });
    }
  } finally {
    db.close();
  }
}

async function createGitBranches(
  repoDir: string,
  branches: readonly string[],
): Promise<void> {
  for (const branch of branches) {
    const res = await realRunTool(["git", "branch", branch], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
  }
}

function createMockLaunchTool(repoDir: string): {
  readonly launched: readonly (readonly string[])[];
  readonly runTool: RunTool;
} {
  const launched: (readonly string[])[] = [];
  const runTool: RunTool = (argv, options) => {
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      launched.push(argv);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: `t${launched.length}` }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "send") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ ok: true }),
      });
    }
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    if (argv[0] === "git") {
      return realRunTool(argv, { cwd: repoDir, timeoutMs: 10_000 });
    }
    return unexpectedTool(argv, options);
  };
  return { launched, runTool };
}

function readAllRuns(dbPath: string): readonly {
  readonly kind: string;
  readonly work_key: string;
  readonly sha: string | null;
  readonly state: string;
}[] {
  const db = openRegistry(dbPath);
  try {
    return db
      .query<
        { kind: string; work_key: string; sha: string | null; state: string },
        []
      >(
        "SELECT kind, work_key, sha, state FROM runs ORDER BY started_at ASC, rowid ASC",
      )
      .all();
  } finally {
    db.close();
  }
}

function abandonFirstRun(dbPath: string): void {
  const db = openRegistry(dbPath);
  try {
    const runId = db
      .query<{ run_id: string }, []>("SELECT run_id FROM runs LIMIT 1")
      .get()?.run_id;
    if (runId !== undefined) {
      updateRun(db, { now: TS_2, runId, state: "abandoned" });
    }
  } finally {
    db.close();
  }
}

describe("plan priority for kind=fix", () => {
  test("ranks fix alongside review between P0 and P1, superseded by pinned_ids", () => {
    const p0Id = workId.githubIssue(PRIVATE_TRUSTED, 1);
    const p1Id = workId.githubIssue(PRIVATE_TRUSTED, 2);
    const reviewId = workId.githubPullRequest(PRIVATE_TRUSTED, 10);
    const fixId = workId.githubPullRequest(PRIVATE_TRUSTED, 11);

    const ordered = plan(
      [
        {
          kind: "ticket",
          priority: "P1",
          repo: PRIVATE_TRUSTED,
          since: TS_1,
          source_ok: true,
          title: "P1 ticket",
          work_id: p1Id,
        },
        {
          kind: "fix",
          priority: null,
          repo: PRIVATE_TRUSTED,
          since: TS_2,
          source_ok: true,
          title: "Conflicting PR",
          work_id: fixId,
        },
        {
          kind: "review",
          priority: null,
          repo: PRIVATE_TRUSTED,
          since: TS_1,
          source_ok: true,
          title: "Review PR",
          work_id: reviewId,
        },
        {
          kind: "ticket",
          priority: "P0",
          repo: PRIVATE_TRUSTED,
          since: TS_3,
          source_ok: true,
          title: "P0 ticket",
          work_id: p0Id,
        },
      ],
      {
        active: 0,
        max_active: 10,
        paused: false,
        pinned_ids: [],
        repos: new Map([[PRIVATE_TRUSTED, { active: 0, max_active: 10 }]]),
      },
    );

    expect(ordered.map((entry) => [entry.work_id, entry.kind])).toEqual([
      [p0Id, "ticket"],
      [reviewId, "review"],
      [fixId, "fix"],
      [p1Id, "ticket"],
    ]);

    const withPin = plan(
      [
        {
          kind: "ticket",
          priority: "P0",
          repo: PRIVATE_TRUSTED,
          since: TS_1,
          source_ok: true,
          title: "P0 ticket",
          work_id: p0Id,
        },
        {
          kind: "fix",
          priority: null,
          repo: PRIVATE_TRUSTED,
          since: TS_2,
          source_ok: true,
          title: "Conflicting PR",
          work_id: fixId,
        },
      ],
      {
        active: 0,
        max_active: 10,
        paused: false,
        pinned_ids: [fixId],
        repos: new Map([[PRIVATE_TRUSTED, { active: 0, max_active: 10 }]]),
      },
    );
    expect(withPin[0]).toMatchObject({
      kind: "fix",
      pinned: true,
      rank: 1,
      work_id: fixId,
    });
  });
});

describe("automatic queueing of conflicting PRs", () => {
  test("enqueues conflicting open non-draft PRs, deduplicates my_pull_requests + ticket.pr, and excludes unknown/mergeable/draft/closed/merged/active runs", async () => {
    const fixture = await setupFixture({ paused: false });
    const dupPr = makePr(PRIVATE_TRUSTED, 101, { head_sha: SHA_1 });
    const ticketOnlyPr = makePr(PRIVATE_TRUSTED, 102, { author: "bot-author" });
    const closedPr = makePr(PRIVATE_TRUSTED, 106, { state: "closed" });
    const mergedPr = makePr(PRIVATE_TRUSTED, 107, { state: "merged" });
    const activeFixPr = makePr(PRIVATE_TRUSTED, 108);
    const activeTicketPr = makePr(PRIVATE_TRUSTED, 109);
    const [t1, t2, t3, t4, t5] = [
      makeTicket(PRIVATE_TRUSTED, 1),
      makeTicket(PRIVATE_TRUSTED, 2),
      makeTicket(PRIVATE_TRUSTED, 3),
      makeTicket(PRIVATE_TRUSTED, 4),
      makeTicket(PRIVATE_TRUSTED, 5),
    ] as const;
    seedTicketPrRuns(
      fixture,
      [
        ["20261231T210000Z-aa0001", t1, dupPr, "closed"],
        ["20261231T210000Z-aa0002", t2, ticketOnlyPr, "closed"],
        ["20261231T210000Z-aa0003", t3, activeTicketPr, "active"],
        ["20261231T210000Z-aa0004", t4, closedPr, "closed"],
        ["20261231T210000Z-aa0005", t5, mergedPr, "closed"],
      ],
      { pr: activeFixPr, runId: "20261231T210000Z-bb0001", state: "uncertain" },
    );

    const sources = makeSources({
      mine: [
        dupPr,
        makePr(PRIVATE_TRUSTED, 103, { is_draft: true }),
        makePr(PRIVATE_TRUSTED, 104, { mergeable: "unknown" }),
        makePr(PRIVATE_TRUSTED, 105, { mergeable: "mergeable" }),
        activeFixPr,
        activeTicketPr,
      ],
      prsByNumber: new Map([
        [`${PRIVATE_TRUSTED}#101`, dupPr],
        [`${PRIVATE_TRUSTED}#102`, ticketOnlyPr],
        [`${PRIVATE_TRUSTED}#106`, closedPr],
        [`${PRIVATE_TRUSTED}#107`, mergedPr],
        [`${PRIVATE_TRUSTED}#109`, activeTicketPr],
      ]),
      tickets: [t1, t2, t3, t4, t5],
    });

    const io = captureIo({ env: fixture.env, runTool: hcIdle });
    expect(await tick(sources)(["once", "--read-only"], io)).toBe(0);
    const state = readState(fixture.statePath);
    expect(stateSchema.safeParse(state)).toMatchObject({ success: true });
    const fixEntries = state.queue.filter((entry) => entry.kind === "fix");
    expect(fixEntries.map((entry) => entry.work_id)).toEqual([
      dupPr.work_id,
      ticketOnlyPr.work_id,
    ]);
    expect(fixEntries.every((entry) => entry.launchable)).toBe(true);
  });

  test("respects paused, forge source failure, and max_active wait reasons for fix entries", async () => {
    const fixture = await setupFixture({
      maxActive: 1,
      paused: true,
      repoMaxActive: 1,
    });
    const pr1 = makePr(PRIVATE_TRUSTED, 201, { updated_at: TS_1 });
    const pr2 = makePr(PRIVATE_TRUSTED, 202, { updated_at: TS_2 });
    const sources = makeSources({ mine: [pr1, pr2] });

    const pausedIo = captureIo({ env: fixture.env, runTool: hcIdle });
    expect(await tick(sources)(["once", "--read-only"], pausedIo)).toBe(0);
    expect(readState(fixture.statePath).queue).toMatchObject([
      {
        kind: "fix",
        launchable: false,
        wait: { code: "paused" },
        wait_reason: "Paused",
        work_id: pr1.work_id,
      },
      {
        kind: "fix",
        launchable: false,
        wait: { code: "paused" },
        wait_reason: "Paused",
        work_id: pr2.work_id,
      },
    ]);

    expect(
      await run(
        "cockpit-config",
        ["set", "paused", "false"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(0);
    const capIo = captureIo({ env: fixture.env, runTool: hcIdle });
    expect(await tick(sources)(["once", "--read-only"], capIo)).toBe(0);
    expect(readState(fixture.statePath).queue).toMatchObject([
      {
        kind: "fix",
        launchable: true,
        wait_reason: null,
        work_id: pr1.work_id,
      },
      {
        kind: "fix",
        launchable: false,
        wait: { active: 1, code: "global_cap_reached", max_active: 1 },
        wait_reason: "Machine cap reached (1/1)",
        work_id: pr2.work_id,
      },
    ]);

    const failingForge = makeSources({
      failForgeRepos: new Set([PRIVATE_TRUSTED]),
      mine: [],
    });
    const failIo = captureIo({ env: fixture.env, runTool: hcIdle });
    expect(await tick(failingForge)(["once", "--read-only"], failIo)).toBe(4);
    expect(readState(fixture.statePath).queue).toMatchObject([
      {
        kind: "fix",
        launchable: false,
        wait: { code: "source_unavailable" },
        wait_reason: "Source unavailable",
        work_id: pr1.work_id,
      },
      {
        kind: "fix",
        launchable: false,
        wait: { code: "source_unavailable" },
        wait_reason: "Source unavailable",
        work_id: pr2.work_id,
      },
    ]);
  });

  test("anti-loop blocks re-queueing after no_change/closed or abandoned fix on same head_sha, and re-enables on new head_sha", async () => {
    const fixture = await setupFixture({ paused: false });
    const prClosed = makePr(PRIVATE_TRUSTED, 301, { head_sha: SHA_1 });
    const prAbandoned = makePr(PRIVATE_TRUSTED, 302, { head_sha: SHA_1 });

    const db = openRegistry(fixture.dbPath);
    try {
      reserveRun(db, {
        kind: "fix",
        now: TS_1,
        repo: PRIVATE_TRUSTED,
        runId: "20261231T210000Z-cc0001",
        sha: SHA_1,
        workId: prClosed.work_id,
      });
      updateRun(db, {
        now: TS_1,
        runId: "20261231T210000Z-cc0001",
        state: "closed",
      });
      writeRunResult(fixture.stateDir, "20261231T210000Z-cc0001", {
        branch: "feat/pr-301",
        head_sha: null,
        kind: "fix",
        outcome: "no_change",
        pr: null,
        repo: PRIVATE_TRUSTED,
        work_id: prClosed.work_id,
      });

      reserveRun(db, {
        kind: "fix",
        now: TS_1,
        repo: PRIVATE_TRUSTED,
        runId: "20261231T210000Z-cc0002",
        sha: SHA_1,
        workId: prAbandoned.work_id,
      });
      updateRun(db, {
        now: TS_1,
        runId: "20261231T210000Z-cc0002",
        state: "abandoned",
      });
    } finally {
      db.close();
    }

    const sameShaSources = makeSources({ mine: [prClosed, prAbandoned] });
    expect(
      await tick(sameShaSources)(
        ["once", "--read-only"],
        captureIo({ env: fixture.env, runTool: hcIdle }),
      ),
    ).toBe(0);
    expect(readState(fixture.statePath).queue).toEqual([]);

    const newShaSources = makeSources({
      mine: [
        { ...prClosed, head_sha: SHA_2 },
        { ...prAbandoned, head_sha: SHA_2 },
      ],
    });
    expect(
      await tick(newShaSources)(
        ["once", "--read-only"],
        captureIo({ env: fixture.env, runTool: hcIdle }),
      ),
    ).toBe(0);
    expect(
      readState(fixture.statePath).queue.map((entry) => [
        entry.work_id,
        entry.kind,
      ]),
    ).toEqual([
      [prClosed.work_id, "fix"],
      [prAbandoned.work_id, "fix"],
    ]);
  });
});

describe("auto_rebase config, overrides, and watch dispatch", () => {
  test("locks auto_rebase to false on trusted=false repos and allows it on public=true trusted=true repos", async () => {
    const fixture = await setupFixture({
      privateAutoRebase: false,
      publicAutoRebase: false,
      untrustedAutoRebase: true,
    });
    const config = (...args: readonly string[]): Promise<number> =>
      run("cockpit-config", args, captureIo({ env: fixture.env }));

    expect(await config("set", `repo.${UNTRUSTED}.auto_rebase`, "true")).toBe(
      2,
    );
    expect(await config("set", `repo.${UNTRUSTED}.auto_rebase`, "false")).toBe(
      0,
    );
    expect(
      await config("set", `repo.${PUBLIC_TRUSTED}.auto_rebase`, "true"),
    ).toBe(0);
    expect(
      await config("set", `repo.${PRIVATE_TRUSTED}.auto_rebase`, "true"),
    ).toBe(0);

    const sources = makeSources({});
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: fixture.env, runTool: hcIdle }),
      ),
    ).toBe(0);
    const state = readState(fixture.statePath);
    expect(stateSchema.safeParse(state)).toMatchObject({ success: true });
    expect(state.capacity.repos[UNTRUSTED]).toMatchObject({
      auto_rebase: false,
      trusted: false,
    });
    expect(state.capacity.repos[PUBLIC_TRUSTED]).toMatchObject({
      auto_rebase: true,
      trusted: true,
    });
    expect(state.capacity.repos[PRIVATE_TRUSTED]).toMatchObject({
      auto_rebase: true,
      trusted: true,
    });

    expect(
      await config("set", `repo.${PUBLIC_TRUSTED}.auto_rebase`, "false"),
    ).toBe(0);
    const reprojected = readState(fixture.statePath);
    expect(stateSchema.safeParse(reprojected)).toMatchObject({ success: true });
    expect(reprojected.capacity.repos[UNTRUSTED]?.trusted).toBe(false);
    expect(reprojected.capacity.repos[PUBLIC_TRUSTED]).toMatchObject({
      auto_rebase: false,
      trusted: true,
    });
  });

  test("cockpit-tick watch does not launch fix when auto_rebase=false and launches with --if-sha when auto_rebase=true on trusted (including public) repos within max_launches_per_tick", async () => {
    const fixture = await setupFixture({
      maxActive: 4,
      maxLaunchesPerTick: 1,
      paused: false,
      privateAutoRebase: false,
      publicAutoRebase: true,
      untrustedAutoRebase: true,
    });
    await createGitBranches(fixture.repoDir, [
      "feat/pr-401",
      "feat/pr-402",
      "feat/pr-403",
      "feat/pr-404",
    ]);

    const publicPr1 = makePr(PUBLIC_TRUSTED, 402, {
      head_ref: "feat/pr-402",
      head_sha: fixture.sha,
      updated_at: TS_2,
    });
    const publicPr2 = makePr(PUBLIC_TRUSTED, 403, {
      head_ref: "feat/pr-403",
      head_sha: fixture.sha,
      updated_at: TS_3,
    });
    const { launched, runTool } = createMockLaunchTool(fixture.repoDir);
    const sources = makeSources({
      mine: [
        makePr(PRIVATE_TRUSTED, 401, {
          head_ref: "feat/pr-401",
          head_sha: fixture.sha,
          updated_at: TS_1,
        }),
        publicPr1,
        publicPr2,
        makePr(UNTRUSTED, 404, {
          head_ref: "feat/pr-404",
          head_sha: fixture.sha,
          updated_at: TS_1,
        }),
      ],
    });

    expect(
      await runWatch(
        {
          checkCore: () => true,
          intervalMs: 1000,
          maxCycles: 1,
          sleep: () => Promise.resolve(),
        },
        sources,
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(launched).toHaveLength(1);
    expect(readAllRuns(fixture.dbPath)).toEqual([
      {
        kind: "fix",
        sha: fixture.sha,
        state: "active",
        work_key: publicPr1.work_id,
      },
    ]);

    abandonFirstRun(fixture.dbPath);
    expect(
      await tick(sources)(["once"], captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    expect(
      readState(fixture.statePath).queue.some(
        (entry) => entry.work_id === publicPr1.work_id,
      ),
    ).toBe(false);
    expect(
      await autoDispatch(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(1);
    expect(readAllRuns(fixture.dbPath).map((row) => row.work_key)).toEqual([
      publicPr1.work_id,
      publicPr2.work_id,
    ]);
  });

  test("autoDispatch resolves head_sha from tickets[].pr when PR is absent from my_pull_requests and respects --if-sha drift", async () => {
    const fixture = await setupFixture({
      maxActive: 2,
      maxLaunchesPerTick: 1,
      paused: false,
      privateAutoRebase: true,
    });
    await createGitBranches(fixture.repoDir, ["feat/pr-501"]);

    const ticket = makeTicket(PRIVATE_TRUSTED, 51);
    const ticketPr = makePr(PRIVATE_TRUSTED, 501, {
      author: "bot-author",
      head_ref: "feat/pr-501",
      head_sha: fixture.sha,
    });
    seedTicketPrRuns(fixture, [
      ["20261231T210000Z-dd0001", ticket, ticketPr, "closed"],
    ]);

    const { launched, runTool } = createMockLaunchTool(fixture.repoDir);
    const tickSources = makeSources({
      mine: [],
      prsByNumber: new Map([[`${PRIVATE_TRUSTED}#501`, ticketPr]]),
      tickets: [ticket],
    });
    expect(
      await tick(tickSources)(
        ["once"],
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(readState(fixture.statePath).queue).toMatchObject([
      { kind: "fix", launchable: true, work_id: ticketPr.work_id },
    ]);

    const driftedSources = makeSources({
      mine: [],
      prsByNumber: new Map([
        [`${PRIVATE_TRUSTED}#501`, { ...ticketPr, head_sha: SHA_2 }],
      ]),
      tickets: [ticket],
    });
    expect(
      await autoDispatch(
        driftedSources,
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(launched).toHaveLength(0);

    expect(
      await autoDispatch(tickSources, captureIo({ env: fixture.env, runTool })),
    ).toBe(1);
    expect(launched).toHaveLength(1);
  });
});

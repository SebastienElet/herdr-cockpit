import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { captureIo, unexpectedTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  listAutoMerges,
  recordAutoMerge,
} from "../../src/tick/auto-merge-store.ts";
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
import type { RunTool } from "../../src/process.ts";
import { autoMerge } from "../../src/tick/auto-merge.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { reserveRun } from "../../src/tick/run-store.ts";
import { run } from "../../src/cli.ts";
import { runWatch } from "../../src/tick/watch.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO_A: Repo = parseRepo("acme/webapp") ?? fail("repoA");
const REPO_B: Repo = parseRepo("acme/api") ?? fail("repoB");
const REPO_BB: Repo = parseRepo("acme/billing") ?? fail("repoBB");
const SHA_1: Sha = parseSha("1".repeat(40)) ?? fail("sha1");
const SHA_2: Sha = parseSha("2".repeat(40)) ?? fail("sha2");
const TS_1: Timestamp =
  parseTimestamp("2027-01-01T10:00:00.000Z") ?? fail("ts1");
const NOW_1 = new Date("2027-01-01T10:05:00.000Z");
const NOW_1_TS: Timestamp =
  parseTimestamp(NOW_1.toISOString()) ?? fail("now1ts");

interface Fixture {
  readonly base: string;
  readonly repoDir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
}

async function initGitRepo(base: string): Promise<string> {
  const repoDir = join(base, "webapp");
  mkdirSync(repoDir, { recursive: true });
  const runGit = async (args: readonly string[]): Promise<void> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
  };
  await runGit(["init", "-b", "main"]);
  await runGit(["config", "user.email", "probe@example.test"]);
  await runGit(["config", "user.name", "Probe"]);
  writeFileSync(join(repoDir, "README.md"), "webapp\n");
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);
  return realpathSync(repoDir);
}

async function setupFixture(
  options: Readonly<{
    paused?: boolean;
    repoAAutoMerge?: boolean;
    repoBAutoMerge?: boolean;
    bbAutoMerge?: boolean;
  }> = {},
): Promise<Fixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "auto-merge-")));
  const repoDir = await initGitRepo(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = ${options.paused ?? false}
max_active = 4
max_launches_per_tick = 2

[repos."acme/webapp"]
checkout = "${repoDir}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = false
auto_review = false
auto_rebase = false
auto_merge = ${options.repoAAutoMerge ?? false}

[repos."acme/api"]
checkout = "${repoDir}"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = 2
auto_tickets = false
auto_review = false
auto_rebase = false
auto_merge = ${options.repoBAutoMerge ?? false}

[repos."acme/billing"]
checkout = "${repoDir}"
forge = "bitbucket"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = false
auto_review = false
auto_rebase = false
auto_merge = ${options.bbAutoMerge ?? true}
`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    base,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    repoDir,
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
    codex_review: "clear",
    codex_unresolved_threads: 0,
    created_at: TS_1,
    forge: "github",
    head_ref: `feat/pr-${number}`,
    head_sha: SHA_1,
    is_draft: false,
    mergeable: "mergeable",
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
    mine: () => readonly PullRequestItem[];
    getPr?: (repo: Repo, number: number) => PullRequestItem | undefined;
    failForgeRepos?: ReadonlySet<Repo>;
  }>,
): Sources {
  return {
    getPullRequest: ({ number, repo }): Promise<Envelope<PullRequestItem>> => {
      const item =
        input.getPr?.(repo, number) ??
        input.mine().find((pr) => pr.repo === repo && pr.number === number);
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
              message: "gh timed out",
              source: `forge:${repo}`,
            },
          ],
          items: [],
          observed_at: TS_1,
          source: `forge:${repo}`,
          v: 1,
        });
      }
      return Promise.resolve(
        envelope(
          `forge:${repo}`,
          input.mine().filter((item) => item.repo === repo),
        ),
      );
    },
    listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
    listTickets: (repo) =>
      Promise.resolve(envelope<TicketItem>(`tracker:${repo}`, [])),
  };
}

function readState(path: string): State {
  return JSON.parse(readFileSync(path, "utf8")) as State;
}

function createWatchTool(
  repoDir: string,
  options: Readonly<{
    onMerge?: (argv: readonly string[]) => { ok: boolean; stderr?: string };
  }> = {},
): {
  readonly merges: readonly (readonly string[])[];
  readonly launches: readonly (readonly string[])[];
  readonly runTool: RunTool;
} {
  const merges: (readonly string[])[] = [];
  const launches: (readonly string[])[] = [];
  const runTool: RunTool = (argv, opts) => {
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: argv[2], state: "live" }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      launches.push(argv);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: `t${launches.length}` }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "send") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ ok: true }),
      });
    }
    if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "merge") {
      merges.push(argv);
      const outcome = options.onMerge?.(argv) ?? { ok: true };
      return Promise.resolve(
        outcome.ok
          ? { kind: "ok", stderr: "", stdout: "Merged\n" }
          : {
              code: 1,
              kind: "failed",
              stderr: outcome.stderr ?? "merge rejected",
              stdout: "",
            },
      );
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
    return unexpectedTool(argv, opts);
  };
  return { launches, merges, runTool };
}

const NOOP_SLEEP = (): Promise<void> => Promise.resolve();

describe("auto_merge config, Bitbucket lock, and per-repo isolation", () => {
  test("defaults auto_merge to false and locks Bitbucket repos off", async () => {
    const fixture = await setupFixture({
      bbAutoMerge: true,
      repoAAutoMerge: false,
      repoBAutoMerge: false,
    });
    const sources = makeSources({
      mine: () => [makePr(REPO_A, 10), makePr(REPO_B, 20)],
    });

    expect(
      await run(
        "cockpit-config",
        ["set", `repo.${REPO_BB}.auto_merge`, "true"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(2);
    expect(
      await run(
        "cockpit-config",
        ["set", `repo.${REPO_BB}.auto_merge`, "false"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(0);

    const toolOff = createWatchTool(fixture.repoDir);
    await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 1,
        sleep: NOOP_SLEEP,
      },
      sources,
      captureIo({
        env: fixture.env,
        now: () => NOW_1,
        runTool: toolOff.runTool,
      }),
    );
    expect(toolOff.merges).toHaveLength(0);
    const stateOff = readState(fixture.statePath);
    expect(stateOff.capacity.repos[REPO_A]).toMatchObject({
      auto_merge: false,
      forge: "github",
    });
    expect(stateOff.capacity.repos[REPO_BB]).toMatchObject({
      auto_merge: false,
      forge: "bitbucket",
    });
  });

  test("enables auto_merge per repo via cockpit-config, merges only that repo PR, and persists auto_merged_pull_requests across refreshes", async () => {
    const fixture = await setupFixture({
      repoAAutoMerge: false,
      repoBAutoMerge: false,
    });
    const prA = makePr(REPO_A, 10);
    const prB = makePr(REPO_B, 20);
    expect(
      await run(
        "cockpit-config",
        ["set", `repo.${REPO_A}.auto_merge`, "true"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(0);

    let openPrs: PullRequestItem[] = [prA, prB];
    const toolOn = createWatchTool(fixture.repoDir, {
      onMerge: () => {
        openPrs = [prB];
        return { ok: true };
      },
    });
    const dynamicSources = makeSources({ mine: () => openPrs });
    await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 1,
        sleep: NOOP_SLEEP,
      },
      dynamicSources,
      captureIo({
        env: fixture.env,
        now: () => NOW_1,
        runTool: toolOn.runTool,
      }),
    );
    expect(toolOn.merges).toEqual([
      [
        "gh",
        "pr",
        "merge",
        "10",
        "-R",
        "acme/webapp",
        "--squash",
        "--match-head-commit",
        SHA_1,
      ],
    ]);
    const stateAfter = readState(fixture.statePath);
    expect(stateSchema.safeParse(stateAfter)).toMatchObject({ success: true });
    expect(stateAfter.my_pull_requests?.map((pr) => pr.work_id)).toEqual([
      prB.work_id,
    ]);
    const expectedMerged = [
      {
        head_sha: SHA_1,
        merged_at: NOW_1_TS,
        number: 10,
        repo: REPO_A,
        title: "PR #10",
        url: `https://github.com/${REPO_A}/pull/10`,
        work_id: prA.work_id,
      },
    ];
    expect(stateAfter.auto_merged_pull_requests).toEqual(expectedMerged);

    expect(
      await tick(dynamicSources)(
        ["once", "--read-only"],
        captureIo({
          env: fixture.env,
          now: () => NOW_1,
          runTool: toolOn.runTool,
        }),
      ),
    ).toBe(0);
    expect(readState(fixture.statePath).auto_merged_pull_requests).toEqual(
      expectedMerged,
    );
  });
});

describe("auto_merge safety guards and pre-merge re-check", () => {
  test("never merges PRs with failing/pending/none/unknown CI, conflicts/unknown mergeable, pending/findings/unknown Codex, drafts, active runs, or stale pre-merge state", async () => {
    const fixture = await setupFixture({ repoAAutoMerge: true });
    const blockedPrs = [
      makePr(REPO_A, 1, { ci: "fail" }),
      makePr(REPO_A, 2, { ci: "pending" }),
      makePr(REPO_A, 3, { ci: "none" }),
      makePr(REPO_A, 4, { ci: "unknown" }),
      makePr(REPO_A, 5, { mergeable: "conflicting" }),
      makePr(REPO_A, 6, { mergeable: "unknown" }),
      makePr(REPO_A, 7, { codex_review: "pending" }),
      makePr(REPO_A, 8, { codex_review: "unknown" }),
      makePr(REPO_A, 9, { is_draft: true }),
      makePr(REPO_A, 10, { codex_review: "clear" }),
      makePr(REPO_A, 11, { codex_review: "clear" }),
    ];

    const db = openRegistry(fixture.dbPath);
    try {
      reserveRun(db, {
        kind: "fix",
        now: TS_1,
        repo: REPO_A,
        runId: "20270101T100000Z-aa0010",
        sha: SHA_1,
        workId: workId.githubPullRequest(REPO_A, 10),
      });
    } finally {
      db.close();
    }

    const sources = makeSources({
      getPr: (repo, number) =>
        number === 11
          ? makePr(repo, 11, { head_sha: SHA_2 })
          : blockedPrs.find((pr) => pr.number === number),
      mine: () => blockedPrs,
    });
    const tool = createWatchTool(fixture.repoDir);
    await tick(sources)(
      ["once"],
      captureIo({ env: fixture.env, now: () => NOW_1, runTool: tool.runTool }),
    );
    const mergedCount = await autoMerge(
      sources,
      captureIo({ env: fixture.env, now: () => NOW_1, runTool: tool.runTool }),
    );
    expect(mergedCount).toBe(0);
    expect(tool.merges).toHaveLength(0);
    expect(readState(fixture.statePath).auto_merged_pull_requests).toEqual([]);
  });

  test("does not record auto_merge when gh pr merge fails", async () => {
    const fixture = await setupFixture({ repoAAutoMerge: true });
    const pr = makePr(REPO_A, 42);
    const sources = makeSources({ mine: () => [pr] });
    const tool = createWatchTool(fixture.repoDir, {
      onMerge: () => ({ ok: false, stderr: "branch protection error" }),
    });
    await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 1,
        sleep: NOOP_SLEEP,
      },
      sources,
      captureIo({ env: fixture.env, now: () => NOW_1, runTool: tool.runTool }),
    );
    expect(tool.merges).toHaveLength(1);
    expect(readState(fixture.statePath).auto_merged_pull_requests).toEqual([]);
  });
});

describe("auto_merge Codex findings trigger fix without duplicates", () => {
  test("enqueues and launches fix for open Codex findings instead of merging, and skips duplicate launch when a fix run is active", async () => {
    const fixture = await setupFixture({ repoAAutoMerge: true });
    const branchRes = await realRunTool(["git", "branch", "feat/pr-77"], {
      cwd: fixture.repoDir,
      timeoutMs: 10_000,
    });
    expect(branchRes.kind).toBe("ok");

    const findingsPr = makePr(REPO_A, 77, {
      codex_review: "findings",
      codex_unresolved_threads: 2,
      head_ref: "feat/pr-77",
      unresolved_threads: 2,
    });
    const sources = makeSources({ mine: () => [findingsPr] });
    const tool = createWatchTool(fixture.repoDir);

    await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 1,
        sleep: NOOP_SLEEP,
      },
      sources,
      captureIo({ env: fixture.env, now: () => NOW_1, runTool: tool.runTool }),
    );
    expect(tool.merges).toHaveLength(0);
    expect(tool.launches).toHaveLength(1);

    await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 1,
        sleep: NOOP_SLEEP,
      },
      sources,
      captureIo({ env: fixture.env, now: () => NOW_1, runTool: tool.runTool }),
    );
    expect(tool.merges).toHaveLength(0);
    expect(tool.launches).toHaveLength(1);
  });
});

describe("auto_merges bounded persistence", () => {
  test("prunes entries older than 30 days and caps stored rows at 50", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "auto-merge-store-")));
    const db = openRegistry(join(base, "registry.sqlite"));
    const now = new Date("2027-02-15T12:00:00.000Z");
    const oldTs = parseTimestamp("2027-01-01T12:00:00.000Z") ?? fail("old");
    try {
      recordAutoMerge(
        db,
        {
          head_sha: SHA_1,
          merged_at: oldTs,
          number: 999,
          repo: REPO_A,
          title: "Expired PR",
          url: `https://github.com/${REPO_A}/pull/999`,
          work_id: workId.githubPullRequest(REPO_A, 999),
        },
        now,
      );
      for (let index = 1; index <= 55; index += 1) {
        const mergedAt =
          parseTimestamp(
            new Date(now.getTime() - (60 - index) * 60_000).toISOString(),
          ) ?? fail("ts");
        recordAutoMerge(
          db,
          {
            head_sha: SHA_1,
            merged_at: mergedAt,
            number: index,
            repo: REPO_A,
            title: `PR #${index}`,
            url: `https://github.com/${REPO_A}/pull/${index}`,
            work_id: workId.githubPullRequest(REPO_A, index),
          },
          now,
        );
      }
      const rows = listAutoMerges(db, now);
      expect(rows).toHaveLength(50);
      expect(rows.some((row) => row.number === 999)).toBe(false);
      expect(rows[0]?.number).toBe(55);
      expect(rows.at(-1)?.number).toBe(6);
    } finally {
      db.close();
    }
  });
});

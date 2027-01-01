import {
  ACTIVITY_FILE,
  MAX_STATE_ACTIVITY,
  appendActivity,
  readRecentActivity,
} from "../../src/tick/activity.ts";
import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { activityEntrySchema, stateSchema } from "../../src/tick/schemas.ts";
import { captureIo, gitOnlyRunTool, unexpectedTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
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
import { autoDispatch } from "../../src/tick/auto-dispatch.ts";
import { autoMerge } from "../../src/tick/auto-merge.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { publish } from "../../src/tick/publish.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { recordWorktree } from "../../src/wt/ensure.ts";
import { runPruneForTargets } from "../../src/wt/prune-runner.ts";
import stateFixture from "../../fixtures/state/state.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO_A: Repo = parseRepo("acme/webapp") ?? fail("repoA");
const REPO_B: Repo = parseRepo("acme/api") ?? fail("repoB");
const REPO_PUB: Repo = parseRepo("acme/oss") ?? fail("repoPub");
const SHA_1: Sha = parseSha("1".repeat(40)) ?? fail("sha1");
const SHA_2: Sha = parseSha("2".repeat(40)) ?? fail("sha2");
const TS_1: Timestamp =
  parseTimestamp("2027-01-01T10:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2027-01-01T10:05:00.000Z") ?? fail("ts2");
const RUN_ID_1 = "20270101T100000Z-a1b2c3";
const RUN_ID_2 = "20270101T100500Z-d4e5f6";
const RUN_ID_3 = "20270101T100600Z-112233";
const RUN_ID_4 = "20270101T100700Z-445566";
const FILE_MODE_MASK = 0o777;

function emptyEnvelope<Item>(source: string): Envelope<Item> {
  return {
    complete: true,
    errors: [],
    items: [],
    observed_at: TS_1,
    source,
    v: 1,
  };
}

function makeSources(overrides: Partial<Sources> = {}): Sources {
  return {
    getPullRequest: (target) =>
      Promise.resolve(emptyEnvelope(`forge:${target.repo}`)),
    listMyPullRequests: (repo) =>
      Promise.resolve(emptyEnvelope(`forge:${repo}`)),
    listReviews: (repo) => Promise.resolve(emptyEnvelope(`forge:${repo}`)),
    listTickets: (repo) => Promise.resolve(emptyEnvelope(`tracker:${repo}`)),
    ...overrides,
  };
}

async function initGitRepo(base: string, name = "webapp"): Promise<string> {
  const repoDir = join(base, name);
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
  writeFileSync(join(repoDir, "README.md"), `${name}\n`);
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);
  return realpathSync(repoDir);
}

interface EnvFixture {
  readonly base: string;
  readonly repoDir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
  readonly activityPath: string;
}

async function setupEnv(
  options: Readonly<{
    paused?: boolean;
    maxActive?: number;
    maxLaunchesPerTick?: number;
    autoTickets?: boolean;
    autoReview?: boolean;
    autoRebase?: boolean;
    autoMerge?: boolean;
    repoBTrusted?: boolean;
  }> = {},
): Promise<EnvFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "cockpit-activity-")));
  const repoDir = await initGitRepo(base, "webapp");
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = ${options.paused ?? false}
max_active = ${options.maxActive ?? 4}
max_launches_per_tick = ${options.maxLaunchesPerTick ?? 2}

[repos."acme/webapp"]
checkout = "${repoDir}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = ${options.autoTickets ?? false}
auto_review = ${options.autoReview ?? false}
auto_rebase = ${options.autoRebase ?? false}
auto_merge = ${options.autoMerge ?? false}

[repos."acme/api"]
checkout = "${repoDir}"
forge = "github"
tracker = "github"
public = false
trusted = ${options.repoBTrusted ?? false}
max_active = 1
auto_tickets = false
auto_review = true
auto_rebase = true
auto_merge = false

[repos."acme/oss"]
checkout = "${repoDir}"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = 1
auto_tickets = false
auto_review = true
auto_rebase = false
auto_merge = false
`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    activityPath: join(stateDir, ACTIVITY_FILE),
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

function setOverride(dbPath: string, key: string, valueJson: string): void {
  const db = openRegistry(dbPath);
  try {
    db.query(
      "INSERT OR REPLACE INTO overrides (key, value_json, updated_at) VALUES (?, ?, ?)",
    ).run(key, valueJson, TS_2);
  } finally {
    db.close();
  }
}

function makeLargeState(): Record<string, unknown> {
  const bigIntervention = (index: number): Record<string, unknown> => ({
    body: "a".repeat(3800),
    category: "decision",
    delivery: "none",
    fingerprint: index.toString(16).padStart(16, "0"),
    observed_at: TS_1,
    origin: "agent",
    repo: REPO_A,
    terminal_id: `t${index}`,
    title: `Big intervention ${index}`,
  });
  const bigTicket = (index: number): Record<string, unknown> => ({
    blocked_by: [],
    key: `#${index + 1}`,
    pr: null,
    priority: "P2",
    repo: REPO_A,
    run_id: null,
    state: "ready",
    title: "t".repeat(290),
    tracker: "github",
    updated_at: TS_1,
    url: `https://github.com/${REPO_A}/issues/${index + 1}`,
    work_id: workId.githubIssue(REPO_A, index + 1),
  });
  const bigReview = (index: number): Record<string, unknown> => ({
    author: "author",
    ci: "pass",
    forge: "github",
    head_sha: SHA_1,
    is_draft: false,
    number: index + 1,
    repo: REPO_A,
    run_id: null,
    title: "r".repeat(290),
    updated_at: TS_1,
    url: `https://github.com/${REPO_A}/pull/${index + 1}`,
    verdict: null,
    work_id: workId.githubPullRequest(REPO_A, index + 1),
  });
  const bigTriage = (index: number): Record<string, unknown> => ({
    author: "author",
    body_excerpt: "e".repeat(280),
    created_at: TS_1,
    labels: ["bug", "enhancement"],
    number: index + 1,
    repo: REPO_A,
    title: "u".repeat(290),
    url: `https://github.com/${REPO_A}/issues/${index + 1}`,
    work_id: workId.githubIssue(REPO_A, index + 1),
  });
  const bigPr = (index: number): Record<string, unknown> => ({
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: "b".repeat(240),
    head_sha: SHA_1,
    is_draft: false,
    mergeable: "mergeable",
    number: index + 1,
    repo: REPO_A,
    review: "none",
    run_id: null,
    title: "p".repeat(290),
    unresolved_threads: 0,
    updated_at: TS_1,
    url: `https://github.com/${REPO_A}/pull/${index + 1}`,
    work_id: workId.githubPullRequest(REPO_A, index + 1),
  });
  return {
    ...stateFixture,
    interventions: Array.from({ length: 50 }, (_item, index) =>
      bigIntervention(index),
    ),
    my_pull_requests: Array.from({ length: 100 }, (_item, index) =>
      bigPr(index),
    ),
    reviews: Array.from({ length: 300 }, (_item, index) => bigReview(index)),
    tickets: Array.from({ length: 300 }, (_item, index) => bigTicket(index)),
    triage: Array.from({ length: 100 }, (_item, index) => bigTriage(index)),
  };
}

function makeDispatchSources(): Readonly<{
  prConflict: PullRequestItem;
  publicReview: PullRequestItem;
  untrustedReview: PullRequestItem;
  ticket45: TicketItem;
  sources: Sources;
}> {
  const prConflict: PullRequestItem = {
    author: "me",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: "feat/pr-89",
    head_sha: SHA_1,
    is_draft: false,
    mergeable: "conflicting",
    my_review: null,
    number: 89,
    repo: REPO_A,
    review_decision: "none",
    state: "open",
    title: "Fix conflict PR",
    unresolved_threads: 0,
    updated_at: TS_1,
    url: "https://github.com/acme/webapp/pull/89",
    work_id: workId.githubPullRequest(REPO_A, 89),
  };
  const publicReview: PullRequestItem = {
    ...prConflict,
    author: "contributor",
    mergeable: "mergeable",
    number: 12,
    repo: REPO_PUB,
    title: "OSS PR",
    url: "https://github.com/acme/oss/pull/12",
    work_id: workId.githubPullRequest(REPO_PUB, 12),
  };
  const untrustedReview: PullRequestItem = {
    ...prConflict,
    author: "coworker",
    mergeable: "mergeable",
    number: 13,
    repo: REPO_B,
    title: "Untrusted PR",
    url: "https://github.com/acme/api/pull/13",
    work_id: workId.githubPullRequest(REPO_B, 13),
  };
  const ticket45: TicketItem = {
    blocked_by: [],
    key: "#45",
    priority: "P1",
    repo: REPO_A,
    state: "ready",
    title: "Implement activity log",
    tracker: "github",
    updated_at: TS_1,
    url: "https://github.com/acme/webapp/issues/45",
    work_id: workId.githubIssue(REPO_A, 45),
  };
  const reviewsFor = (repo: Repo): readonly PullRequestItem[] => {
    if (repo === REPO_PUB) {
      return [publicReview];
    }
    return repo === REPO_B ? [untrustedReview] : [];
  };
  const sources = makeSources({
    listMyPullRequests: (repo) =>
      Promise.resolve({
        ...emptyEnvelope(`forge:${repo}`),
        items: repo === REPO_A ? [prConflict] : [],
      }),
    listReviews: (repo) =>
      Promise.resolve({
        ...emptyEnvelope(`forge:${repo}`),
        items: reviewsFor(repo),
      }),
    listTickets: (repo) =>
      Promise.resolve({
        ...emptyEnvelope(`tracker:${repo}`),
        items: repo === REPO_A ? [ticket45] : [],
      }),
  });
  return { prConflict, publicReview, sources, ticket45, untrustedReview };
}

const dispatchTool: RunTool = (argv, opts) => {
  if (argv[0] === "hc" && argv[1] === "ls") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ terminals: [] }),
    });
  }
  if (argv[0] === "hc" && argv[1] === "run") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({
        address: "t45",
        first_message_sent: true,
        state: "live",
      }),
    });
  }
  if (argv[0] === "hc" && argv[1] === "send") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ ok: true }),
    });
  }
  if (argv[0] === "gh") {
    return Promise.resolve({ kind: "ok", stderr: "", stdout: "[]" });
  }
  if (argv[0] === "herdr-app") {
    return Promise.resolve({
      kind: "missing",
      message: "herdr-app disabled in test",
    });
  }
  return gitOnlyRunTool(argv, opts);
};

function seedReconcileRuns(fixture: EnvFixture): void {
  const db = openRegistry(fixture.dbPath);
  try {
    const entries = [
      {
        kind: "ticket" as const,
        runId: RUN_ID_1,
        sha: null,
        terminalId: "t1",
        workId: workId.githubIssue(REPO_A, 45),
      },
      {
        kind: "review" as const,
        runId: RUN_ID_2,
        sha: SHA_1,
        terminalId: "t2",
        workId: workId.githubPullRequest(REPO_A, 87),
      },
      {
        kind: "ticket" as const,
        runId: RUN_ID_3,
        sha: null,
        terminalId: "t3",
        workId: workId.githubIssue(REPO_A, 46),
      },
      {
        kind: "fix" as const,
        runId: RUN_ID_4,
        sha: SHA_1,
        terminalId: "t4",
        workId: workId.githubPullRequest(REPO_A, 88),
      },
    ];
    for (const item of entries) {
      reserveRun(db, {
        kind: item.kind,
        now: TS_1,
        repo: REPO_A,
        runId: item.runId,
        sha: item.sha,
        workId: item.workId,
      });
      updateRun(db, {
        now: TS_1,
        runId: item.runId,
        state: "active",
        terminalId: item.terminalId,
      });
    }
  } finally {
    db.close();
  }
  mkdirSync(join(fixture.stateDir, "runs"), { recursive: true });
  mkdirSync(join(fixture.stateDir, "verdicts"), { recursive: true });
  writeFileSync(
    join(fixture.stateDir, "runs", `${RUN_ID_1}.json`),
    JSON.stringify({
      branch: "issue-45",
      finished_at: TS_2,
      head_sha: null,
      kind: "ticket",
      outcome: "no_change",
      pr: null,
      repo: REPO_A,
      run_id: RUN_ID_1,
      summary: "Already resolved",
      v: 1,
      work_id: workId.githubIssue(REPO_A, 45),
    }),
  );
  writeFileSync(
    join(fixture.stateDir, "runs", `${RUN_ID_3}.json`),
    JSON.stringify({
      branch: "issue-46",
      finished_at: TS_2,
      head_sha: SHA_1,
      kind: "ticket",
      outcome: "pr_opened",
      pr: { number: 146, url: "https://github.com/acme/webapp/pull/146" },
      repo: REPO_A,
      run_id: RUN_ID_3,
      summary: "Opened PR #146",
      v: 1,
      work_id: workId.githubIssue(REPO_A, 46),
    }),
  );
  writeFileSync(
    join(fixture.stateDir, "runs", `${RUN_ID_4}.json`),
    JSON.stringify({
      branch: "fix/pr-88",
      finished_at: TS_2,
      head_sha: SHA_2,
      kind: "fix",
      outcome: "pushed",
      pr: { number: 88, url: "https://github.com/acme/webapp/pull/88" },
      repo: REPO_A,
      run_id: RUN_ID_4,
      summary: "Rebased onto main",
      v: 1,
      work_id: workId.githubPullRequest(REPO_A, 88),
    }),
  );
  writeFileSync(
    join(fixture.stateDir, "verdicts", `${RUN_ID_2}.json`),
    JSON.stringify({
      findings: [],
      forge: "github",
      head_sha: SHA_1,
      number: 87,
      repo: REPO_A,
      reviewed_at: TS_2,
      run_id: RUN_ID_2,
      summary: "Looks good",
      v: 1,
      verdict: "approved",
    }),
  );
}

const reconcileTool: RunTool = (argv, opts) => {
  if (argv[0] === "hc" && argv[1] === "ls") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({
        terminals: ["t1", "t2", "t3", "t4"].map((address) => ({
          address,
          labels: { "work.repo": REPO_A },
          state: "live",
          status: "done",
        })),
      }),
    });
  }
  if (argv[0] === "hc" && argv[1] === "get") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({
        address: argv[2],
        state: "live",
        status: "done",
      }),
    });
  }
  if (argv[0] === "hc" && argv[1] === "kill") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ address: argv[2], state: "finished" }),
    });
  }
  if (argv[0] === "hc" && argv[1] === "rm") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ removed: argv[2] }),
    });
  }
  return unexpectedTool(argv, opts);
};

async function seedPruneGitWorktrees(
  fixture: EnvFixture,
): Promise<Readonly<{ wtDir: string; wtDirFail: string }>> {
  const originDir = join(fixture.base, "origin.git");
  await realRunTool(["git", "init", "--bare", originDir], {
    timeoutMs: 10_000,
  });
  await realRunTool(["git", "remote", "add", "origin", originDir], {
    cwd: fixture.repoDir,
    timeoutMs: 10_000,
  });
  await realRunTool(["git", "push", "-u", "origin", "main"], {
    cwd: fixture.repoDir,
    timeoutMs: 10_000,
  });
  const wtDir = join(fixture.base, "worktrees", "webapp", "issue-38");
  const wtDirFail = join(fixture.base, "worktrees", "webapp", "issue-39");
  await realRunTool(
    ["git", "worktree", "add", "-b", "issue-38", wtDir, "main"],
    { cwd: fixture.repoDir, timeoutMs: 10_000 },
  );
  await realRunTool(
    ["git", "worktree", "add", "-b", "issue-39", wtDirFail, "main"],
    { cwd: fixture.repoDir, timeoutMs: 10_000 },
  );
  return { wtDir, wtDirFail };
}

async function seedPruneWorktrees(fixture: EnvFixture): Promise<
  Readonly<{
    coreLock: string;
    wtKey: ReturnType<typeof workId.githubIssue>;
    wtFailKey: ReturnType<typeof workId.githubIssue>;
  }>
> {
  const { wtDir, wtDirFail } = await seedPruneGitWorktrees(fixture);
  const coreDir = join(fixture.base, "state", "herdr-core", "default");
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, "default.sock"), "");
  const coreLock = join(coreDir, "core.lock");
  writeFileSync(coreLock, "");

  const wtKey = workId.githubIssue(REPO_A, 38);
  const wtFailKey = workId.githubIssue(REPO_A, 39);
  const db = openRegistry(fixture.dbPath);
  const earlyIo = captureIo({
    env: fixture.env,
    now: () => new Date("2027-01-01T08:00:00Z"),
  });
  try {
    recordWorktree(
      db,
      { branchOrSha: "issue-38", path: wtDir, repo: REPO_A, workKey: wtKey },
      earlyIo,
    );
    recordWorktree(
      db,
      {
        branchOrSha: "issue-39",
        path: wtDirFail,
        repo: REPO_A,
        workKey: wtFailKey,
      },
      earlyIo,
    );
    db.query("UPDATE worktrees SET finished_at = ? WHERE repo = ?").run(
      "2027-01-01T08:00:00.000Z",
      REPO_A,
    );
  } finally {
    db.close();
  }
  return { coreLock, wtFailKey, wtKey };
}

describe("activity log schema, storage, and state.json ceiling", () => {
  test("appends 0600 JSONL entries, skips malformed lines, and validates schema bounds", () => {
    const dir = mkdtempSync(join(tmpdir(), "activity-store-"));
    appendActivity(
      dir,
      {
        branch: "feat/issue-45",
        event: "auto_launched",
        kind: "ticket",
        reason: "auto_tickets",
        repo: REPO_A,
        run_id: RUN_ID_1,
        work_id: workId.githubIssue(REPO_A, 45),
      },
      new Date("2027-01-01T10:00:00.000Z"),
    );

    const logPath = join(dir, ACTIVITY_FILE);
    expect(statSync(logPath).mode & FILE_MODE_MASK).toBe(0o600);
    writeFileSync(
      logPath,
      `${readFileSync(logPath, "utf8")}{not valid json\n{"event":"unknown"}\n`,
    );
    appendActivity(
      dir,
      {
        event: "auto_closed",
        kind: "ticket",
        reason: "pr_opened",
        repo: REPO_A,
        run_id: RUN_ID_1,
        sha: SHA_1,
        work_id: workId.githubIssue(REPO_A, 45),
      },
      new Date("2027-01-01T10:01:00.000Z"),
    );

    const recent = readRecentActivity(dir);
    expect(recent).toHaveLength(2);
    expect(recent[0]?.event).toBe("auto_closed");
    expect(recent[1]?.event).toBe("auto_launched");
    expect(activityEntrySchema.safeParse(recent[0]).success).toBe(true);

    const tooMany = Array.from(
      { length: MAX_STATE_ACTIVITY + 1 },
      (_item, index) => ({
        at: TS_1,
        event: "auto_skipped",
        reason: "paused",
        repo: REPO_A,
        run_id: null,
        work_id: workId.githubIssue(REPO_A, index + 1),
      }),
    );
    expect(
      stateSchema.safeParse({ ...stateFixture, activity: tooMany }).success,
    ).toBe(false);
    expect(
      stateSchema.safeParse({
        ...stateFixture,
        activity: tooMany.slice(0, MAX_STATE_ACTIVITY),
      }).success,
    ).toBe(true);
  });

  test("reads only the bounded tail of a large activity.jsonl without failing", () => {
    const dir = mkdtempSync(join(tmpdir(), "activity-tail-"));
    const logPath = join(dir, ACTIVITY_FILE);
    const fillerLine = `${JSON.stringify({
      at: TS_1,
      detail: "x".repeat(180),
      event: "auto_skipped",
      kind: "ticket",
      reason: "auto_tickets_disabled",
      repo: REPO_A,
      run_id: null,
      work_id: workId.githubIssue(REPO_A, 1),
    })}\n`;
    const repeats = Math.ceil((600 * 1024) / fillerLine.length);
    const latestLine = `${JSON.stringify({
      at: TS_2,
      event: "auto_merged",
      reason: "auto_merge_ready",
      repo: REPO_A,
      run_id: null,
      sha: SHA_2,
      work_id: workId.githubPullRequest(REPO_A, 99),
    })}\n`;
    writeFileSync(logPath, `${fillerLine.repeat(repeats)}${latestLine}`);

    const recent = readRecentActivity(dir, { limit: 5 });
    expect(recent).toHaveLength(5);
    expect(recent[0]?.event).toBe("auto_merged");
    expect(recent[0]?.work_id).toBe(workId.githubPullRequest(REPO_A, 99));
  });

  test("publish trims activity entries before failing the 768 KiB ceiling", () => {
    const dir = mkdtempSync(join(tmpdir(), "activity-ceiling-"));
    const statePath = join(dir, "state.json");
    const baseWithoutActivity = makeLargeState();
    expect(
      Buffer.byteLength(`${JSON.stringify(baseWithoutActivity)}\n`),
    ).toBeLessThan(786_432);

    const fiftyActivities = Array.from({ length: 50 }, (_item, index) => ({
      at: TS_1,
      branch: "x".repeat(250),
      detail: "d".repeat(190),
      event: "auto_skipped" as const,
      kind: "fix" as const,
      reason: "auto_rebase_disabled" as const,
      repo: REPO_A,
      run_id: null,
      sha: SHA_1,
      work_id: workId.githubPullRequest(REPO_A, index + 1),
    }));
    const candidate = stateSchema.parse({
      ...baseWithoutActivity,
      activity: fiftyActivities,
    });
    const result = publish(statePath, candidate);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.bytes).toBeLessThan(786_432);
    }
  });
});

describe("automatic decision activity logging across engine workflows", () => {
  test("never creates activity.jsonl on idle no-op ticks with empty queue", async () => {
    const fixture = await setupEnv({ autoTickets: true });
    const sources = makeSources();
    const runTool: RunTool = () =>
      Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });

    expect(
      await tick(sources)(
        ["once", "--json"],
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(
      await autoDispatch(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    expect(
      await autoMerge(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    expect(existsSync(fixture.activityPath)).toBe(false);

    const state = JSON.parse(readFileSync(fixture.statePath, "utf8")) as State;
    expect(state.activity).toEqual([]);
  });

  test("autoDispatch logs auto_launched and deduplicated auto_skipped only when reason changes", async () => {
    const fixture = await setupEnv({ paused: true, repoBTrusted: false });
    const { prConflict, publicReview, sources, ticket45, untrustedReview } =
      makeDispatchSources();
    const makeIo = (iso: string): ReturnType<typeof captureIo> =>
      captureIo({
        env: fixture.env,
        now: () => new Date(iso),
        runTool: dispatchTool,
      });

    expect(await tick(sources)(["once"], makeIo(TS_1))).toBe(0);
    expect(await autoDispatch(sources, makeIo(TS_1))).toBe(0);
    expect(await autoDispatch(sources, makeIo(TS_2))).toBe(0);
    const afterPaused = readRecentActivity(fixture.stateDir);
    expect(afterPaused).toHaveLength(4);
    expect(
      afterPaused.every(
        (entry) => entry.event === "auto_skipped" && entry.reason === "paused",
      ),
    ).toBe(true);

    setOverride(fixture.dbPath, "paused", "false");
    expect(await tick(sources)(["once"], makeIo(TS_2))).toBe(0);
    expect(await autoDispatch(sources, makeIo(TS_2))).toBe(0);

    const afterUnpause = readRecentActivity(fixture.stateDir);
    expect(afterUnpause).toHaveLength(8);
    expect(
      new Map(
        afterUnpause.slice(0, 4).map((entry) => [entry.work_id, entry.reason]),
      ),
    ).toEqual(
      new Map([
        [prConflict.work_id, "auto_rebase_disabled"],
        [publicReview.work_id, "public_repo_guard"],
        [untrustedReview.work_id, "untrusted_repo_guard"],
        [ticket45.work_id, "auto_tickets_disabled"],
      ]),
    );

    setOverride(fixture.dbPath, `repo.${REPO_A}.auto_tickets`, "true");
    expect(await autoDispatch(sources, makeIo(TS_2))).toBe(1);
    const [latest] = readRecentActivity(fixture.stateDir);
    expect(latest).toMatchObject({
      event: "auto_launched",
      kind: "ticket",
      reason: "auto_tickets",
      repo: REPO_A,
      work_id: ticket45.work_id,
    });
    expect(latest?.run_id !== null && latest?.branch !== undefined).toBe(true);
  });

  test("reconcile emits auto_closed for pr_opened, verdict_observed, fix_pushed, and no_change, projected in state.json", async () => {
    const fixture = await setupEnv();
    seedReconcileRuns(fixture);

    const code = await tick(makeSources())(
      ["once", "--json"],
      captureIo({
        env: fixture.env,
        now: () => new Date(TS_2),
        runTool: reconcileTool,
      }),
    );
    expect(code).toBe(0);

    const state = JSON.parse(readFileSync(fixture.statePath, "utf8")) as State;
    expect(state.activity).toHaveLength(4);
    const byRun = new Map(
      (state.activity ?? []).map((entry) => [entry.run_id, entry]),
    );
    expect(byRun.get(RUN_ID_1)).toMatchObject({
      branch: "issue-45",
      event: "auto_closed",
      kind: "ticket",
      reason: "no_change",
      repo: REPO_A,
      work_id: workId.githubIssue(REPO_A, 45),
    });
    expect(byRun.get(RUN_ID_2)).toMatchObject({
      detail: "approved",
      event: "auto_closed",
      kind: "review",
      reason: "verdict_observed",
      repo: REPO_A,
      sha: SHA_1,
      work_id: workId.githubPullRequest(REPO_A, 87),
    });
    expect(byRun.get(RUN_ID_3)).toMatchObject({
      branch: "issue-46",
      event: "auto_closed",
      kind: "ticket",
      reason: "pr_opened",
      repo: REPO_A,
      sha: SHA_1,
      work_id: workId.githubIssue(REPO_A, 46),
    });
    expect(byRun.get(RUN_ID_4)).toMatchObject({
      branch: "fix/pr-88",
      event: "auto_closed",
      kind: "fix",
      reason: "fix_pushed",
      repo: REPO_A,
      sha: SHA_2,
      work_id: workId.githubPullRequest(REPO_A, 88),
    });
  });

  test("autoMerge emits auto_merged with branch and sha", async () => {
    const fixture = await setupEnv({ autoMerge: true });
    const prReady: PullRequestItem = {
      author: "me",
      base_ref: "main",
      ci: "pass",
      codex_review: "clear",
      forge: "github",
      head_ref: "feat/ready-pr",
      head_sha: SHA_1,
      is_draft: false,
      mergeable: "mergeable",
      my_review: null,
      number: 55,
      repo: REPO_A,
      review_decision: "approved",
      state: "open",
      title: "Ready PR",
      unresolved_threads: 0,
      updated_at: TS_1,
      url: "https://github.com/acme/webapp/pull/55",
      work_id: workId.githubPullRequest(REPO_A, 55),
    };
    const sources = makeSources({
      getPullRequest: () =>
        Promise.resolve({
          ...emptyEnvelope(`forge:${REPO_A}`),
          items: [prReady],
        }),
      listMyPullRequests: (repo) =>
        Promise.resolve({
          ...emptyEnvelope(`forge:${repo}`),
          items: repo === REPO_A ? [prReady] : [],
        }),
    });
    const mergeTool: RunTool = (argv, opts) => {
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "merge") {
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "merged\n" });
      }
      return gitOnlyRunTool(argv, opts);
    };

    expect(
      await tick(sources)(
        ["once"],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_1),
          runTool: mergeTool,
        }),
      ),
    ).toBe(0);
    expect(
      await autoMerge(
        sources,
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_2),
          runTool: mergeTool,
        }),
      ),
    ).toBe(1);

    expect(readRecentActivity(fixture.stateDir)[0]).toMatchObject({
      branch: "feat/ready-pr",
      event: "auto_merged",
      reason: "auto_merge_ready",
      repo: REPO_A,
      sha: SHA_1,
      work_id: prReady.work_id,
    });
  });

  test("runPruneForTargets emits auto_pruned and prune_failed and emits nothing on dry-run", async () => {
    const fixture = await setupEnv();
    const { coreLock, wtFailKey, wtKey } = await seedPruneWorktrees(fixture);
    const lockHolder = Bun.spawn(
      ["/usr/bin/lockf", "-s", "-t", "0", coreLock, "/bin/sleep", "30"],
      { stderr: "ignore", stdin: "ignore", stdout: "ignore" },
    );
    await Bun.sleep(100);
    try {
      const pruneIo = captureIo({
        env: fixture.env,
        now: () => new Date(TS_2),
        runTool: (argv, opts) => {
          if (argv[0] === "hc") {
            return Promise.resolve({
              kind: "ok",
              stderr: "",
              stdout: JSON.stringify({ terminals: [] }),
            });
          }
          if (
            argv[0] === "git" &&
            argv[1] === "worktree" &&
            argv[2] === "remove" &&
            argv.some((arg) => arg.endsWith("issue-39"))
          ) {
            return Promise.resolve({
              code: 128,
              kind: "failed",
              stderr: "fatal: locked worktree",
              stdout: "",
            });
          }
          return gitOnlyRunTool(argv, opts);
        },
      });
      const repoConfig = {
        auto_merge: false,
        auto_rebase: false,
        auto_review: false,
        auto_tickets: false,
        checkout: fixture.repoDir,
        forge: "github" as const,
        max_active: 2,
        preserve_ignored: [] as readonly string[],
        public: false,
        tracker: "github" as const,
        trusted: true,
      };
      const baseOptions = {
        io: pruneIo,
        lockPath: join(fixture.stateDir, "cockpit.lock"),
        registryPath: fixture.dbPath,
        stateDirectory: fixture.stateDir,
      };

      const dry = await runPruneForTargets([[REPO_A, repoConfig]], {
        ...baseOptions,
        dryRun: true,
      });
      expect(dry.items[0]?.action).toBe("would_remove");
      expect(existsSync(fixture.activityPath)).toBe(false);

      const real = await runPruneForTargets([[REPO_A, repoConfig]], {
        ...baseOptions,
        dryRun: false,
      });
      expect(real.items.map((item) => item.action)).toEqual([
        "removed",
        "failed",
      ]);
      const afterPrune = readRecentActivity(fixture.stateDir);
      expect(afterPrune[0]).toMatchObject({
        branch: "issue-39",
        detail: "fatal: locked worktree",
        event: "prune_failed",
        reason: "worktree_prune_failed",
        repo: REPO_A,
        run_id: null,
        work_id: wtFailKey,
      });
      expect(afterPrune[1]).toMatchObject({
        branch: "issue-38",
        event: "auto_pruned",
        reason: "worktree_removed",
        repo: REPO_A,
        run_id: null,
        work_id: wtKey,
      });
    } finally {
      lockHolder.kill();
      await lockHolder.exited;
    }
  });

  test("cockpit-tick activity --json is read-only and filters by --repo, --event, and --limit", async () => {
    const fixture = await setupEnv();
    const sources = makeSources();

    const emptyIo = captureIo({ env: fixture.env });
    expect(await tick(sources)(["activity", "--json"], emptyIo)).toBe(0);
    expect(JSON.parse(emptyIo.stdout())).toEqual({ items: [], total: 0, v: 1 });
    expect(existsSync(fixture.activityPath)).toBe(false);

    const seedSamples = (): void => {
      appendActivity(
        fixture.stateDir,
        {
          event: "auto_launched",
          kind: "ticket",
          reason: "auto_tickets",
          repo: REPO_A,
          run_id: RUN_ID_1,
          work_id: workId.githubIssue(REPO_A, 1),
        },
        new Date("2027-01-01T10:00:00.000Z"),
      );
      appendActivity(
        fixture.stateDir,
        {
          event: "auto_skipped",
          kind: "fix",
          reason: "auto_rebase_disabled",
          repo: REPO_B,
          run_id: null,
          work_id: workId.githubPullRequest(REPO_B, 2),
        },
        new Date("2027-01-01T10:01:00.000Z"),
      );
      appendActivity(
        fixture.stateDir,
        {
          event: "auto_merged",
          reason: "auto_merge_ready",
          repo: REPO_A,
          run_id: null,
          sha: SHA_1,
          work_id: workId.githubPullRequest(REPO_A, 3),
        },
        new Date("2027-01-01T10:02:00.000Z"),
      );
    };
    seedSamples();

    const runQuery = async (
      args: readonly string[],
    ): Promise<{
      readonly code: number;
      readonly json: {
        readonly items: readonly { event: string; repo: string }[];
        readonly total: number;
      } | null;
    }> => {
      const io = captureIo({ env: fixture.env });
      const code = await tick(sources)(["activity", ...args], io);
      return {
        code,
        json:
          code === 0
            ? (JSON.parse(io.stdout()) as {
                readonly items: readonly { event: string; repo: string }[];
                readonly total: number;
              })
            : null,
      };
    };

    const byRepo = await runQuery(["--repo", REPO_A, "--json"]);
    expect(byRepo.json?.total).toBe(2);
    expect(byRepo.json?.items.map((item) => item.event)).toEqual([
      "auto_merged",
      "auto_launched",
    ]);

    const byEvent = await runQuery(["--event", "auto_skipped", "--json"]);
    expect(byEvent.json?.items[0]?.repo).toBe(REPO_B);

    const limited = await runQuery(["--limit", "1", "--json"]);
    expect(limited.json?.items).toHaveLength(1);
    expect(limited.json?.items[0]?.event).toBe("auto_merged");

    const badCodes = await Promise.all([
      runQuery(["--event", "bogus", "--json"]),
      runQuery(["--repo", "not-a-repo", "--json"]),
      runQuery(["--limit", "0", "--json"]),
    ]);
    expect(badCodes.map((res) => res.code)).toEqual([2, 2, 2]);
  });
});

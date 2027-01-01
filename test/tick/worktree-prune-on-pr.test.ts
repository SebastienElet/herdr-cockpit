import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
  WorkId,
} from "../../src/contracts.ts";
import type { RunRow, Sources } from "../../src/tick/types.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import type { Database } from "bun:sqlite";
import type { PruneEntry } from "../../src/wt/prune.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { reconcileRun } from "../../src/tick/lifecycle.ts";
import { resolveConfirmedPrs } from "../../src/wt/prune-runner.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { main as wtMain } from "../../src/wt/main.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const SHA_B: Sha =
  parseSha("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") ?? fail("shaB");
const TS_START: Timestamp =
  parseTimestamp("2027-01-01T03:00:00.000Z") ?? fail("tsStart");
const TS_FINISH: Timestamp =
  parseTimestamp("2027-01-01T03:05:00.000Z") ?? fail("tsFinish");
const TS_RECONCILE = new Date("2027-01-01T03:10:00.000Z");
const TS_WITHIN_GRACE = new Date("2027-01-01T03:25:00.000Z");
const TS_AFTER_GRACE = new Date("2027-01-01T03:45:00.000Z");
const TS_FIX_LAUNCH = new Date("2027-01-01T04:00:00.000Z");
const TS_FIX_RECONCILE = new Date("2027-01-01T04:10:00.000Z");
const TS_FIX_AFTER_GRACE = new Date("2027-01-01T04:45:00.000Z");
const PR_NUMBER = 161;
const ISSUE_NUMBER = 61;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const res = await realRunTool(["git", ...args], { cwd, timeoutMs: 10_000 });
  if (res.kind !== "ok") {
    throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(res)}`);
  }
  return res.stdout.trim();
}

async function initRepoWithOrigin(
  base: string,
): Promise<{ readonly cloneDir: string; readonly originDir: string }> {
  const originDir = join(base, "origin.git");
  const cloneDir = join(base, "webapp");
  mkdirSync(originDir, { recursive: true });
  mkdirSync(cloneDir, { recursive: true });
  await git(originDir, ["init", "--bare", "-b", "main"]);
  await git(cloneDir, ["init", "-b", "main"]);
  await git(cloneDir, ["config", "user.email", "probe@example.test"]);
  await git(cloneDir, ["config", "user.name", "Probe"]);
  writeFileSync(join(cloneDir, "README.md"), "hello\n");
  await git(cloneDir, ["add", "README.md"]);
  await git(cloneDir, ["commit", "-m", "init"]);
  await git(cloneDir, ["remote", "add", "origin", originDir]);
  await git(cloneDir, ["push", "-u", "origin", "main"]);
  return {
    cloneDir: realpathSync(cloneDir),
    originDir: realpathSync(originDir),
  };
}

interface EnvFixture {
  readonly base: string;
  readonly cloneDir: string;
  readonly originDir: string;
  readonly coreLock: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly worktreePath: string;
  readonly headSha: Sha;
}

function initFixtureDirs(
  base: string,
  cloneDir: string,
): Readonly<{
  coreLock: string;
  dbPath: string;
  env: Readonly<Record<string, string>>;
  stateDir: string;
}> {
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  const stateDir = join(base, "state", "herdr-cockpit");
  const coreDir = join(base, "state", "herdr-core", "test");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, "test.sock"), "");
  const coreLock = join(coreDir, "core.lock");
  writeFileSync(coreLock, "");
  writeFileSync(
    join(cfgDir, "config.toml"),
    `max_active = 4
[repos."acme/webapp"]
checkout = "${cloneDir}"
forge = "github"
tracker = "github"
public = false
trusted = true
preserve_ignored = [".env.local"]
`,
  );
  return {
    coreLock,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HC_SESSION: "test",
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    stateDir,
  };
}

async function seedActiveTicketWorktree(
  spec: Readonly<{
    branch: string;
    cloneDir: string;
    dbPath: string;
    env: Readonly<Record<string, string>>;
    runId: string;
    terminalId: string;
  }>,
): Promise<string> {
  const issueWorkId = workId.githubIssue(REPO, ISSUE_NUMBER);
  const db = openRegistry(spec.dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_START,
      repo: REPO,
      runId: spec.runId,
      sha: null,
      workId: issueWorkId,
    });
    updateRun(db, {
      now: TS_START,
      runId: spec.runId,
      state: "active",
      terminalId: spec.terminalId,
    });
    const ensured = await ensureWorktree(
      {
        branch: spec.branch,
        checkout: spec.cloneDir,
        kind: "branch",
        repo: REPO,
        workKey: issueWorkId,
      },
      captureIo({ env: spec.env, runTool: gitOnlyRunTool }),
      db,
    );
    if (!ensured.ok) {
      throw new Error(ensured.message);
    }
    return ensured.path;
  } finally {
    db.close();
  }
}

async function commitAndPushFile(
  spec: Readonly<{
    branch: string;
    content: string;
    cwd: string;
    file: string;
    message: string;
    setUpstream?: boolean;
  }>,
): Promise<Sha> {
  writeFileSync(join(spec.cwd, spec.file), spec.content);
  await git(spec.cwd, ["add", spec.file]);
  await git(spec.cwd, ["commit", "-m", spec.message]);
  const pushArgs =
    spec.setUpstream === true
      ? ["push", "-u", "origin", spec.branch]
      : ["push", "origin", spec.branch];
  await git(spec.cwd, pushArgs);
  return parseSha(await git(spec.cwd, ["rev-parse", "HEAD"])) ?? fail("sha");
}

async function setupPushedTicketFixture(
  options: Readonly<{
    branch?: string;
    runId?: string;
    terminalId?: string;
  }> = {},
): Promise<EnvFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-prune-pr-")));
  tempDirs.push(base);
  const { cloneDir, originDir } = await initRepoWithOrigin(base);
  const dirs = initFixtureDirs(base, cloneDir);
  const branch = options.branch ?? `issue-${ISSUE_NUMBER}`;
  const worktreePath = await seedActiveTicketWorktree({
    branch,
    cloneDir,
    dbPath: dirs.dbPath,
    env: dirs.env,
    runId: options.runId ?? "20270101T030000Z-610001",
    terminalId: options.terminalId ?? "t61",
  });
  const headSha = await commitAndPushFile({
    branch,
    content: "initial implementation\n",
    cwd: worktreePath,
    file: "feature.txt",
    message: "implement #61",
    setUpstream: true,
  });
  return { ...dirs, base, cloneDir, headSha, originDir, worktreePath };
}

function writeRunResultFile(
  stateDir: string,
  payload: Readonly<{
    runId: string;
    kind: "ticket" | "fix";
    workId: WorkId;
    branch: string;
    outcome: "pr_opened" | "pushed" | "no_change" | "blocked";
    headSha: Sha | null;
    pr: { readonly number: number; readonly url: string } | null;
    summary: string;
  }>,
): void {
  const runsDir = join(stateDir, "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${payload.runId}.json`),
    JSON.stringify({
      branch: payload.branch,
      finished_at: TS_FINISH,
      head_sha: payload.headSha,
      kind: payload.kind,
      outcome: payload.outcome,
      pr: payload.pr,
      repo: REPO,
      run_id: payload.runId,
      summary: payload.summary,
      v: 1,
      work_id: payload.workId,
    }),
  );
}

function readWorktreeRow(
  dbPath: string,
  worktreePath: string,
): { readonly work_key: string; readonly finished_at: string | null } | null {
  const db = openRegistry(dbPath);
  try {
    return (
      db
        .query<{ work_key: string; finished_at: string | null }, [string]>(
          "SELECT work_key, finished_at FROM worktrees WHERE canonical_path = ?",
        )
        .get(worktreePath) ?? null
    );
  } finally {
    db.close();
  }
}

function readStampFromDb(db: Database, wtPath: string): string | null {
  return (
    db
      .query<{ finished_at: string | null }, [string]>(
        "SELECT finished_at FROM worktrees WHERE canonical_path = ?",
      )
      .get(wtPath)?.finished_at ?? null
  );
}

function readRunState(dbPath: string, runId: string): string | null {
  const db = openRegistry(dbPath);
  try {
    return (
      db
        .query<{ state: string }, [string]>(
          "SELECT state FROM runs WHERE run_id = ?",
        )
        .get(runId)?.state ?? null
    );
  } finally {
    db.close();
  }
}

function seedTicketRow(
  db: Database,
  spec: Readonly<{
    issueNum: number;
    runId: string;
    wtPath: string;
    finishedAt?: Timestamp | null;
  }>,
): RunRow {
  const work = workId.githubIssue(REPO, spec.issueNum);
  const terminalId = `t-${spec.issueNum}`;
  reserveRun(db, {
    kind: "ticket",
    now: TS_START,
    repo: REPO,
    runId: spec.runId,
    sha: null,
    workId: work,
  });
  updateRun(db, {
    now: TS_START,
    runId: spec.runId,
    state: "active",
    terminalId,
  });
  db.query(
    "INSERT INTO worktrees (canonical_path, repo, work_key, branch_or_sha, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    spec.wtPath,
    REPO,
    work,
    `issue-${spec.issueNum}`,
    TS_START,
    spec.finishedAt ?? null,
  );
  return {
    attempt: 1,
    kind: "ticket",
    repo: REPO,
    run_id: spec.runId,
    sha: null,
    started_at: TS_START,
    state: "active",
    terminal_id: terminalId,
    updated_at: TS_START,
    verdict: null,
    work_id: work,
  };
}

function seedFixRow(
  db: Database,
  spec: Readonly<{ prNum: number; runId: string; wtPath: string }>,
): RunRow {
  const work = workId.githubPullRequest(REPO, spec.prNum);
  const terminalId = `tf-${spec.prNum}`;
  reserveRun(db, {
    kind: "fix",
    now: TS_START,
    repo: REPO,
    runId: spec.runId,
    sha: SHA_A,
    workId: work,
  });
  updateRun(db, {
    now: TS_START,
    runId: spec.runId,
    state: "active",
    terminalId,
  });
  db.query(
    "INSERT INTO worktrees (canonical_path, repo, work_key, branch_or_sha, created_at, finished_at) VALUES (?, ?, ?, ?, ?, NULL)",
  ).run(spec.wtPath, REPO, work, `pr-${spec.prNum}`, TS_START);
  return {
    attempt: 1,
    kind: "fix",
    repo: REPO,
    run_id: spec.runId,
    sha: SHA_A,
    started_at: TS_START,
    state: "active",
    terminal_id: terminalId,
    updated_at: TS_START,
    verdict: null,
    work_id: work,
  };
}

function makeOpenPr(
  headSha: Sha,
  branch: string,
  prNumber = PR_NUMBER,
): PullRequestItem {
  return {
    author: "author",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: branch,
    head_sha: headSha,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number: prNumber,
    repo: REPO,
    review_decision: "pending",
    state: "open",
    title: "feat: prune worktrees on PR",
    unresolved_threads: 0,
    updated_at: TS_FINISH,
    url: `https://github.com/${REPO}/pull/${prNumber}`,
    work_id: workId.githubPullRequest(REPO, prNumber),
  };
}

function makeSources(pr: PullRequestItem | null): Sources {
  const emptyReviews: Envelope<PullRequestItem> = {
    complete: true,
    errors: [],
    items: [],
    observed_at: TS_FINISH,
    source: `forge:${REPO}`,
    v: 1,
  };
  const emptyTickets: Envelope<TicketItem> = {
    complete: true,
    errors: [],
    items: [],
    observed_at: TS_FINISH,
    source: `tracker:${REPO}`,
    v: 1,
  };
  return {
    getPullRequest: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: pr === null ? [] : [pr],
        observed_at: TS_FINISH,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () => Promise.resolve(emptyReviews),
    listTickets: () => Promise.resolve(emptyTickets),
  };
}

function makeCloseHcTool(finishedTerminalId?: string): RunTool {
  return (argv, options) => {
    if (argv[0] === "hc" && argv[1] === "ls") {
      const terminals =
        finishedTerminalId === undefined
          ? []
          : [{ address: finishedTerminalId, state: "finished" }];
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ state: "live", status: { state: "done" } }),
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
    return gitOnlyRunTool(argv, options);
  };
}

function makePruneTool(
  spec: Readonly<{
    branch: string;
    headSha: Sha;
    liveTerminals?:
      | readonly {
          readonly address: string;
          readonly cwd: string;
        }[]
      | undefined;
  }>,
): RunTool {
  const terminals = spec.liveTerminals ?? [];
  return (argv, options) => {
    if (argv[0] === "gh" && argv[1] === "api" && argv[2] === "user") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ login: "author" }),
      });
    }
    if (argv[0] === "gh" && argv[1] === "api" && argv[2] === "graphql") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ data: {} }),
      });
    }
    if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          author: { login: "author" },
          baseRefName: "main",
          closedAt: null,
          commits: [{ oid: spec.headSha }],
          headRefName: spec.branch,
          headRefOid: spec.headSha,
          isDraft: false,
          mergeStateStatus: "CLEAN",
          mergeable: "MERGEABLE",
          mergedAt: null,
          number: PR_NUMBER,
          reviewDecision: "",
          reviews: [],
          state: "OPEN",
          statusCheckRollup: [],
          title: "feat: prune worktrees on PR",
          updatedAt: TS_FINISH,
          url: `https://github.com/${REPO}/pull/${PR_NUMBER}`,
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          terminals: terminals.map((term) => ({
            address: term.address,
            cwd: term.cwd,
            state: "live",
          })),
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      const found = terminals.find((term) => term.address === argv[2]);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          cwd: found?.cwd ?? "/tmp",
          foreground: { cwd: found?.cwd ?? "/tmp" },
        }),
      });
    }
    return gitOnlyRunTool(argv, options);
  };
}

function makeLaunchAndCloseHcTool(
  spec: Readonly<{
    launchedAddress: string;
    terminalState: "active" | "finished";
  }>,
): RunTool {
  return (argv, options): Promise<ToolResult> => {
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          space_id: "sp-fix",
          tabs: [{ tab_id: "tab-init" }],
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: spec.launchedAddress }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "ls") {
      const terminals =
        spec.terminalState === "finished"
          ? [{ address: spec.launchedAddress, state: "finished" }]
          : [];
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ state: "finished" }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "kill") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: spec.launchedAddress,
          state: "finished",
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "rm") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: spec.launchedAddress }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "send") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ sent: true }),
      });
    }
    return gitOnlyRunTool(argv, options);
  };
}

async function runCliPrune(
  fixture: EnvFixture,
  options: Readonly<{
    now: Date;
    dryRun: boolean;
    headSha?: Sha;
    branch?: string;
    liveTerminals?:
      | readonly {
          readonly address: string;
          readonly cwd: string;
        }[]
      | undefined;
  }>,
): Promise<readonly PruneEntry[]> {
  let collected: readonly PruneEntry[] = [];
  await withLock(fixture.coreLock, 1, async () => {
    const io = captureIo({
      env: fixture.env,
      now: () => options.now,
      runTool: makePruneTool({
        branch: options.branch ?? `issue-${ISSUE_NUMBER}`,
        headSha: options.headSha ?? fixture.headSha,
        liveTerminals: options.liveTerminals,
      }),
    });
    const args = options.dryRun
      ? ["prune", "--auto", "--dry-run", "--json"]
      : ["prune", "--auto", "--json"];
    expect(await wtMain(args, io)).toBe(0);
    const { items } = JSON.parse(io.stdout()) as {
      readonly items: readonly PruneEntry[];
    };
    collected = items;
  });
  return collected;
}

async function closeTrackedTicketRun(
  fixture: EnvFixture,
  runId: string,
  branch: string,
): Promise<void> {
  const issueWorkId = workId.githubIssue(REPO, ISSUE_NUMBER);
  writeRunResultFile(fixture.stateDir, {
    branch,
    headSha: fixture.headSha,
    kind: "ticket",
    outcome: "pr_opened",
    pr: {
      number: PR_NUMBER,
      url: `https://github.com/${REPO}/pull/${PR_NUMBER}`,
    },
    runId,
    summary: "Opened PR #161",
    workId: issueWorkId,
  });
  const io = captureIo({
    env: fixture.env,
    now: () => TS_RECONCILE,
    runTool: makeCloseHcTool("t61"),
  });
  const pr = makeOpenPr(fixture.headSha, branch);
  expect(await tick(makeSources(pr))(["once", "--json"], io)).toBe(0);
}

async function assertAllPruneSafetyGuards(fixture: EnvFixture): Promise<void> {
  const beforeGrace = await runCliPrune(fixture, {
    dryRun: true,
    now: TS_WITHIN_GRACE,
  });
  expect(beforeGrace[0]?.action).toBe("kept");
  expect(beforeGrace[0]?.reason).toContain("grace");

  writeFileSync(join(fixture.worktreePath, "dirty.txt"), "wip\n");
  const dirty = await runCliPrune(fixture, {
    dryRun: false,
    now: TS_AFTER_GRACE,
  });
  expect(dirty[0]).toMatchObject({
    action: "kept",
    reason: "worktree has uncommitted changes",
  });
  rmSync(join(fixture.worktreePath, "dirty.txt"));

  writeFileSync(join(fixture.worktreePath, "local-only.txt"), "unpushed\n");
  await git(fixture.worktreePath, ["add", "local-only.txt"]);
  await git(fixture.worktreePath, ["commit", "-m", "unpushed commit"]);
  const unpushed = await runCliPrune(fixture, {
    dryRun: false,
    now: TS_AFTER_GRACE,
  });
  expect(unpushed[0]?.action).toBe("kept");
  expect(unpushed[0]?.reason).toContain("unpushed");
  await git(fixture.worktreePath, ["reset", "--hard", "HEAD~1"]);

  const liveTerm = await runCliPrune(fixture, {
    dryRun: false,
    liveTerminals: [{ address: "t-live", cwd: fixture.worktreePath }],
    now: TS_AFTER_GRACE,
  });
  expect(liveTerm[0]).toMatchObject({
    action: "kept",
    reason: "live hc terminal is inside worktree",
  });

  writeFileSync(join(fixture.worktreePath, ".env.local"), "SECRET=1\n");
  const preserved = await runCliPrune(fixture, {
    dryRun: false,
    now: TS_AFTER_GRACE,
  });
  expect(preserved[0]).toMatchObject({
    action: "kept",
    reason: "preserve_ignored file present: .env.local",
  });
  rmSync(join(fixture.worktreePath, ".env.local"));
}

async function pushPeerCommit(
  spec: Readonly<{
    base: string;
    branch: string;
    content: string;
    file: string;
    message: string;
    originDir: string;
  }>,
): Promise<Sha> {
  const peerClone = join(spec.base, "peer");
  await git(spec.base, ["clone", spec.originDir, peerClone]);
  await git(peerClone, ["config", "user.email", "reviewer@example.test"]);
  await git(peerClone, ["config", "user.name", "Reviewer"]);
  await git(peerClone, ["checkout", spec.branch]);
  return commitAndPushFile({
    branch: spec.branch,
    content: spec.content,
    cwd: peerClone,
    file: spec.file,
    message: spec.message,
  });
}

async function launchFollowUpFix(
  fixture: EnvFixture,
  prWorkId: WorkId,
  pr: PullRequestItem,
): Promise<{ readonly run_id: string; readonly worktree: string }> {
  const io = captureIo({
    env: fixture.env,
    now: () => TS_FIX_LAUNCH,
    runTool: makeLaunchAndCloseHcTool({
      launchedAddress: "t-fix-61",
      terminalState: "active",
    }),
  });
  expect(
    await tick(makeSources(pr))(
      ["fix", "--id", prWorkId, "--if-sha", pr.head_sha],
      io,
    ),
  ).toBe(0);
  return JSON.parse(io.stdout()) as {
    readonly run_id: string;
    readonly worktree: string;
  };
}

async function closeAndPruneTicket(
  fixture: EnvFixture,
  runId: string,
  branch: string,
): Promise<void> {
  await closeTrackedTicketRun(fixture, runId, branch);
  const pruned = await runCliPrune(fixture, {
    dryRun: false,
    now: TS_AFTER_GRACE,
  });
  expect(pruned[0]?.action).toBe("removed");
  expect(existsSync(fixture.worktreePath)).toBe(false);
}

describe("prune ticket and fix worktrees once a PR is opened or pushed (#61)", () => {
  test("ticket closure stamps worktrees.finished_at on forge-detected open PR and preserves existing non-null stamps", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "lifecycle-ticket-")));
    tempDirs.push(base);
    const db = openRegistry(join(base, "registry.sqlite"));
    const io = captureIo({
      now: () => TS_RECONCILE,
      runTool: makeCloseHcTool(),
    });
    const existingStamp =
      parseTimestamp("2027-01-01T02:00:00.000Z") ?? fail("existing");
    try {
      const forgeRun = seedTicketRow(db, {
        issueNum: 61,
        runId: "20270101T030000Z-aa0001",
        wtPath: "/tmp/wt/issue-61",
      });
      const decision = await reconcileRun(
        {
          kind: "ticket",
          pr: {
            ci: "pass",
            head_sha: SHA_A,
            number: 161,
            review: "pending",
            state: "open",
            url: `https://github.com/${REPO}/pull/161`,
          },
          run: forgeRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(decision).toEqual({ action: "close" });
      expect(readStampFromDb(db, "/tmp/wt/issue-61")).toBe(
        "2027-01-01T03:10:00.000Z",
      );

      const preservedRun = seedTicketRow(db, {
        finishedAt: existingStamp,
        issueNum: 63,
        runId: "20270101T030000Z-aa0003",
        wtPath: "/tmp/wt/issue-63",
      });
      await reconcileRun(
        {
          kind: "ticket",
          pr: {
            ci: "pass",
            head_sha: SHA_A,
            number: 163,
            review: "pending",
            state: "open",
            url: `https://github.com/${REPO}/pull/163`,
          },
          run: preservedRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(readStampFromDb(db, "/tmp/wt/issue-63")).toBe(existingStamp);
    } finally {
      db.close();
    }
  });

  test("ticket closure stamps worktrees.finished_at on outcome=pr_opened and skips arbitrated blocked runs", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "lifecycle-res-")));
    tempDirs.push(base);
    const db = openRegistry(join(base, "registry.sqlite"));
    const io = captureIo({
      now: () => TS_RECONCILE,
      runTool: makeCloseHcTool(),
    });
    try {
      const resultRun = seedTicketRow(db, {
        issueNum: 62,
        runId: "20270101T030000Z-aa0002",
        wtPath: "/tmp/wt/issue-62",
      });
      writeRunResultFile(base, {
        branch: "issue-62",
        headSha: SHA_A,
        kind: "ticket",
        outcome: "pr_opened",
        pr: { number: 162, url: `https://github.com/${REPO}/pull/162` },
        runId: resultRun.run_id,
        summary: "Opened PR #162",
        workId: resultRun.work_id,
      });
      const resultDecision = await reconcileRun(
        { kind: "ticket", run: resultRun, stateDirectory: base },
        db,
        io,
      );
      expect(resultDecision).toEqual({ action: "close" });
      expect(readStampFromDb(db, "/tmp/wt/issue-62")).toBe(
        "2027-01-01T03:10:00.000Z",
      );

      const blockedRun = seedTicketRow(db, {
        issueNum: 64,
        runId: "20270101T030000Z-aa0004",
        wtPath: "/tmp/wt/issue-64",
      });
      writeRunResultFile(base, {
        branch: "issue-64",
        headSha: null,
        kind: "ticket",
        outcome: "blocked",
        pr: null,
        runId: blockedRun.run_id,
        summary: "Waiting on decision",
        workId: blockedRun.work_id,
      });
      const blockedDecision = await reconcileRun(
        { kind: "ticket", run: blockedRun, stateDirectory: base },
        db,
        io,
      );
      expect(blockedDecision.action).toBe("arbitrate");
      expect(readStampFromDb(db, "/tmp/wt/issue-64")).toBeNull();
    } finally {
      db.close();
    }
  });

  test("fix closure stamps worktrees.finished_at on head_sha advance and outcome=pushed", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "lifecycle-fix-")));
    tempDirs.push(base);
    const db = openRegistry(join(base, "registry.sqlite"));
    const io = captureIo({
      now: () => TS_RECONCILE,
      runTool: makeCloseHcTool(),
    });
    try {
      const shaRun = seedFixRow(db, {
        prNum: 201,
        runId: "20270101T030000Z-bb0001",
        wtPath: "/tmp/wt/pr-201",
      });
      const shaDecision = await reconcileRun(
        {
          kind: "fix",
          pr: {
            ci: "pass",
            head_sha: SHA_B,
            number: 201,
            review: "pending",
            state: "open",
            url: `https://github.com/${REPO}/pull/201`,
          },
          run: shaRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(shaDecision).toEqual({ action: "close" });
      expect(readStampFromDb(db, "/tmp/wt/pr-201")).toBe(
        "2027-01-01T03:10:00.000Z",
      );

      const pushedRun = seedFixRow(db, {
        prNum: 202,
        runId: "20270101T030000Z-bb0002",
        wtPath: "/tmp/wt/pr-202",
      });
      writeRunResultFile(base, {
        branch: "pr-202",
        headSha: SHA_B,
        kind: "fix",
        outcome: "pushed",
        pr: { number: 202, url: `https://github.com/${REPO}/pull/202` },
        runId: pushedRun.run_id,
        summary: "Pushed fix",
        workId: pushedRun.work_id,
      });
      const pushedDecision = await reconcileRun(
        {
          kind: "fix",
          pr: {
            ci: "fail",
            head_sha: SHA_A,
            number: 202,
            review: "changes-needed",
            state: "open",
            url: `https://github.com/${REPO}/pull/202`,
          },
          run: pushedRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(pushedDecision).toEqual({ action: "close" });
      expect(readStampFromDb(db, "/tmp/wt/pr-202")).toBe(
        "2027-01-01T03:10:00.000Z",
      );
    } finally {
      db.close();
    }
  });

  test("fix closure stamps worktrees.finished_at on outcome=no_change and skips Fix sans push", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "lifecycle-fix2-")));
    tempDirs.push(base);
    const db = openRegistry(join(base, "registry.sqlite"));
    const io = captureIo({
      now: () => TS_RECONCILE,
      runTool: makeCloseHcTool(),
    });
    try {
      const noChangeRun = seedFixRow(db, {
        prNum: 203,
        runId: "20270101T030000Z-bb0003",
        wtPath: "/tmp/wt/pr-203",
      });
      writeRunResultFile(base, {
        branch: "pr-203",
        headSha: null,
        kind: "fix",
        outcome: "no_change",
        pr: { number: 203, url: `https://github.com/${REPO}/pull/203` },
        runId: noChangeRun.run_id,
        summary: "Already resolved",
        workId: noChangeRun.work_id,
      });
      const noChangeDecision = await reconcileRun(
        {
          kind: "fix",
          pr: {
            ci: "pass",
            head_sha: SHA_A,
            number: 203,
            review: "pending",
            state: "open",
            url: `https://github.com/${REPO}/pull/203`,
          },
          run: noChangeRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(noChangeDecision).toEqual({ action: "close" });
      expect(readStampFromDb(db, "/tmp/wt/pr-203")).toBe(
        "2027-01-01T03:10:00.000Z",
      );

      const unpushedRun = seedFixRow(db, {
        prNum: 204,
        runId: "20270101T030000Z-bb0004",
        wtPath: "/tmp/wt/pr-204",
      });
      const unpushedDecision = await reconcileRun(
        {
          kind: "fix",
          pr: {
            ci: "fail",
            head_sha: SHA_A,
            number: 204,
            review: "changes-needed",
            state: "open",
            url: `https://github.com/${REPO}/pull/204`,
          },
          run: unpushedRun,
          stateDirectory: base,
        },
        db,
        io,
      );
      expect(unpushedDecision.action).toBe("arbitrate");
      expect(readStampFromDb(db, "/tmp/wt/pr-204")).toBeNull();
    } finally {
      db.close();
    }
  });

  test("wt prune --auto and --dry-run remove stamped open-PR ticket worktree after grace while keeping safety guards", async () => {
    const runId = "20270101T030000Z-610001";
    const branch = `issue-${ISSUE_NUMBER}`;
    const issueWorkId = workId.githubIssue(REPO, ISSUE_NUMBER);
    const fixture = await setupPushedTicketFixture({ branch, runId });

    await closeTrackedTicketRun(fixture, runId, branch);
    expect(readRunState(fixture.dbPath, runId)).toBe("closed");
    expect(readWorktreeRow(fixture.dbPath, fixture.worktreePath)).toEqual({
      finished_at: "2027-01-01T03:10:00.000Z",
      work_key: issueWorkId,
    });

    await assertAllPruneSafetyGuards(fixture);

    const dryEligible = await runCliPrune(fixture, {
      dryRun: true,
      now: TS_AFTER_GRACE,
    });
    expect(dryEligible).toEqual([
      {
        action: "would_remove",
        caches_cleaned: [],
        path: fixture.worktreePath,
        reason: "eligible for automatic prune",
        repo: REPO,
        work_key: issueWorkId,
      },
    ]);
    expect(existsSync(fixture.worktreePath)).toBe(true);

    const pruned = await runCliPrune(fixture, {
      dryRun: false,
      now: TS_AFTER_GRACE,
    });
    expect(pruned).toEqual([
      {
        action: "removed",
        caches_cleaned: [],
        path: fixture.worktreePath,
        reason: "pruned",
        repo: REPO,
        work_key: issueWorkId,
      },
    ]);
    expect(existsSync(fixture.worktreePath)).toBe(false);
    expect(readWorktreeRow(fixture.dbPath, fixture.worktreePath)).toBeNull();
  });

  test("follow-up fix run after worktree prune recreates the worktree at the latest remote PR commit and prunes again after clean fix closure", async () => {
    const branch = `issue-${ISSUE_NUMBER}`;
    const prWorkId = workId.githubPullRequest(REPO, PR_NUMBER);
    const fixture = await setupPushedTicketFixture({
      branch,
      runId: "20270101T030000Z-610010",
    });

    await closeAndPruneTicket(fixture, "20270101T030000Z-610010", branch);

    const remoteAdvancedSha = await pushPeerCommit({
      base: fixture.base,
      branch,
      content: "applied on github\n",
      file: "suggestion.txt",
      message: "apply reviewer suggestion",
      originDir: fixture.originDir,
    });

    const launched = await launchFollowUpFix(
      fixture,
      prWorkId,
      makeOpenPr(remoteAdvancedSha, branch),
    );
    expect(launched.worktree).toBe(fixture.worktreePath);
    expect(await git(fixture.worktreePath, ["branch", "--show-current"])).toBe(
      branch,
    );
    expect(await git(fixture.worktreePath, ["rev-parse", "HEAD"])).toBe(
      remoteAdvancedSha,
    );
    expect(readWorktreeRow(fixture.dbPath, fixture.worktreePath)).toEqual({
      finished_at: null,
      work_key: prWorkId,
    });

    const fixedSha = await commitAndPushFile({
      branch,
      content: "fixed review\n",
      cwd: fixture.worktreePath,
      file: "fix.txt",
      message: "address review",
    });
    expect(
      await tick(makeSources(makeOpenPr(fixedSha, branch)))(
        ["once", "--json"],
        captureIo({
          env: fixture.env,
          now: () => TS_FIX_RECONCILE,
          runTool: makeLaunchAndCloseHcTool({
            launchedAddress: "t-fix-61",
            terminalState: "finished",
          }),
        }),
      ),
    ).toBe(0);
    expect(readRunState(fixture.dbPath, launched.run_id)).toBe("closed");
    expect(readWorktreeRow(fixture.dbPath, fixture.worktreePath)).toEqual({
      finished_at: "2027-01-01T04:10:00.000Z",
      work_key: prWorkId,
    });

    const secondPrune = await runCliPrune(fixture, {
      branch,
      dryRun: false,
      headSha: fixedSha,
      now: TS_FIX_AFTER_GRACE,
    });
    expect(secondPrune[0]?.action).toBe("removed");
    expect(existsSync(fixture.worktreePath)).toBe(false);
  });

  test("recreating a branch worktree preserves unpushed local commits on an existing diverged local branch", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-diverge-")));
    tempDirs.push(base);
    const { cloneDir, originDir } = await initRepoWithOrigin(base);
    const env = { HOME: base, XDG_CONFIG_HOME: join(base, "cfg") };

    await git(cloneDir, ["checkout", "-b", "feat/diverged"]);
    await commitAndPushFile({
      branch: "feat/diverged",
      content: "base\n",
      cwd: cloneDir,
      file: "base.txt",
      message: "base commit",
      setUpstream: true,
    });
    writeFileSync(join(cloneDir, "local.txt"), "local unpushed\n");
    await git(cloneDir, ["add", "local.txt"]);
    await git(cloneDir, ["commit", "-m", "local unpushed commit"]);
    const localSha = await git(cloneDir, ["rev-parse", "HEAD"]);
    await git(cloneDir, ["checkout", "main"]);

    await pushPeerCommit({
      base,
      branch: "feat/diverged",
      content: "remote commit\n",
      file: "remote.txt",
      message: "remote diverged commit",
      originDir,
    });

    const ensured = await ensureWorktree(
      {
        branch: "feat/diverged",
        checkout: cloneDir,
        kind: "branch",
        repo: REPO,
      },
      captureIo({ env, runTool: gitOnlyRunTool }),
    );
    expect(ensured.ok).toBe(true);
    if (ensured.ok) {
      expect(await git(ensured.path, ["rev-parse", "HEAD"])).toBe(localSha);
    }
  });

  test("resolveConfirmedPrs exposes open PR head_sha for already-stamped worktrees without stamping unstamped open PRs", async () => {
    const fixture = await setupPushedTicketFixture({
      branch: "issue-61",
      runId: "20270101T030000Z-610020",
    });
    const prWorkId = workId.githubPullRequest(REPO, PR_NUMBER);
    const db = openRegistry(fixture.dbPath);
    const openPr = makeOpenPr(fixture.headSha, "issue-61");
    const repoConfig = {
      auto_merge: false,
      auto_rebase: false,
      auto_review: false,
      auto_tickets: true,
      checkout: fixture.cloneDir,
      forge: "github" as const,
      max_active: 2,
      preserve_ignored: [] as readonly string[],
      public: false,
      tracker: "github" as const,
      trusted: true,
    };
    const getPr = (): Promise<Envelope<PullRequestItem>> =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [openPr],
        observed_at: TS_FINISH,
        source: `forge:${REPO}`,
        v: 1,
      });
    try {
      db.query(
        "UPDATE worktrees SET work_key = ?, finished_at = NULL WHERE canonical_path = ?",
      ).run(prWorkId, fixture.worktreePath);
      const beforeStamp = await resolveConfirmedPrs(
        {
          config: repoConfig,
          database: db,
          dryRun: false,
          getPullRequest: getPr,
          repo: REPO,
          stateDirectory: fixture.stateDir,
        },
        captureIo({ env: fixture.env, now: () => TS_RECONCILE }),
      );
      expect(beforeStamp.has(fixture.worktreePath)).toBe(false);
      expect(
        readWorktreeRow(fixture.dbPath, fixture.worktreePath)?.finished_at,
      ).toBeNull();

      db.query(
        "UPDATE worktrees SET finished_at = ? WHERE canonical_path = ?",
      ).run("2027-01-01T03:10:00.000Z", fixture.worktreePath);
      const afterStamp = await resolveConfirmedPrs(
        {
          config: repoConfig,
          database: db,
          dryRun: false,
          getPullRequest: getPr,
          repo: REPO,
          stateDirectory: fixture.stateDir,
        },
        captureIo({ env: fixture.env, now: () => TS_AFTER_GRACE }),
      );
      expect(afterStamp.get(fixture.worktreePath)).toEqual({
        finishedAt:
          parseTimestamp("2027-01-01T03:10:00.000Z") ?? fail("stamped"),
        headSha: fixture.headSha,
      });
    } finally {
      db.close();
    }
  });
});

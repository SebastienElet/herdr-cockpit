import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
import { parseWatchFlags, runWatch } from "../../src/tick/watch.ts";
import { Database } from "bun:sqlite";
import type { RunTool } from "../../src/process.ts";
import { corePidAlive } from "../../src/tick/core-socket.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { listPruneFailures } from "../../src/wt/prune-store.ts";
import { openRegistry } from "../../src/registry.ts";
import { pruneRepoWorktrees } from "../../src/wt/prune.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { main as wtMain } from "../../src/wt/main.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const BROKEN_REPO: Repo = parseRepo("acme/broken") ?? fail("broken repo");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");

async function gitSync(cwd: string, args: readonly string[]): Promise<string> {
  const res = await realRunTool(["git", ...args], { cwd, timeoutMs: 10_000 });
  if (res.kind !== "ok") {
    throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(res)}`);
  }
  return res.stdout.trim();
}

async function initBaseRepo(base: string): Promise<string> {
  const repoDir = join(base, "webapp");
  mkdirSync(repoDir, { recursive: true });
  await gitSync(repoDir, ["init", "-b", "main"]);
  await gitSync(repoDir, ["config", "user.email", "p@example.test"]);
  await gitSync(repoDir, ["config", "user.name", "P"]);
  writeFileSync(join(repoDir, ".gitignore"), "node_modules/\n.env.local\n");
  mkdirSync(join(repoDir, "dist"), { recursive: true });
  writeFileSync(join(repoDir, "dist", "tracked.js"), "export const v = 1;\n");
  await gitSync(repoDir, ["add", ".gitignore", "dist/tracked.js"]);
  await gitSync(repoDir, ["commit", "-m", "init"]);
  return repoDir;
}

async function seedRepoWithWorktree(branch: string): Promise<{
  readonly base: string;
  readonly repoDir: string;
  readonly wtPath: string;
  readonly wtSha: string;
  readonly dbPath: string;
  readonly coreLock: string;
  readonly env: Readonly<Record<string, string>>;
}> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-prune-")));
  const repoDir = await initBaseRepo(base);
  const env = {
    HC_SESSION: "test",
    HOME: base,
    XDG_CONFIG_HOME: join(base, "cfg"),
    XDG_STATE_HOME: join(base, "state"),
  };
  const coreDir = join(base, "state", "herdr-core", "test");
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, "test.sock"), "");
  const coreLock = join(coreDir, "core.lock");
  writeFileSync(coreLock, "");
  const dbPath = join(base, "state", "herdr-cockpit", "registry.sqlite");
  const db = openRegistry(dbPath);
  const ensured = await ensureWorktree(
    {
      branch,
      checkout: repoDir,
      kind: "branch",
      repo: REPO,
      workKey: workId.githubIssue(REPO, 42),
    },
    captureIo({ env, runTool: gitOnlyRunTool }),
    db,
  );
  if (!ensured.ok) {
    db.close();
    throw new Error(ensured.message);
  }
  const wtSha = await commitFeature(ensured.path);
  db.query("UPDATE worktrees SET finished_at = ? WHERE canonical_path = ?").run(
    "2026-12-31T20:00:00.000Z",
    ensured.path,
  );
  db.close();
  return { base, coreLock, dbPath, env, repoDir, wtPath: ensured.path, wtSha };
}

async function commitFeature(wtPath: string): Promise<string> {
  writeFileSync(join(wtPath, "feature.txt"), "work\n");
  await gitSync(wtPath, ["add", "feature.txt"]);
  await gitSync(wtPath, ["commit", "-m", "feat commit"]);
  return gitSync(wtPath, ["rev-parse", "HEAD"]);
}

function makeHcTool(
  terminals: readonly {
    readonly address: string;
    readonly cwd: string;
    readonly fgCwd?: string;
    readonly getFails?: boolean;
  }[],
): RunTool {
  return (argv, options) => {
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
      if (found?.getFails === true) {
        return Promise.resolve({ kind: "timeout" });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          cwd: found?.cwd ?? "/tmp",
          foreground: { cwd: found?.fgCwd ?? found?.cwd ?? "/tmp" },
        }),
      });
    }
    return gitOnlyRunTool(argv, options);
  };
}

function makeMergedPr(repo: Repo, number: number, sha: Sha): PullRequestItem {
  return {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_sha: sha,
    is_draft: false,
    mergeable: "unknown",
    my_review: null,
    number,
    repo,
    review_decision: "approved",
    state: "merged",
    title: `Merged PR #${number}`,
    unresolved_threads: 0,
    updated_at: TS_1,
    url: `https://github.com/${repo}/pull/${number}`,
    work_id: workId.githubPullRequest(repo, number),
  };
}

function recordClosedTicketRun(
  dbPath: string,
  stateHome: string,
  spec: Readonly<{ issue: number; prNumber: number; repo: Repo; sha: string }>,
): void {
  const runsDir = join(stateHome, "herdr-cockpit", "runs");
  mkdirSync(runsDir, { recursive: true });
  const runId = `run-issue-${spec.issue}`;
  const key = workId.githubIssue(spec.repo, spec.issue);
  const db = openRegistry(dbPath);
  try {
    db.query(
      "INSERT INTO runs (work_key, attempt, kind, repo, sha, run_id, terminal_id, state, verdict, started_at, updated_at) VALUES (?, 1, 'ticket', ?, NULL, ?, NULL, 'closed', NULL, ?, ?)",
    ).run(key, spec.repo, runId, TS_1, TS_1);
  } finally {
    db.close();
  }
  writeFileSync(
    join(runsDir, `${runId}.json`),
    JSON.stringify({
      branch: `issue-${spec.issue}`,
      finished_at: TS_1,
      head_sha: spec.sha,
      kind: "ticket",
      outcome: "pr_opened",
      pr: {
        number: spec.prNumber,
        url: `https://github.com/${spec.repo}/pull/${spec.prNumber}`,
      },
      repo: spec.repo,
      run_id: runId,
      summary: "done",
      v: 1,
      work_id: key,
    }),
  );
}

async function seedProtectedWorktrees(
  dbPath: string,
  repoDir: string,
  env: Readonly<Record<string, string>>,
): Promise<{
  readonly paths: Readonly<Record<number, string>>;
  readonly shas: ReadonlyMap<number, string>;
}> {
  const specs = [
    { branch: "feat/keep-ignored", issue: 43 },
    { branch: "feat/keep-dirty", issue: 44 },
    { branch: "feat/keep-submod", issue: 45 },
    { branch: "feat/keep-live-term", issue: 46 },
  ] as const;
  const paths: Record<number, string> = {};
  const shas = new Map<number, string>();
  const db = openRegistry(dbPath);
  const ioInit = captureIo({ env, runTool: gitOnlyRunTool });
  try {
    for (const spec of specs) {
      const ensured = await ensureWorktree(
        {
          branch: spec.branch,
          checkout: repoDir,
          kind: "branch",
          repo: REPO,
          workKey: workId.githubIssue(REPO, spec.issue),
        },
        ioInit,
        db,
      );
      if (!ensured.ok) {
        throw new Error(ensured.message);
      }
      const sha = await commitFeature(ensured.path);
      db.query(
        "UPDATE worktrees SET created_at = ?, finished_at = ? WHERE canonical_path = ?",
      ).run(
        `2026-12-31T19:00:0${spec.issue - 40}.000Z`,
        "2026-12-31T20:00:00.000Z",
        ensured.path,
      );
      paths[spec.issue] = ensured.path;
      shas.set(spec.issue, sha);
    }
  } finally {
    db.close();
  }
  writeFileSync(join(paths[43] ?? "", ".env.local"), "SECRET=1\n");
  writeFileSync(join(paths[44] ?? "", "untracked.txt"), "dirty\n");
  writeFileSync(join(paths[45] ?? "", ".gitmodules"), "[submodule]\n");
  return { paths, shas };
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await Bun.sleep(10);
  }
}

async function seedBrokenRepo(
  home: string,
  dbPath: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const brokenRepoDir = join(home, "broken");
  mkdirSync(brokenRepoDir, { recursive: true });
  await gitSync(brokenRepoDir, ["init", "-b", "main"]);
  await gitSync(brokenRepoDir, ["config", "user.email", "p@example.test"]);
  await gitSync(brokenRepoDir, ["config", "user.name", "P"]);
  writeFileSync(join(brokenRepoDir, "README.md"), "broken\n");
  await gitSync(brokenRepoDir, ["add", "README.md"]);
  await gitSync(brokenRepoDir, ["commit", "-m", "init"]);
  const db = openRegistry(dbPath);
  try {
    const brokenWt = await ensureWorktree(
      {
        branch: "feat/boom",
        checkout: brokenRepoDir,
        kind: "branch",
        repo: BROKEN_REPO,
        workKey: workId.githubPullRequest(BROKEN_REPO, 99),
      },
      captureIo({ env, runTool: gitOnlyRunTool }),
      db,
    );
    if (!brokenWt.ok) {
      throw new Error(brokenWt.message);
    }
    db.query(
      "UPDATE worktrees SET finished_at = ? WHERE canonical_path = ?",
    ).run("2026-12-31T20:00:00.000Z", brokenWt.path);
  } finally {
    db.close();
  }
  return brokenRepoDir;
}

function makeMergedPrSources(
  prShas: ReadonlyMap<number, Sha>,
  onPullRequest: (number: number) => void,
): Sources {
  const sources: Sources = {
    getPullRequest: ({ number }) => {
      onPullRequest(number);
      const sha = prShas.get(number) ?? fail(`missing sha for pr ${number}`);
      return Promise.resolve({
        complete: true,
        errors: [],
        items: [makeMergedPr(REPO, number, sha)],
        observed_at: TS_1,
        source: `forge:${REPO}`,
        v: 1,
      });
    },
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_1,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_1,
        source: `tracker:${REPO}`,
        v: 1,
      }),
  };
  return sources;
}

function writeWatchConfig(
  configHome: string,
  repoDir: string,
  extra = "",
): void {
  const cfgDir = join(configHome, "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = true\n[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n${extra}`,
  );
}

interface PruneEnvelope {
  readonly items: readonly {
    readonly action: string;
    readonly reason: string;
    readonly work_key: string;
  }[];
}

function parsePruneItems(stdout: string): PruneEnvelope["items"] {
  return (JSON.parse(stdout) as PruneEnvelope).items;
}

function readWorktreeFinishedAt(dbPath: string, wtPath: string): string | null {
  const checkDb = openRegistry(dbPath);
  try {
    return (
      checkDb
        .query<{ finished_at: string | null }, [string]>(
          "SELECT finished_at FROM worktrees WHERE canonical_path = ?",
        )
        .get(wtPath)?.finished_at ?? null
    );
  } finally {
    checkDb.close();
  }
}

async function seedTrackedTicketPr(
  input: Readonly<{
    branch: string;
    runId: string;
    prNumber: number;
  }>,
): Promise<{
  readonly coreLock: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly wtPath: string;
  readonly wtSha: string;
  readonly workKey: ReturnType<typeof workId.githubIssue>;
}> {
  const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
    await seedRepoWithWorktree(input.branch);
  const workKey = workId.githubIssue(REPO, 42);
  const db = openRegistry(dbPath);
  db.query(
    "UPDATE worktrees SET finished_at = NULL WHERE canonical_path = ?",
  ).run(wtPath);
  db.query(
    "INSERT INTO runs (work_key, attempt, kind, repo, sha, run_id, terminal_id, state, verdict, started_at, updated_at) VALUES (?, 1, 'ticket', ?, NULL, ?, NULL, 'closed', NULL, ?, ?)",
  ).run(workKey, REPO, input.runId, TS_1, TS_1);
  db.close();

  const runsDir = join(env.XDG_STATE_HOME ?? "", "herdr-cockpit", "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${input.runId}.json`),
    JSON.stringify({
      branch: input.branch,
      finished_at: "2026-12-31T20:10:00.000Z",
      head_sha: wtSha,
      kind: "ticket",
      outcome: "pr_opened",
      pr: {
        number: input.prNumber,
        url: `https://github.com/acme/webapp/pull/${input.prNumber}`,
      },
      repo: REPO,
      run_id: input.runId,
      summary: "Opened PR",
      v: 1,
      work_id: workKey,
    }),
  );
  const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
  );
  return { coreLock, dbPath, env, workKey, wtPath, wtSha };
}

function makeGhPrTool(
  spec: Readonly<{
    branch: string;
    prNumber: number;
    wtSha: string;
    payload: Readonly<Record<string, unknown>>;
  }>,
): RunTool {
  const hcTool = makeHcTool([]);
  return (argv, options) => {
    if (argv[0] === "gh" && argv[1] === "api" && argv[2] === "user") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ login: "fixture-me" }),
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
          author: { login: "fixture-me" },
          headRefName: spec.branch,
          headRefOid: spec.wtSha,
          isDraft: false,
          number: spec.prNumber,
          reviewDecision: "APPROVED",
          reviews: [],
          statusCheckRollup: [],
          title: "Ticket PR",
          updatedAt: "2026-12-31T22:20:00Z",
          url: `https://github.com/acme/webapp/pull/${spec.prNumber}`,
          ...spec.payload,
        }),
      });
    }
    return hcTool(argv, options);
  };
}

function emptyEnvelope<Item>(source: string): Promise<Envelope<Item>> {
  return Promise.resolve({
    complete: true,
    errors: [],
    items: [],
    observed_at: TS_1,
    source,
    v: 1,
  });
}

function setupTickHarness(
  base: string,
  repoDir: string,
): {
  readonly statePath: string;
  readonly tickTool: ReturnType<typeof tick>;
} {
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
  );
  return {
    statePath: join(base, "state", "herdr-cockpit", "state.json"),
    tickTool: tick({
      getPullRequest: () => emptyEnvelope(`forge:${REPO}`),
      listReviews: () => emptyEnvelope(`forge:${REPO}`),
      listTickets: () => emptyEnvelope(`tracker:${REPO}`),
    }),
  };
}

function makeFailingRemoveTool(stderr: string): RunTool {
  return (argv, options) => {
    if (argv[0] === "git" && argv[1] === "worktree" && argv[2] === "remove") {
      return Promise.resolve({ code: 128, kind: "failed", stderr, stdout: "" });
    }
    return makeHcTool([])(argv, options);
  };
}

async function runTickState(
  input: Readonly<{
    tickTool: ReturnType<typeof tick>;
    statePath: string;
    env: Readonly<Record<string, string>>;
    readOnly?: boolean;
  }>,
): Promise<State> {
  const args =
    input.readOnly === true
      ? ["once", "--read-only", "--json"]
      : ["once", "--json"];
  expect(
    await input.tickTool(
      args,
      captureIo({ env: input.env, runTool: makeHcTool([]) }),
    ),
  ).toBe(0);
  return stateSchema.parse(JSON.parse(await Bun.file(input.statePath).text()));
}

async function runPruneOnce(
  input: Readonly<{
    checkout: string;
    coreLock: string;
    dbPath: string;
    dryRun?: boolean;
    env: Readonly<Record<string, string>>;
    runTool: RunTool;
    wtSha: string;
  }>,
): Promise<Awaited<ReturnType<typeof pruneRepoWorktrees>>> {
  const db = openRegistry(input.dbPath);
  try {
    return await withLock(input.coreLock, 1, () =>
      pruneRepoWorktrees(
        {
          checkout: input.checkout,
          database: db,
          dryRun: input.dryRun ?? false,
          io: captureIo({ env: input.env, runTool: input.runTool }),
          preserveIgnored: [".env.local"],
          repo: REPO,
        },
        new Map([
          [
            workId.githubIssue(REPO, 42),
            { finishedAt: TS_1, headSha: input.wtSha },
          ],
        ]),
      ),
    );
  } finally {
    db.close();
  }
}
describe("corePidAlive (core.lock flock)", () => {
  test("returns false on orphan socket without locked core.lock and true while core.lock is held", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "core-lock-")));
    const coreDir = join(base, "herdr-core", "probe");
    mkdirSync(coreDir, { recursive: true });
    writeFileSync(join(coreDir, "probe.sock"), "");
    const lockPath = join(coreDir, "core.lock");
    writeFileSync(lockPath, "");
    const env = { HC_SESSION: "probe", XDG_STATE_HOME: base };
    expect(corePidAlive(env)).toBe(false);
    await withLock(lockPath, 1, () => {
      expect(corePidAlive(env)).toBe(true);
    });
    expect(corePidAlive(env)).toBe(false);
  });
});

describe("wt prune --auto (real git)", () => {
  test("cleans only gitignored caches (never tracked dist/), removes squash-merged worktree without --force", async () => {
    const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/squash");
    mkdirSync(join(wtPath, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(wtPath, "node_modules", "pkg", "index.js"), "1");

    const db = openRegistry(dbPath);
    try {
      await withLock(coreLock, 1, async () => {
        const confirmed = new Map([
          [workId.githubIssue(REPO, 42), { finishedAt: TS_1, headSha: wtSha }],
        ]);
        const io = captureIo({ env, runTool: makeHcTool([]) });
        const dry = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: true,
            io,
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          confirmed,
        );
        expect(dry[0]).toMatchObject({
          action: "would_remove",
          caches_cleaned: ["node_modules"],
        });
        expect(existsSync(join(wtPath, "dist", "tracked.js"))).toBe(true);

        const live = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: false,
            io,
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          confirmed,
        );
        expect(live[0]).toMatchObject({
          action: "removed",
          caches_cleaned: ["node_modules"],
        });
        expect(existsSync(wtPath)).toBe(false);
      });
    } finally {
      db.close();
    }
  });

  test("keeps worktree on unpushed commit, live terminal, hc get failure (fail-closed), or preserve_ignored", async () => {
    const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/protected");
    const db = openRegistry(dbPath);
    const confirmed = new Map([
      [workId.githubIssue(REPO, 42), { finishedAt: TS_1, headSha: wtSha }],
    ]);
    try {
      await withLock(coreLock, 1, async () => {
        const unpushed = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: false,
            io: captureIo({ env, runTool: makeHcTool([]) }),
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          new Map(),
        );
        expect(unpushed[0]?.reason).toContain("unpushed");

        const hcErr = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: false,
            io: captureIo({
              env,
              runTool: makeHcTool([
                { address: "t6", cwd: "/tmp", getFails: true },
              ]),
            }),
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          confirmed,
        );
        expect(hcErr[0]?.action).toBe("kept");
        expect(hcErr[0]?.reason).toContain("hc get t6 failed");

        const withLiveTerm = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: false,
            io: captureIo({
              env,
              runTool: makeHcTool([
                { address: "t5", cwd: "/tmp", fgCwd: wtPath },
              ]),
            }),
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          confirmed,
        );
        expect(withLiveTerm[0]).toMatchObject({
          action: "kept",
          reason: "live hc terminal is inside worktree",
        });

        writeFileSync(join(wtPath, ".env.local"), "SECRET=1\n");
        const withPreserved = await pruneRepoWorktrees(
          {
            checkout: repoDir,
            database: db,
            dryRun: false,
            io: captureIo({ env, runTool: makeHcTool([]) }),
            preserveIgnored: [".env.local"],
            repo: REPO,
          },
          confirmed,
        );
        expect(withPreserved[0]).toMatchObject({
          action: "kept",
          reason: "preserve_ignored file present: .env.local",
        });
      });
    } finally {
      db.close();
    }
  });

  test("wt prune --auto --dry-run --json runs through CLI without removing worktrees", async () => {
    const { coreLock, env, repoDir, wtPath } =
      await seedRepoWithWorktree("feat/cli-dry");
    const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );
    await withLock(coreLock, 1, async () => {
      const io = captureIo({ env, runTool: makeHcTool([]) });
      const code = await wtMain(["prune", "--auto", "--dry-run", "--json"], io);
      expect(code).toBe(0);
    });
    expect(existsSync(wtPath)).toBe(true);
  });

  test("wt prune --auto --dry-run exposes merged/closed ticket worktrees before finished_at, enforces grace and stays strictly read-only", async () => {
    const { coreLock, dbPath, env, workKey, wtPath, wtSha } =
      await seedTrackedTicketPr({
        branch: "issue-42",
        prNumber: 1099,
        runId: "20261231T200000Z-aaaa42",
      });
    const runPrune = async (
      args: readonly string[],
      atIso: string,
      payload: Readonly<Record<string, unknown>>,
    ): Promise<PruneEnvelope["items"]> => {
      const io = captureIo({
        env,
        now: () => new Date(atIso),
        runTool: makeGhPrTool({
          branch: "issue-42",
          payload,
          prNumber: 1099,
          wtSha,
        }),
      });
      expect(await wtMain(args, io)).toBe(0);
      return parsePruneItems(io.stdout());
    };
    const mergedPayload = {
      closedAt: "2026-12-31T22:20:00Z",
      mergedAt: "2026-12-31T22:20:00Z",
      state: "MERGED",
    };

    await withLock(coreLock, 1, async () => {
      const openItems = await runPrune(
        ["prune", "--auto", "--dry-run", "--json"],
        "2026-12-31T22:30:00Z",
        { closedAt: null, mergedAt: null, state: "OPEN" },
      );
      expect(openItems).toEqual([]);
      expect(readWorktreeFinishedAt(dbPath, wtPath)).toBeNull();

      const recentItems = await runPrune(
        ["prune", "--auto", "--dry-run", "--json"],
        "2026-12-31T22:30:00Z",
        mergedPayload,
      );
      expect(recentItems).toMatchObject([
        { action: "kept", work_key: workKey },
      ]);
      expect(recentItems[0]?.reason).toContain("grace");
      expect(readWorktreeFinishedAt(dbPath, wtPath)).toBeNull();

      const dryItems = await runPrune(
        ["prune", "--auto", "--dry-run", "--json"],
        "2026-12-31T23:00:00Z",
        mergedPayload,
      );
      expect(dryItems).toMatchObject([
        { action: "would_remove", work_key: workKey },
      ]);
      expect(readWorktreeFinishedAt(dbPath, wtPath)).toBeNull();
      expect(existsSync(wtPath)).toBe(true);

      const liveItems = await runPrune(
        ["prune", "--auto", "--json"],
        "2026-12-31T23:00:00Z",
        mergedPayload,
      );
      expect(liveItems).toMatchObject([
        { action: "removed", work_key: workKey },
      ]);
      expect(existsSync(wtPath)).toBe(false);
    });
  });

  test("wt prune --auto --dry-run does not create registry.sqlite when absent", async () => {
    const emptyBase = realpathSync(
      mkdtempSync(join(tmpdir(), "wt-dry-empty-")),
    );
    const emptyRepo = await initBaseRepo(emptyBase);
    const emptyEnv = {
      HOME: emptyBase,
      XDG_CONFIG_HOME: join(emptyBase, "cfg"),
      XDG_STATE_HOME: join(emptyBase, "state"),
    };
    mkdirSync(join(emptyBase, "cfg", "herdr-cockpit"), { recursive: true });
    writeFileSync(
      join(emptyBase, "cfg", "herdr-cockpit", "config.toml"),
      `[repos."acme/webapp"]\ncheckout = "${emptyRepo}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );
    const emptyIo = captureIo({ env: emptyEnv, runTool: makeHcTool([]) });
    expect(
      await wtMain(["prune", "--auto", "--dry-run", "--json"], emptyIo),
    ).toBe(0);
    expect(parsePruneItems(emptyIo.stdout())).toEqual([]);
    expect(
      existsSync(join(emptyBase, "state", "herdr-cockpit", "registry.sqlite")),
    ).toBe(false);
  });

  test("wt prune --auto falls back to observation timestamp for closed PR without closedAt and honors grace", async () => {
    const { coreLock, env, workKey, wtPath, wtSha } = await seedTrackedTicketPr(
      {
        branch: "issue-43",
        prNumber: 1100,
        runId: "20261231T200000Z-aaaa43",
      },
    );
    const closedTool = makeGhPrTool({
      branch: "issue-43",
      payload: { closedAt: null, mergedAt: null, state: "CLOSED" },
      prNumber: 1100,
      wtSha,
    });
    const runAt = async (
      args: readonly string[],
      atIso: string,
    ): Promise<PruneEnvelope["items"]> => {
      const io = captureIo({
        env,
        now: () => new Date(atIso),
        runTool: closedTool,
      });
      expect(await wtMain(args, io)).toBe(0);
      return parsePruneItems(io.stdout());
    };

    await withLock(coreLock, 1, async () => {
      expect(
        await runAt(
          ["prune", "--auto", "--dry-run", "--json"],
          "2026-12-31T22:30:00Z",
        ),
      ).toMatchObject([
        {
          action: "kept",
          reason: "grace period not elapsed (30m remaining)",
          work_key: workKey,
        },
      ]);
      expect(
        await runAt(["prune", "--auto", "--json"], "2026-12-31T22:30:00Z"),
      ).toMatchObject([
        {
          action: "kept",
          reason: "grace period not elapsed (30m remaining)",
          work_key: workKey,
        },
      ]);
      expect(existsSync(wtPath)).toBe(true);
      expect(
        await runAt(["prune", "--auto", "--json"], "2026-12-31T23:05:00Z"),
      ).toMatchObject([{ action: "removed", work_key: workKey }]);
      expect(existsSync(wtPath)).toBe(false);
    });
  });

  test("surfaces wt prune --auto failures in state.json:interventions with stable fingerprint and clears after removal", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/prune-fail");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    const failed = await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool(
        "fatal: worktree remove failed: permission denied",
      ),
      wtSha,
    });
    expect(failed[0]).toMatchObject({
      action: "failed",
      reason: "fatal: worktree remove failed: permission denied",
    });

    const state1 = await runTickState({ env, statePath, tickTool });
    expect(state1.interventions).toHaveLength(1);
    const [first] = state1.interventions;
    expect(first).toMatchObject({
      category: "human_action",
      origin: "agent",
      repo: REPO,
      terminal_id: null,
    });
    expect(first?.title).toContain("feat-prune-fail");
    expect(first?.body).toContain(wtPath);
    expect(first?.body).toContain("permission denied");

    const state2 = await runTickState({ env, statePath, tickTool });
    expect(state2.interventions).toHaveLength(1);
    expect(state2.interventions[0]?.fingerprint).toBe(first?.fingerprint);

    const removed = await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeHcTool([]),
      wtSha,
    });
    expect(removed[0]).toMatchObject({ action: "removed" });

    const state3 = await runTickState({ env, statePath, tickTool });
    expect(state3.interventions).toHaveLength(0);
  });

  test("clears prune failure intervention automatically after manual worktree deletion (read-only and normal tick)", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/manual-del");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool("fatal: Directory not empty"),
      wtSha,
    });

    const before = await runTickState({ env, statePath, tickTool });
    expect(before.interventions).toHaveLength(1);

    rmSync(wtPath, { force: true, recursive: true });
    const dryTick = await runTickState({
      env,
      readOnly: true,
      statePath,
      tickTool,
    });
    expect(dryTick.interventions).toHaveLength(0);
    const dbStillHas = openRegistry(dbPath);
    expect(listPruneFailures(dbStillHas)).toHaveLength(1);
    dbStillHas.close();

    const after = await runTickState({ env, statePath, tickTool });
    expect(after.interventions).toHaveLength(0);
    const dbCleaned = openRegistry(dbPath);
    expect(listPruneFailures(dbCleaned)).toHaveLength(0);
    dbCleaned.close();
  });

  test("does not create prune failure intervention when worktree is kept by safety guards or during --dry-run", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/kept-guard");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);

    const dry = await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      dryRun: true,
      env,
      runTool: makeFailingRemoveTool("should not run"),
      wtSha,
    });
    expect(dry[0]).toMatchObject({ action: "would_remove" });

    writeFileSync(join(wtPath, ".env.local"), "KEEP=1\n");
    const kept = await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeHcTool([]),
      wtSha,
    });
    expect(kept[0]).toMatchObject({ action: "kept" });

    const state = await runTickState({ env, statePath, tickTool });
    expect(state.interventions).toHaveLength(0);
  });

  test("clears persisted prune failure when worktree is reused via ensureWorktree", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtSha } =
      await seedRepoWithWorktree("feat/reused-wt");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool("fatal: busy"),
      wtSha,
    });
    const beforeReuse = await runTickState({ env, statePath, tickTool });
    expect(beforeReuse.interventions).toHaveLength(1);

    const db = openRegistry(dbPath);
    try {
      const reused = await ensureWorktree(
        {
          branch: "feat/reused-wt",
          checkout: repoDir,
          kind: "branch",
          repo: REPO,
          workKey: workId.githubIssue(REPO, 42),
        },
        captureIo({ env, runTool: gitOnlyRunTool }),
        db,
      );
      expect(reused.ok).toBe(true);
      expect(listPruneFailures(db)).toHaveLength(0);
    } finally {
      db.close();
    }
    const afterReuse = await runTickState({ env, statePath, tickTool });
    expect(afterReuse.interventions).toHaveLength(0);
  });

  test("wt prune --auto --json exits 4 and persists failure on git worktree remove failure", async () => {
    const { base, coreLock, dbPath, env, repoDir } =
      await seedRepoWithWorktree("feat/cli-fail");
    const origin = join(base, "origin.git");
    mkdirSync(origin, { recursive: true });
    await gitSync(origin, ["init", "--bare", "-b", "main"]);
    await gitSync(repoDir, ["remote", "add", "origin", origin]);
    await gitSync(repoDir, ["push", "-u", "origin", "feat/cli-fail"]);
    const { statePath, tickTool } = setupTickHarness(base, repoDir);

    await withLock(coreLock, 1, async () => {
      const io = captureIo({
        env,
        runTool: makeFailingRemoveTool("fatal: cli remove failed"),
      });
      const code = await wtMain(["prune", "--auto", "--json"], io);
      expect(code).toBe(4);
    });
    const db = openRegistry(dbPath);
    expect(listPruneFailures(db)).toHaveLength(1);
    db.close();

    const state = await runTickState({ env, statePath, tickTool });
    expect(state.interventions).toHaveLength(1);
    expect(state.interventions[0]?.body).toContain("cli remove failed");
  });

  test("migrates an existing v1 registry.sqlite to current schema version without losing existing rows", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "reg-v1-")));
    const dbPath = join(base, "registry.sqlite");
    const legacy = new Database(dbPath, { create: true, strict: true });
    legacy.run(`
      CREATE TABLE worktrees (
        canonical_path TEXT PRIMARY KEY,
        repo TEXT NOT NULL,
        work_key TEXT NOT NULL,
        branch_or_sha TEXT NOT NULL,
        created_at TEXT NOT NULL,
        finished_at TEXT
      ) STRICT;
      INSERT INTO worktrees VALUES ('/tmp/wt-old', 'acme/webapp', 'github:acme/webapp/issues/1', 'feat/old', '2026-12-31T20:00:00.000Z', NULL);
      PRAGMA user_version = 1;
    `);
    legacy.close();

    const upgraded = openRegistry(dbPath);
    try {
      const version = upgraded
        .query<{ user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      expect(version).toBe(6);
      const count = upgraded
        .query<{ count: number }, []>("SELECT count(*) AS count FROM worktrees")
        .get()?.count;
      expect(count).toBe(1);
      const autoMerges = upgraded
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM auto_merges",
        )
        .get()?.count;
      expect(autoMerges).toBe(0);
      expect(listPruneFailures(upgraded)).toEqual([]);
    } finally {
      upgraded.close();
    }
  });

  test("migrates an existing v3 registry.sqlite to v4 while preserving existing prune_failures rows", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "reg-v3-")));
    const dbPath = join(base, "registry.sqlite");
    const legacy = new Database(dbPath, { create: true, strict: true });
    legacy.run(`
      CREATE TABLE prune_failures (
        canonical_path TEXT PRIMARY KEY,
        repo TEXT NOT NULL,
        work_key TEXT NOT NULL,
        reason TEXT NOT NULL,
        failed_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO prune_failures VALUES ('/tmp/wt-v3', 'acme/webapp', 'github:acme/webapp/issues/47', 'fatal: busy', '2026-12-31T20:00:00.000Z');
      PRAGMA user_version = 3;
    `);
    legacy.close();

    const upgraded = openRegistry(dbPath);
    try {
      const version = upgraded
        .query<{ user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      expect(version).toBe(6);
      const failures = listPruneFailures(upgraded);
      expect(failures).toHaveLength(1);
      expect(failures[0]).toMatchObject({
        canonical_path: "/tmp/wt-v3",
        dismissed_fingerprint: null,
        reason: "fatal: busy",
      });
    } finally {
      upgraded.close();
    }
  });

  test("cockpit-tick dismiss rejects missing or unknown fingerprint and hides alert immediately without deleting worktree", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/dismiss-me");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    const fullReason = `fatal: cannot remove worktree because a long descriptive error explains why cleanup stopped ${"context ".repeat(20)}at the end`;
    await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool(fullReason),
      wtSha,
    });

    const initialState = await runTickState({ env, statePath, tickTool });
    const [alert] = initialState.interventions;
    const fp = alert?.fingerprint ?? fail("fingerprint");
    expect(alert?.prune_failure).toEqual({
      path: wtPath,
      reason: fullReason.replaceAll(/\s+/gu, " ").trim(),
    });
    expect(alert?.body.startsWith("fatal: cannot remove worktree")).toBe(true);
    expect(
      await tickTool(["dismiss"], captureIo({ env, runTool: makeHcTool([]) })),
    ).toBe(2);
    expect(
      await tickTool(
        ["dismiss", "--fingerprint", "000000000000000000000000"],
        captureIo({ env, runTool: makeHcTool([]) }),
      ),
    ).toBe(5);

    const dismissIo = captureIo({ env, runTool: makeHcTool([]) });
    expect(await tickTool(["dismiss", "--fingerprint", fp], dismissIo)).toBe(0);
    expect(JSON.parse(dismissIo.stdout())).toMatchObject({
      already_dismissed: false,
      dismissed: true,
      fingerprint: fp,
      repo: REPO,
      v: 1,
    });
    expect(existsSync(wtPath)).toBe(true);
    expect(
      (JSON.parse(await Bun.file(statePath).text()) as State).interventions,
    ).toHaveLength(0);
    const auditRaw = readFileSync(
      join(base, "state", "herdr-cockpit", "arbitration-audit.jsonl"),
      "utf8",
    );
    expect(auditRaw).not.toContain(wtPath);
    expect(auditRaw).toContain("intervention_dismissed");
  });

  test("cockpit-tick dismiss is idempotent and persists across read-only and full refreshes", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/dismiss-refresh");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool("fatal: permission denied"),
      wtSha,
    });
    const initial = await runTickState({ env, statePath, tickTool });
    const fp = initial.interventions[0]?.fingerprint ?? fail("fp");
    expect(
      await tickTool(
        ["dismiss", "--fingerprint", fp],
        captureIo({ env, runTool: makeHcTool([]) }),
      ),
    ).toBe(0);
    const secondIo = captureIo({ env, runTool: makeHcTool([]) });
    expect(await tickTool(["dismiss", "--fingerprint", fp], secondIo)).toBe(0);
    expect(JSON.parse(secondIo.stdout())).toMatchObject({
      already_dismissed: true,
      dismissed: true,
      fingerprint: fp,
      v: 1,
    });
    const afterReadOnly = await runTickState({
      env,
      readOnly: true,
      statePath,
      tickTool,
    });
    const afterFullTick = await runTickState({ env, statePath, tickTool });
    expect(afterReadOnly.interventions).toHaveLength(0);
    expect(afterFullTick.interventions).toHaveLength(0);
    expect(existsSync(wtPath)).toBe(true);
  });

  test("dismissed prune failure stays hidden on identical retry, resurfaces on new reason, and purges after manual deletion", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/dismiss-retry");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    const runFail = (reason: string): ReturnType<typeof runPruneOnce> =>
      runPruneOnce({
        checkout: repoDir,
        coreLock,
        dbPath,
        env,
        runTool: makeFailingRemoveTool(reason),
        wtSha,
      });

    await runFail("fatal: directory not empty");
    const initial = await runTickState({ env, statePath, tickTool });
    expect(
      await tickTool(
        [
          "dismiss",
          "--fingerprint",
          initial.interventions[0]?.fingerprint ?? "",
        ],
        captureIo({ env, runTool: makeHcTool([]) }),
      ),
    ).toBe(0);

    await runFail("fatal: directory not empty");
    const afterSameRetry = await runTickState({ env, statePath, tickTool });
    expect(afterSameRetry.interventions).toHaveLength(0);

    await runFail("fatal: different permission error");
    const afterNewReason = await runTickState({ env, statePath, tickTool });
    expect(afterNewReason.interventions).toHaveLength(1);
    expect(afterNewReason.interventions[0]?.prune_failure?.reason).toBe(
      "fatal: different permission error",
    );

    expect(
      await tickTool(
        [
          "dismiss",
          "--fingerprint",
          afterNewReason.interventions[0]?.fingerprint ?? "",
        ],
        captureIo({ env, runTool: makeHcTool([]) }),
      ),
    ).toBe(0);
    rmSync(wtPath, { force: true, recursive: true });
    await runTickState({ env, statePath, tickTool });
    const dbAfterManualDel = openRegistry(dbPath);
    try {
      expect(listPruneFailures(dbAfterManualDel)).toHaveLength(0);
    } finally {
      dbAfterManualDel.close();
    }
  });

  test("in-flight cockpit-tick once does not resurrect a prune failure dismissed during collection", async () => {
    const { base, coreLock, dbPath, env, repoDir, wtSha } =
      await seedRepoWithWorktree("feat/dismiss-race");
    const { statePath, tickTool } = setupTickHarness(base, repoDir);
    await runPruneOnce({
      checkout: repoDir,
      coreLock,
      dbPath,
      env,
      runTool: makeFailingRemoveTool("fatal: directory busy"),
      wtSha,
    });
    const before = await runTickState({ env, statePath, tickTool });
    const fp = before.interventions[0]?.fingerprint ?? fail("fingerprint");

    const collectStarted = Promise.withResolvers<boolean>();
    const releaseCollect = Promise.withResolvers<boolean>();
    const slowTick = tick({
      getPullRequest: () => emptyEnvelope(`forge:${REPO}`),
      listReviews: async () => {
        collectStarted.resolve(true);
        await releaseCollect.promise;
        return emptyEnvelope(`forge:${REPO}`);
      },
      listTickets: () => emptyEnvelope(`tracker:${REPO}`),
    });

    const inFlight = slowTick(
      ["once", "--json"],
      captureIo({ env, runTool: makeHcTool([]) }),
    );
    await collectStarted.promise;
    expect(
      await tickTool(
        ["dismiss", "--fingerprint", fp],
        captureIo({ env, runTool: makeHcTool([]) }),
      ),
    ).toBe(0);
    releaseCollect.resolve(true);
    expect(await inFlight).toBe(0);

    const published = JSON.parse(await Bun.file(statePath).text()) as State;
    expect(published.interventions).toHaveLength(0);
  });
});

describe("cockpit-tick watch (no autostart + auto-dispatch)", () => {
  test("skips running hc/tick when Herdr Core is absent", async () => {
    let toolCalls = 0;
    const io = captureIo({
      env: {
        HC_SESSION: "absent",
        XDG_STATE_HOME: mkdtempSync(join(tmpdir(), "no-core-")),
      },
      runTool: () => {
        toolCalls += 1;
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "{}" });
      },
    });
    const code = await runWatch(
      { intervalMs: 1000, maxCycles: 2, sleep: () => Promise.resolve() },
      {
        getPullRequest: () => Promise.reject(new Error("unused")),
        listReviews: () => Promise.reject(new Error("unused")),
        listTickets: () => Promise.reject(new Error("unused")),
      },
      io,
    );
    expect(code).toBe(0);
    expect(toolCalls).toBe(0);
    expect(parseWatchFlags(["--interval-seconds", "15"])).toEqual({
      intervalMs: 15_000,
    });
    expect(parseWatchFlags(["--interval-seconds", "0"])).toBeNull();
  });

  test("auto-dispatches eligible review when unpaused + private trusted + auto_review=true, never twice on next cycle", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "watch-auto-")));
    const repoDir = await initBaseRepo(base);
    const sha: Sha =
      parseSha(await gitSync(repoDir, ["rev-parse", "HEAD"])) ?? fail("sha");
    const cfgDir = join(base, "cfg", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `paused = false\nmax_active = 1\nmax_launches_per_tick = 1\n[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\nauto_review = true\nmax_active = 1\n`,
    );
    const env = {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    };
    const pr: PullRequestItem = {
      author: "alice",
      ci: "pass",
      forge: "github",
      head_sha: sha,
      is_draft: false,
      mergeable: "mergeable",
      my_review: null,
      number: 7,
      repo: REPO,
      review_decision: "pending",
      state: "open",
      title: "Auto PR",
      unresolved_threads: 0,
      updated_at: TS_1,
      url: "https://github.com/acme/webapp/pull/7",
      work_id: workId.githubPullRequest(REPO, 7),
    };
    let launches = 0;
    const runTool: RunTool = (argv, opts) => {
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "run") {
        launches += 1;
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            address: "t91",
            first_message: { sent: true },
          }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "get") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            state: "live",
            status: { state: "working" },
          }),
        });
      }
      if (argv[0] === "herdr-app") {
        return Promise.resolve({
          kind: "missing",
          message: "herdr-app disabled in test",
        });
      }
      return gitOnlyRunTool(argv, opts);
    };
    const sources: Sources = {
      getPullRequest: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [pr],
          observed_at: TS_1,
          source: `forge:${REPO}`,
          v: 1,
        }),
      listReviews: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [pr],
          observed_at: TS_1,
          source: `forge:${REPO}`,
          v: 1,
        }),
      listTickets: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [],
          observed_at: TS_1,
          source: `tracker:${REPO}`,
          v: 1,
        }),
    };
    const code = await runWatch(
      {
        checkCore: () => true,
        intervalMs: 1000,
        maxCycles: 2,
        sleep: () => Promise.resolve(),
      },
      sources,
      captureIo({ env, runTool }),
    );
    expect(code).toBe(0);
    expect(launches).toBe(1);
  });

  test("serialises concurrent in-process withLock calls without deadlocking the event loop", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "lock-async-")));
    const lockPath = join(base, "cockpit.lock");
    const trace: string[] = [];
    const firstEntered = Promise.withResolvers<boolean>();
    const first = withLock(lockPath, 5, async () => {
      trace.push("enter-1");
      firstEntered.resolve(true);
      await Bun.sleep(40);
      trace.push("exit-1");
    });
    await firstEntered.promise;
    const second = withLock(lockPath, 5, async () => {
      trace.push("enter-2");
      await Bun.sleep(10);
      trace.push("exit-2");
    });
    await Promise.all([first, second]);
    expect(trace).toEqual(["enter-1", "exit-1", "enter-2", "exit-2"]);
  });

  test("triggers automatic prune on bounded interval when Herdr Core is alive and keeps protected worktrees", async () => {
    const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/watch-pruned");
    mkdirSync(join(wtPath, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(wtPath, "node_modules", "pkg", "index.js"), "1");
    const { paths: protectedPaths, shas: protectedShas } =
      await seedProtectedWorktrees(dbPath, repoDir, env);
    const prShas = new Map<number, Sha>([
      [100, parseSha(wtSha) ?? fail("wtSha")],
      [101, parseSha(protectedShas.get(43) ?? "") ?? fail("sha43")],
      [102, parseSha(protectedShas.get(44) ?? "") ?? fail("sha44")],
      [103, parseSha(protectedShas.get(45) ?? "") ?? fail("sha45")],
      [104, parseSha(protectedShas.get(46) ?? "") ?? fail("sha46")],
    ]);
    for (const [issue, prNumber] of [
      [42, 100],
      [43, 101],
      [44, 102],
      [45, 103],
      [46, 104],
    ] as const) {
      recordClosedTicketRun(dbPath, env.XDG_STATE_HOME ?? "", {
        issue,
        prNumber,
        repo: REPO,
        sha: prShas.get(prNumber) ?? fail("sha"),
      });
    }
    writeWatchConfig(
      env.XDG_CONFIG_HOME ?? "",
      repoDir,
      'preserve_ignored = [".env.local"]\n',
    );
    let nowMs = Date.parse("2026-12-31T22:30:00.000Z");
    const prCalls: number[] = [];
    const callsAtSleep: number[] = [];
    let sleepCount = 0;

    expect(
      parseWatchFlags([
        "--interval-seconds",
        "15",
        "--prune-interval-seconds",
        "300",
      ]),
    ).toEqual({ intervalMs: 15_000, pruneIntervalMs: 300_000 });
    expect(parseWatchFlags(["--prune-interval-seconds", "0"])).toBeNull();

    await withLock(coreLock, 1, async () => {
      const code = await runWatch(
        {
          intervalMs: 60_000,
          maxCycles: 3,
          pruneIntervalMs: 600_000,
          sleep: async () => {
            sleepCount += 1;
            if (sleepCount === 1) {
              await waitUntil(() => !existsSync(wtPath));
              await Bun.sleep(20);
            }
            callsAtSleep.push(prCalls.length);
            nowMs += sleepCount === 1 ? 60_000 : 600_000;
          },
        },
        makeMergedPrSources(prShas, (number) => {
          prCalls.push(number);
        }),
        captureIo({
          env,
          now: () => new Date(nowMs),
          runTool: makeHcTool([
            { address: "t46", cwd: "/tmp", fgCwd: protectedPaths[46] ?? "" },
          ]),
        }),
      );
      expect(code).toBe(0);
    });

    expect(existsSync(wtPath)).toBe(false);
    expect(existsSync(repoDir)).toBe(true);
    expect(
      [43, 44, 45, 46].every((issue) =>
        existsSync(protectedPaths[issue] ?? ""),
      ),
    ).toBe(true);
    expect(callsAtSleep).toEqual([10, 15]);
    expect(prCalls).toHaveLength(24);
  });

  test("does not run automatic prune or invoke hc when Herdr Core is stopped", async () => {
    const { env, repoDir, wtPath } = await seedRepoWithWorktree("feat/no-core");
    const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `paused = true\n[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );
    let toolCalls = 0;
    let prCalls = 0;
    const io = captureIo({
      env,
      runTool: () => {
        toolCalls += 1;
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "{}" });
      },
    });
    const code = await runWatch(
      {
        intervalMs: 1000,
        maxCycles: 2,
        pruneIntervalMs: 1000,
        sleep: () => Promise.resolve(),
      },
      {
        getPullRequest: () => {
          prCalls += 1;
          return Promise.reject(new Error("must not call getPullRequest"));
        },
        listReviews: () => Promise.reject(new Error("unused")),
        listTickets: () => Promise.reject(new Error("unused")),
      },
      io,
    );
    expect(code).toBe(0);
    expect(toolCalls).toBe(0);
    expect(prCalls).toBe(0);
    expect(existsSync(wtPath)).toBe(true);
  });

  test("does not block subsequent tick cycles or state.json publication while prune is in flight", async () => {
    const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/non-blocking");
    const db = openRegistry(dbPath);
    try {
      db.query(
        "UPDATE worktrees SET work_key = ? WHERE canonical_path = ?",
      ).run(workId.githubPullRequest(REPO, 200), wtPath);
    } finally {
      db.close();
    }
    const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `paused = true\n[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );

    const statePath = join(
      env.XDG_STATE_HOME ?? "",
      "herdr-cockpit",
      "state.json",
    );
    let releasePrune: (() => void) | null = null;
    const pruneGate = new Promise<void>((resolve) => {
      releasePrune = resolve;
    });
    let prCalls = 0;
    let nowMs = Date.parse("2026-12-31T22:30:00.000Z");
    const timestampsSeenInState: string[] = [];

    const sources: Sources = {
      getPullRequest: async ({ number }) => {
        prCalls += 1;
        await pruneGate;
        return {
          complete: true,
          errors: [],
          items: [
            {
              author: "alice",
              ci: "pass",
              forge: "github",
              head_sha: parseSha(wtSha) ?? fail("sha"),
              is_draft: false,
              mergeable: "unknown",
              my_review: null,
              number,
              repo: REPO,
              review_decision: "approved",
              state: "merged",
              title: "Slow PR",
              unresolved_threads: 0,
              updated_at: TS_1,
              url: `https://github.com/acme/webapp/pull/${number}`,
              work_id: workId.githubPullRequest(REPO, number),
            },
          ],
          observed_at: TS_1,
          source: `forge:${REPO}`,
          v: 1,
        };
      },
      listReviews: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [],
          observed_at: TS_1,
          source: `forge:${REPO}`,
          v: 1,
        }),
      listTickets: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [],
          observed_at: TS_1,
          source: `tracker:${REPO}`,
          v: 1,
        }),
    };

    let sleepIndex = 0;
    await withLock(coreLock, 1, async () => {
      const code = await runWatch(
        {
          intervalMs: 1000,
          maxCycles: 3,
          pruneIntervalMs: 1000,
          sleep: () => {
            sleepIndex += 1;
            const published = JSON.parse(readFileSync(statePath, "utf8")) as {
              generated_at: string;
            };
            timestampsSeenInState.push(published.generated_at);
            nowMs += 60_000;
            if (sleepIndex === 2) {
              expect(prCalls).toBe(1);
              expect(existsSync(wtPath)).toBe(true);
              releasePrune?.();
            }
            return Promise.resolve();
          },
        },
        sources,
        captureIo({
          env,
          now: () => new Date(nowMs),
          runTool: makeHcTool([]),
        }),
      );
      expect(code).toBe(0);
    });

    expect(timestampsSeenInState[0]).toBe("2026-12-31T22:30:00.000Z");
    expect(timestampsSeenInState[1]).toBe("2026-12-31T22:31:00.000Z");
    expect(existsSync(wtPath)).toBe(false);
  });

  test("isolates a failing repo during prune without stopping watch or state.json publication", async () => {
    const { coreLock, dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/survivor");
    const brokenRepoDir = await seedBrokenRepo(env.HOME ?? "", dbPath, env);
    recordClosedTicketRun(dbPath, env.XDG_STATE_HOME ?? "", {
      issue: 42,
      prNumber: 300,
      repo: REPO,
      sha: wtSha,
    });
    const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `paused = true\n[repos."acme/broken"]\ncheckout = "${brokenRepoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );

    const statePath = join(
      env.XDG_STATE_HOME ?? "",
      "herdr-cockpit",
      "state.json",
    );
    let nowMs = Date.parse("2026-12-31T22:30:00.000Z");
    const io = captureIo({
      env,
      now: () => new Date(nowMs),
      runTool: makeHcTool([]),
    });
    const sources: Sources = {
      getPullRequest: ({ number, repo }) =>
        repo === BROKEN_REPO
          ? Promise.reject(new Error("boom on broken repo"))
          : Promise.resolve({
              complete: true,
              errors: [],
              items: [
                makeMergedPr(repo, number, parseSha(wtSha) ?? fail("sha")),
              ],
              observed_at: TS_1,
              source: `forge:${repo}`,
              v: 1,
            }),
      listReviews: (repo) =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [],
          observed_at: TS_1,
          source: `forge:${repo}`,
          v: 1,
        }),
      listTickets: (repo) =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [],
          observed_at: TS_1,
          source: `tracker:${repo}`,
          v: 1,
        }),
    };

    await withLock(coreLock, 1, async () => {
      const code = await runWatch(
        {
          intervalMs: 1000,
          maxCycles: 2,
          pruneIntervalMs: 600_000,
          sleep: () => {
            nowMs += 60_000;
            return Promise.resolve();
          },
        },
        sources,
        io,
      );
      expect(code).toBe(0);
    });

    expect(existsSync(wtPath)).toBe(false);
    expect(io.stderr()).toContain("wt:acme/broken");
    expect(io.stderr()).toContain("boom on broken repo");
    const published = JSON.parse(readFileSync(statePath, "utf8")) as {
      generated_at: string;
    };
    expect(published.generated_at).toBe("2026-12-31T22:31:00.000Z");
  });
});

import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { describe, expect, test } from "bun:test";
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
import { parseWatchFlags, runWatch } from "../../src/tick/watch.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Database } from "bun:sqlite";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { corePidAlive } from "../../src/tick/core-socket.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { listPruneFailures } from "../../src/wt/prune-store.ts";
import { openRegistry } from "../../src/registry.ts";
import { pruneRepoWorktrees } from "../../src/wt/prune.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { main as wtMain } from "../../src/wt/main.ts";

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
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
    captureIo({ env, runTool: realRunTool }),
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
    if (argv[0] === "git") {
      return realRunTool(argv, options);
    }
    if (argv[1] === "ls") {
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
  const state = JSON.parse(await Bun.file(input.statePath).text()) as State;
  expect(validateState(state), JSON.stringify(validateState.errors)).toBe(true);
  return state;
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
        new Map([[workId.githubIssue(REPO, 42), input.wtSha]]),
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
        const confirmed = new Map([[workId.githubIssue(REPO, 42), wtSha]]);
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
    const confirmed = new Map([[workId.githubIssue(REPO, 42), wtSha]]);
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
        captureIo({ env, runTool: realRunTool }),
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

  test("migrates an existing v1 registry.sqlite to v2 without losing existing rows", () => {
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
      expect(version).toBe(2);
      const count = upgraded
        .query<{ count: number }, []>("SELECT count(*) AS count FROM worktrees")
        .get()?.count;
      expect(count).toBe(1);
      expect(listPruneFailures(upgraded)).toEqual([]);
    } finally {
      upgraded.close();
    }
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
      my_review: null,
      number: 7,
      repo: REPO,
      review_decision: "pending",
      state: "open",
      title: "Auto PR",
      updated_at: TS_1,
      url: "https://github.com/acme/webapp/pull/7",
      work_id: workId.githubPullRequest(REPO, 7),
    };
    let launches = 0;
    const runTool: RunTool = (argv, opts) => {
      if (argv[0] === "git") {
        return realRunTool(argv, opts);
      }
      if (argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      if (argv[1] === "run") {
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
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ state: "live", status: { state: "working" } }),
      });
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
});

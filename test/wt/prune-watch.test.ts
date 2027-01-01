import type {
  PullRequestItem,
  Repo,
  Sha,
  Timestamp,
} from "../../src/contracts.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { parseWatchFlags, runWatch } from "../../src/tick/watch.ts";
import type { RunTool } from "../../src/process.ts";
import type { Sources } from "../../src/tick/types.ts";
import { captureIo } from "../support.ts";
import { corePidAlive } from "../../src/tick/core-socket.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { pruneRepoWorktrees } from "../../src/wt/prune.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { main as wtMain } from "../../src/wt/main.ts";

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

import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { parseRepo, workId } from "../../src/contracts.ts";
import { parseWatchFlags, runWatch } from "../../src/tick/watch.ts";
import type { Repo } from "../../src/contracts.ts";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { pruneRepoWorktrees } from "../../src/wt/prune.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { tmpdir } from "node:os";
import { main as wtMain } from "../../src/wt/main.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");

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
  await gitSync(repoDir, ["add", ".gitignore"]);
  await gitSync(repoDir, ["commit", "-m", "init"]);
  return repoDir;
}

async function seedRepoWithWorktree(branch: string): Promise<{
  readonly base: string;
  readonly repoDir: string;
  readonly wtPath: string;
  readonly wtSha: string;
  readonly dbPath: string;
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
  mkdirSync(join(base, "state", "herdr-core", "test"), { recursive: true });
  writeFileSync(join(base, "state", "herdr-core", "test", "test.sock"), "");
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
  writeFileSync(join(ensured.path, "feature.txt"), "work\n");
  await gitSync(ensured.path, ["add", "feature.txt"]);
  await gitSync(ensured.path, ["commit", "-m", "feat commit"]);
  const wtSha = await gitSync(ensured.path, ["rev-parse", "HEAD"]);
  db.query("UPDATE worktrees SET finished_at = ? WHERE canonical_path = ?").run(
    "2026-12-31T20:00:00.000Z",
    ensured.path,
  );
  db.close();
  return { base, dbPath, env, repoDir, wtPath: ensured.path, wtSha };
}

function makeHcTool(
  terminals: readonly {
    readonly address: string;
    readonly cwd: string;
    readonly fgCwd?: string;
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

describe("wt prune --auto (real git)", () => {
  test("dry-run reports squash-merged worktree with node_modules cache; live prune cleans cache and removes without --force", async () => {
    const { dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/squash");
    mkdirSync(join(wtPath, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(wtPath, "node_modules", "pkg", "index.js"), "1");

    const db = openRegistry(dbPath);
    try {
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
      expect(dry).toHaveLength(1);
      expect(dry[0]).toMatchObject({
        action: "would_remove",
        caches_cleaned: ["node_modules"],
      });
      expect(existsSync(wtPath)).toBe(true);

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
    } finally {
      db.close();
    }
  });

  test("keeps worktree when preserve_ignored, dirty file, unpushed commit, or live hc terminal is present", async () => {
    const { dbPath, env, repoDir, wtPath, wtSha } =
      await seedRepoWithWorktree("feat/protected");
    const db = openRegistry(dbPath);
    const confirmed = new Map([[workId.githubIssue(REPO, 42), wtSha]]);
    try {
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
      expect(unpushed[0]).toMatchObject({ action: "kept" });
      expect(unpushed[0]?.reason).toContain("unpushed");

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
      expect(existsSync(wtPath)).toBe(true);
    } finally {
      db.close();
    }
  });

  test("wt prune --auto --dry-run --json runs through CLI without removing worktrees", async () => {
    const { env, repoDir, wtPath } = await seedRepoWithWorktree("feat/cli-dry");
    const cfgDir = join(env.XDG_CONFIG_HOME ?? "", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );
    const io = captureIo({ env, runTool: makeHcTool([]) });
    const code = await wtMain(["prune", "--auto", "--dry-run", "--json"], io);
    expect(code).toBe(0);
    expect(existsSync(wtPath)).toBe(true);
  });
});

describe("cockpit-tick watch", () => {
  test("skips running hc/tick when Herdr Core is not running (never spawns orphan core at boot)", async () => {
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
      {
        intervalMs: 1000,
        maxCycles: 2,
        sleep: () => Promise.resolve(),
      },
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
    expect(parseWatchFlags(["--unknown"])).toBeNull();
  });
});

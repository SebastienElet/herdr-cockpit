import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { parseRepo, parseSha, workId } from "../../src/contracts.ts";
import {
  parseWorktreeList,
  repoFromCommonDir,
  reviewSlug,
  slug,
  worktreeRoot,
} from "../../src/wt/convention.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { tmpdir } from "node:os";
import { main as wtMain } from "../../src/wt/main.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO = parseRepo("acme/webapp") ?? fail("repo");

async function gitSync(cwd: string, args: readonly string[]): Promise<string> {
  const result = await gitOnlyRunTool(["git", ...args], {
    cwd,
    timeoutMs: 10_000,
  });
  if (result.kind !== "ok") {
    throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(result)}`);
  }
  return result.stdout.trim();
}

async function makeTempRepo(
  base: string,
  folderName: string,
): Promise<{ readonly path: string; readonly headSha: string }> {
  const repoDir = join(base, folderName);
  mkdirSync(repoDir, { recursive: true });
  await gitSync(repoDir, ["init", "-b", "main"]);
  await gitSync(repoDir, ["config", "user.email", "probe@example.test"]);
  await gitSync(repoDir, ["config", "user.name", "Probe"]);
  writeFileSync(join(repoDir, "README.md"), "hello\n");
  await gitSync(repoDir, ["add", "README.md"]);
  await gitSync(repoDir, ["commit", "-m", "init"]);
  const headSha = await gitSync(repoDir, ["rev-parse", "HEAD"]);
  return { headSha, path: realpathSync(repoDir) };
}

async function seedRemoteBranch(
  base: string,
  branch: string,
): Promise<{ readonly origin: string; readonly remoteSha: string }> {
  const origin = join(base, "origin.git");
  mkdirSync(origin, { recursive: true });
  await gitSync(origin, ["init", "--bare", "-b", "main"]);
  const seed = await makeTempRepo(base, "seed");
  await gitSync(seed.path, ["remote", "add", "origin", origin]);
  await gitSync(seed.path, ["push", "-u", "origin", "main"]);
  await gitSync(seed.path, ["checkout", "-b", branch]);
  writeFileSync(join(seed.path, "fix.txt"), "remote fix\n");
  await gitSync(seed.path, ["add", "fix.txt"]);
  await gitSync(seed.path, ["commit", "-m", "remote commit"]);
  const remoteSha = await gitSync(seed.path, ["rev-parse", "HEAD"]);
  await gitSync(seed.path, ["push", "-u", "origin", branch]);
  return { origin, remoteSha };
}

describe("wt conventions (aligned with Herdr App worktree mod)", () => {
  test("slug normalizes NFC, replaces non-word runs, and hashes symbol-only names", () => {
    expect(slug("feat/ENG-42")).toBe("feat-ENG-42");
    expect(slug("cafe\u0301/test")).toBe("caf\u00E9-test");
    expect(slug("///")).toMatch(/^branch-[0-9a-f]{8}$/u);
    expect(slug("///")).not.toBe(slug("***"));
  });

  test("repoFromCommonDir handles regular, dotfile and .bare repositories", () => {
    expect(repoFromCommonDir("/Users/me/.dotfiles/.git")).toEqual({
      main: "/Users/me/.dotfiles",
      name: ".dotfiles",
    });
    expect(repoFromCommonDir("/Users/me/Code/proj/.bare")).toEqual({
      main: "/Users/me/Code/proj/.bare",
      name: "proj",
    });
  });

  test("worktreeRoot reads Herdr App settings.json with fallback to ~/.herdr/worktrees", () => {
    const base = mkdtempSync(join(tmpdir(), "wt-root-"));
    const env = { HOME: base, XDG_CONFIG_HOME: join(base, "cfg") };
    expect(worktreeRoot(env)).toBe(join(base, ".herdr/worktrees"));
    mkdirSync(join(base, "cfg", "herdr-app"), { recursive: true });
    writeFileSync(
      join(base, "cfg", "herdr-app", "settings.json"),
      JSON.stringify({ worktrees: { directory: "~/custom-wt/" } }),
    );
    expect(worktreeRoot(env)).toBe(join(base, "custom-wt"));
  });

  test("parseWorktreeList ignores bare/prunable entries and tracks main and locked", () => {
    const porcelain = [
      "worktree /repo",
      "HEAD 0123456789abcdef0123456789abcdef01234567",
      "branch refs/heads/main",
      "",
      "worktree /wt/feat",
      "HEAD 0123456789abcdef0123456789abcdef01234567",
      "detached",
      "locked active agent",
    ].join("\n");
    expect(parseWorktreeList(porcelain)).toEqual([
      {
        branch: "main",
        head: "0123456789abcdef0123456789abcdef01234567",
        locked: false,
        main: true,
        path: "/repo",
      },
      {
        branch: null,
        head: "0123456789abcdef0123456789abcdef01234567",
        locked: true,
        main: false,
        path: "/wt/feat",
      },
    ]);
  });

  test("reviewSlug isolates PR number and short SHA", () => {
    expect(reviewSlug(42, "0123456789abcdef0123456789abcdef01234567")).toBe(
      "pr-42-01234567",
    );
  });
});

describe("ensureWorktree (real git)", () => {
  test("creates, reuses, detects slug collisions, and records worktrees in SQLite", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-git-")));
    const repo = await makeTempRepo(base, ".dotfiles");
    const env = {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    };
    const io = captureIo({ env, runTool: gitOnlyRunTool });
    const db = openRegistry(
      join(base, "state", "herdr-cockpit", "registry.sqlite"),
    );
    try {
      const workKey = workId.githubIssue(REPO, 42);
      const created = await ensureWorktree(
        {
          branch: "feat/42",
          checkout: repo.path,
          kind: "branch",
          repo: REPO,
          workKey,
        },
        io,
        db,
      );
      expect(created).toEqual({
        created: true,
        ok: true,
        path: join(base, ".herdr", "worktrees", ".dotfiles", "feat-42"),
      });

      const reused = await ensureWorktree(
        {
          branch: "feat/42",
          checkout: repo.path,
          kind: "branch",
          repo: REPO,
          workKey,
        },
        io,
        db,
      );
      expect(reused).toEqual({
        created: false,
        ok: true,
        path: join(base, ".herdr", "worktrees", ".dotfiles", "feat-42"),
      });

      const collision = await ensureWorktree(
        {
          branch: "feat 42",
          checkout: repo.path,
          kind: "branch",
          repo: REPO,
        },
        io,
        db,
      );
      expect(collision).toMatchObject({ code: "conflict", ok: false });

      const sha = parseSha(repo.headSha) ?? fail("sha");
      const review = await ensureWorktree(
        {
          checkout: repo.path,
          kind: "review",
          number: 9,
          repo: REPO,
          sha,
          workKey: workId.githubPullRequest(REPO, 9),
        },
        io,
        db,
      );
      expect(review).toEqual({
        created: true,
        ok: true,
        path: join(
          base,
          ".herdr",
          "worktrees",
          ".dotfiles",
          `pr-9-${sha.slice(0, 8)}`,
        ),
      });

      const rows = db
        .query<{ work_key: string; branch_or_sha: string }, []>(
          "SELECT work_key, branch_or_sha FROM worktrees ORDER BY work_key",
        )
        .all();
      expect(rows).toEqual([
        { branch_or_sha: "feat/42", work_key: "github:acme/webapp/issues/42" },
        { branch_or_sha: sha, work_key: "github:acme/webapp/pull/9" },
      ]);
    } finally {
      db.close();
    }
  });

  test("wt CLI lists and ensures via config.toml and returns exit 5 on conflict", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-cli-")));
    const repo = await makeTempRepo(base, "webapp");
    const cfgDir = join(base, "cfg", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `[repos."acme/webapp"]
checkout = "${repo.path}"
forge = "github"
tracker = "github"
public = false
trusted = true
`,
    );
    const env = {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    };

    const ioCreate = captureIo({ env, runTool: gitOnlyRunTool });
    const createCode = await wtMain(
      ["ensure", "--repo", "acme/webapp", "--branch", "fix/a", "--json"],
      ioCreate,
    );
    expect(createCode).toBe(0);

    const ioConflict = captureIo({ env, runTool: gitOnlyRunTool });
    const conflictCode = await wtMain(
      ["ensure", "--repo", "acme/webapp", "--branch", "fix a", "--json"],
      ioConflict,
    );
    expect(conflictCode).toBe(5);

    const ioList = captureIo({ env, runTool: gitOnlyRunTool });
    const listCode = await wtMain(
      ["list", "--repo", "acme/webapp", "--json"],
      ioList,
    );
    expect(listCode).toBe(0);
    const listed = JSON.parse(ioList.stdout()) as {
      readonly items: readonly unknown[];
    };
    expect(listed.items).toHaveLength(2);

    const badFlags = captureIo({ env, runTool: gitOnlyRunTool });
    expect(
      await wtMain(
        ["ensure", "--repo", "acme/webapp", "--branch", "--json"],
        badFlags,
      ),
    ).toBe(2);
    expect(
      await wtMain(
        ["list", "--repo", "acme/webapp", "--unknown", "--json"],
        badFlags,
      ),
    ).toBe(2);
  });

  test("tracks origin/<branch> when remote branch exists without local branch", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "wt-remote-")));
    const { origin, remoteSha } = await seedRemoteBranch(base, "fix/pr-9");
    const cloneDir = join(base, "clone");
    await gitSync(base, ["clone", origin, cloneDir]);
    const io = captureIo({
      env: { HOME: base, XDG_CONFIG_HOME: join(base, "cfg") },
      runTool: gitOnlyRunTool,
    });
    const ensured = await ensureWorktree(
      { branch: "fix/pr-9", checkout: cloneDir, kind: "branch", repo: REPO },
      io,
    );
    expect(ensured.ok).toBe(true);
    if (ensured.ok) {
      expect(await gitSync(ensured.path, ["rev-parse", "HEAD"])).toBe(
        remoteSha,
      );
    }
  });
});

import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import type { RunTool } from "../../src/process.ts";
import { effectiveConfig } from "../../src/overrides/store.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { parseConfig } from "../../src/config.ts";
import { project } from "../../src/tick/project.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tick } from "../../src/tick/main.ts";
import { timestamp } from "../../src/contracts.ts";
import { tmpdir } from "node:os";

async function initGitRepo(base: string, name: string): Promise<string> {
  const repoDir = join(base, name);
  mkdirSync(repoDir, { recursive: true });
  const run = async (args: readonly string[]): Promise<void> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(res)}`);
    }
  };
  await run(["init", "-b", "main"]);
  await run(["config", "user.email", "quick@example.test"]);
  await run(["config", "user.name", "Quick"]);
  writeFileSync(join(repoDir, "README.md"), `# ${name}\n`);
  await run(["add", "README.md"]);
  await run(["commit", "-m", "init"]);
  return realpathSync(repoDir);
}

function makeUnusedSources(): Parameters<typeof tick>[0] {
  return {
    getPullRequest: () => Promise.reject(new Error("unused")),
    listReviews: () => Promise.reject(new Error("unused")),
    listTickets: () => Promise.reject(new Error("unused")),
  };
}

interface QuickLaunchFixture {
  readonly base: string;
  readonly env: Readonly<Record<string, string>>;
  readonly repoPath: string;
  readonly registryPath: string;
  readonly tool: ReturnType<typeof tick>;
}

async function setupQuickLaunchFixture(
  options: Readonly<{ readonly maxActive?: number }> = {},
): Promise<QuickLaunchFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tick-quick-launch-")));
  const repoPath = await initGitRepo(base, "dotfiles");
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  const stateDir = join(base, "state", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const cap = options.maxActive ?? 0;
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = true
max_active = ${cap}
[repos."SebastienElet/dotfiles"]
checkout = "${repoPath}"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = ${cap}
auto_tickets = false
auto_review = false
`,
  );
  const env = {
    HOME: base,
    XDG_CONFIG_HOME: join(base, "cfg"),
    XDG_STATE_HOME: join(base, "state"),
  };
  return {
    base,
    env,
    registryPath: join(stateDir, "registry.sqlite"),
    repoPath,
    tool: tick(makeUnusedSources()),
  };
}

function makeAppRunTool(
  options: Readonly<{
    readonly onAppCall?: (argv: readonly string[]) => void;
    readonly spaces: readonly Readonly<Record<string, unknown>>[];
    readonly templates?: readonly Readonly<{
      readonly command: string;
      readonly name: string;
    }>[];
  }>,
): RunTool {
  return (argv, runOptions) => {
    if (argv[0] === "hc" && argv[1] === "templates") {
      return options.templates === undefined
        ? Promise.resolve({ kind: "missing", message: "hc unavailable" })
        : Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({ templates: options.templates }),
          });
    }
    if (argv[0] === "herdr-app") {
      options.onAppCall?.(argv);
      if (argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ spaces: options.spaces }),
        });
      }
      if (argv[1] === "do" && argv[2] === "tab.new") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ tab: "tab-2", terminal: "t99" }),
        });
      }
      if (argv[1] === "do" && argv[2] === "space.new") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            space: "sp-new",
            tab: "tab-1",
            terminal: "t105",
          }),
        });
      }
    }
    return gitOnlyRunTool(argv, runOptions);
  };
}

function countRegistryRuns(registryPath: string): number {
  const checkDb = openRegistry(registryPath);
  try {
    const row = checkDb
      .query<{ total: number }, []>("SELECT COUNT(*) AS total FROM runs")
      .get();
    return row?.total ?? 0;
  } finally {
    checkDb.close();
  }
}

describe("cockpit-tick quick-launch", () => {
  test("launches codex on main in an existing Herdr App space without prompt, bypassing capacity and queue", async () => {
    const fixture = await setupQuickLaunchFixture({ maxActive: 0 });
    const appCalls: (readonly string[])[] = [];
    const runTool = makeAppRunTool({
      onAppCall: (argv) => {
        appCalls.push(argv);
      },
      spaces: [
        {
          folder: fixture.repoPath,
          id: "sp-dotfiles",
          machine: null,
          tabs: [{ id: "tab-1", terminals: [{ terminal: "t1" }] }],
        },
      ],
      templates: [
        { command: "agy", name: "agy" },
        { command: "codex --no-daemon", name: "codex" },
      ],
    });

    const io = captureIo({ env: fixture.env, runTool });
    const code = await fixture.tool(
      [
        "quick-launch",
        "--repo",
        "SebastienElet/dotfiles",
        "--agent",
        "codex",
        "--mode",
        "main",
      ],
      io,
    );

    expect(code).toBe(0);
    const out = JSON.parse(io.stdout()) as Readonly<Record<string, unknown>>;
    expect(out).toMatchObject({
      agent: "codex",
      argv: ["codex", "--no-daemon"],
      branch: null,
      created_space: false,
      created_worktree: false,
      cwd: fixture.repoPath,
      mode: "main",
      prompt_provided: false,
      space_id: "sp-dotfiles",
      tab_id: "tab-2",
      terminal_id: "t99",
      v: 1,
    });

    const tabCall = appCalls.find(
      (call) => call[1] === "do" && call[2] === "tab.new",
    );
    expect(JSON.parse(tabCall?.[3] ?? "{}")).toEqual({
      argv: ["codex", "--no-daemon"],
      focus: true,
      folder: fixture.repoPath,
      space: "sp-dotfiles",
    });
    expect(existsSync(fixture.registryPath)).toBe(false);
  });

  test("creates a new worktree and space for Antigravity with optional prompt, without touching runs", async () => {
    const fixture = await setupQuickLaunchFixture({ maxActive: 0 });
    openRegistry(fixture.registryPath).close();
    const appCalls: (readonly string[])[] = [];
    const runTool = makeAppRunTool({
      onAppCall: (argv) => {
        appCalls.push(argv);
      },
      spaces: [{ folder: fixture.repoPath, id: "sp-dotfiles", machine: null }],
      templates: [{ command: "agy", name: "agy" }],
    });

    const io = captureIo({
      env: fixture.env,
      now: () => new Date("2027-01-02T09:39:18.000Z"),
      runTool,
    });
    const code = await fixture.tool(
      [
        "quick-launch",
        "--repo",
        "SebastienElet/dotfiles",
        "--agent",
        "agy",
        "--mode",
        "worktree",
        "--prompt",
        "Explore planning options",
      ],
      io,
    );

    expect(code).toBe(0);
    const out = JSON.parse(io.stdout()) as Readonly<Record<string, unknown>>;
    expect(out).toMatchObject({
      agent: "agy",
      argv: ["agy"],
      created_space: true,
      created_worktree: true,
      mode: "worktree",
      prompt_provided: true,
      space_id: "sp-new",
      terminal_id: "t105",
    });
    expect(String(out.branch)).toMatch(/^quick-20270102-093918-[0-9a-f]{4}$/u);
    expect(existsSync(String(out.cwd))).toBe(true);

    const spaceCall = appCalls.find(
      (call) => call[1] === "do" && call[2] === "space.new",
    );
    expect(JSON.parse(spaceCall?.[3] ?? "{}")).toEqual({
      argv: ["agy"],
      focus: true,
      folder: out.cwd,
      machine: "",
      task: "Explore planning options",
    });
    expect(countRegistryRuns(fixture.registryPath)).toBe(0);
  });

  test("supports --folder outside config.toml, resolves main checkout from linked worktree, and refuses worktree on non-git dir", async () => {
    const fixture = await setupQuickLaunchFixture();
    const standalone = await initGitRepo(fixture.base, "scratch-repo");
    const nonGit = join(fixture.base, "notes");
    mkdirSync(nonGit, { recursive: true });
    const runTool = makeAppRunTool({ spaces: [] });

    const wtIo = captureIo({ env: fixture.env, runTool });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--folder",
          standalone,
          "--agent",
          "codex",
          "--mode",
          "worktree",
          "--branch",
          "spike-research",
        ],
        wtIo,
      ),
    ).toBe(0);
    const wtOut = JSON.parse(wtIo.stdout()) as Readonly<
      Record<string, unknown>
    >;
    expect(wtOut).toMatchObject({
      argv: ["codex", "--no-daemon"],
      branch: "spike-research",
    });

    const mainFromWtIo = captureIo({ env: fixture.env, runTool });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--folder",
          String(wtOut.cwd),
          "--agent",
          "agy",
          "--mode",
          "main",
        ],
        mainFromWtIo,
      ),
    ).toBe(0);
    expect(
      (JSON.parse(mainFromWtIo.stdout()) as Readonly<Record<string, unknown>>)
        .cwd,
    ).toBe(standalone);

    const nonGitMainIo = captureIo({ env: fixture.env, runTool });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--folder",
          nonGit,
          "--agent",
          "codex",
          "--mode",
          "main",
        ],
        nonGitMainIo,
      ),
    ).toBe(0);
    expect(
      (JSON.parse(nonGitMainIo.stdout()) as Readonly<Record<string, unknown>>)
        .cwd,
    ).toBe(realpathSync(nonGit));

    const nonGitWtIo = captureIo({ env: fixture.env, runTool });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--folder",
          nonGit,
          "--agent",
          "codex",
          "--mode",
          "worktree",
        ],
        nonGitWtIo,
      ),
    ).toBe(3);
    expect(nonGitWtIo.stderr()).toContain("not a git repository");
  });

  test("rejects invalid arguments, allows dash-prefixed prompts, and reports herdr-app failures cleanly", async () => {
    const fixture = await setupQuickLaunchFixture();
    const failingApp: RunTool = (argv, options) => {
      if (argv[0] === "hc" && argv[1] === "templates") {
        return Promise.resolve({ kind: "missing", message: "no hc" });
      }
      if (argv[0] === "herdr-app") {
        return Promise.resolve({
          code: 1,
          kind: "failed",
          stderr: "Herdr App is not running",
          stdout: "",
        });
      }
      return gitOnlyRunTool(argv, options);
    };

    expect(
      await fixture.tool(
        ["quick-launch", "--agent", "codex"],
        captureIo({ env: fixture.env, runTool: failingApp }),
      ),
    ).toBe(2);
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--repo",
          "SebastienElet/dotfiles",
          "--agent",
          "invalid-agent",
        ],
        captureIo({ env: fixture.env, runTool: failingApp }),
      ),
    ).toBe(2);
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--folder",
          join(fixture.base, "does-not-exist"),
          "--agent",
          "codex",
        ],
        captureIo({ env: fixture.env, runTool: failingApp }),
      ),
    ).toBe(2);

    const errIo = captureIo({ env: fixture.env, runTool: failingApp });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--repo",
          "SebastienElet/dotfiles",
          "--agent",
          "codex",
        ],
        errIo,
      ),
    ).toBe(3);
    expect(errIo.stderr()).toContain("herdr-app");

    const dashIo = captureIo({
      env: fixture.env,
      runTool: makeAppRunTool({ spaces: [] }),
    });
    expect(
      await fixture.tool(
        [
          "quick-launch",
          "--repo",
          "SebastienElet/dotfiles",
          "--agent",
          "codex",
          "--prompt",
          "--dry-run check flags",
        ],
        dashIo,
      ),
    ).toBe(0);
    expect(
      (JSON.parse(dashIo.stdout()) as Readonly<Record<string, unknown>>)
        .prompt_provided,
    ).toBe(true);
  });

  test("projects repo checkout path into state.json capacity.repos and validates against stateSchema", () => {
    const parsed = parseConfig(`
paused = true
max_active = 3
[repos."SebastienElet/dotfiles"]
checkout = "~/.dotfiles"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = 1
`);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    const now = new Date("2027-01-02T09:39:18.000Z");
    const ts = timestamp(now);
    const state = project(
      {
        agents: {
          active: 0,
          byRepo: new Map(),
          status: { complete: true, error: null, observed_at: ts, ok: true },
          terminals: [],
        },
        config: effectiveConfig(parsed.config, new Map()),
        errors: [],
        repos: [],
        runs: [],
        ticketPullRequests: new Map(),
        verdicts: new Map(),
      },
      null,
      now,
    );
    expect(state.capacity.repos["SebastienElet/dotfiles"]?.checkout).toBe(
      "~/.dotfiles",
    );
    expect(stateSchema.safeParse(state).success).toBe(true);
  });
});

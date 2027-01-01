import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunRow, Sources } from "../../src/tick/types.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import { evaluateClosure, reconcileRun } from "../../src/tick/lifecycle.ts";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import {
  readDelivery,
  recoverInterruptedDeliveries,
  reserveRun,
  writeDelivery,
} from "../../src/tick/run-store.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const SHA_B: Sha =
  parseSha("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") ?? fail("shaB");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:10:00.000Z") ?? fail("ts3");

async function initGitRepo(base: string): Promise<{ path: string; sha: Sha }> {
  const repoDir = join(base, "webapp");
  mkdirSync(repoDir, { recursive: true });
  const run = async (args: readonly string[]): Promise<string> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
    return res.stdout.trim();
  };
  await run(["init", "-b", "main"]);
  await run(["config", "user.email", "probe@example.test"]);
  await run(["config", "user.name", "Probe"]);
  writeFileSync(join(repoDir, "README.md"), "hi\n");
  await run(["add", "README.md"]);
  await run(["commit", "-m", "init"]);
  const head = await run(["rev-parse", "HEAD"]);
  return { path: realpathSync(repoDir), sha: parseSha(head) ?? fail("head") };
}

function makeSources(ticket: TicketItem, pr: PullRequestItem): Sources {
  return {
    getPullRequest: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [pr],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [pr],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [ticket],
        observed_at: TS_2,
        source: `tracker:${REPO}`,
        v: 1,
      }),
  };
}

describe("lifecycle closure (ticket, review, fix)", () => {
  test("review closes on valid verdicts/<run_id>.json matching SHA or post-start forge review", () => {
    const stateDir = mkdtempSync(join(tmpdir(), "lifecycle-rev-"));
    mkdirSync(join(stateDir, "verdicts"), { recursive: true });
    const run: RunRow = {
      attempt: 1,
      kind: "review",
      repo: REPO,
      run_id: "20261231T220500Z-a1b2c3",
      sha: SHA_A,
      started_at: TS_2,
      state: "active",
      terminal_id: "t9",
      updated_at: TS_2,
      verdict: null,
      work_id: workId.githubPullRequest(REPO, 7),
    };

    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        { kind: "review", run, stateDirectory: stateDir },
      ),
    ).toEqual({ action: "arbitrate", reason: "review_no_verdict" });

    writeFileSync(
      join(stateDir, "verdicts", `${run.run_id}.json`),
      JSON.stringify({
        findings: [],
        forge: "github",
        head_sha: SHA_A,
        number: 7,
        repo: REPO,
        reviewed_at: TS_3,
        run_id: run.run_id,
        summary: "Looks good",
        v: 1,
        verdict: "approved",
      }),
    );
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        { kind: "review", run, stateDirectory: stateDir },
      ),
    ).toEqual({ action: "close", verdict: "approved" });

    const preStartForge = {
      observed_at: TS_1,
      sha: SHA_A,
      value: "approved" as const,
    };
    const noFileDir = mkdtempSync(join(tmpdir(), "lifecycle-nof-"));
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        {
          forgeReview: preStartForge,
          kind: "review",
          run,
          stateDirectory: noFileDir,
        },
      ),
    ).toEqual({ action: "arbitrate", reason: "review_no_verdict" });

    const postStartForge = {
      observed_at: TS_3,
      sha: SHA_A,
      value: "changes-needed" as const,
    };
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        {
          forgeReview: postStartForge,
          kind: "review",
          run,
          stateDirectory: noFileDir,
        },
      ),
    ).toEqual({ action: "close", verdict: "changes-needed" });
  });

  test("fix does NOT close prematurely on existing PR with unchanged SHA; closes on new SHA or runs/<run_id>.json", () => {
    const stateDir = mkdtempSync(join(tmpdir(), "lifecycle-fix-"));
    mkdirSync(join(stateDir, "runs"), { recursive: true });
    const run: RunRow = {
      attempt: 1,
      kind: "fix",
      repo: REPO,
      run_id: "20261231T220500Z-f1f2f3",
      sha: SHA_A,
      started_at: TS_2,
      state: "active",
      terminal_id: "t10",
      updated_at: TS_2,
      verdict: null,
      work_id: workId.githubPullRequest(REPO, 7),
    };
    const samePr = {
      ci: "fail" as const,
      head_sha: SHA_A,
      number: 7,
      review: "changes-needed" as const,
      url: "https://github.com/acme/webapp/pull/7",
    };
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        { kind: "fix", pr: samePr, run, stateDirectory: stateDir },
      ),
    ).toEqual({ action: "arbitrate", reason: "fix_no_push" });

    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        {
          kind: "fix",
          pr: { ...samePr, head_sha: SHA_B },
          run,
          stateDirectory: stateDir,
        },
      ),
    ).toEqual({ action: "close" });

    writeFileSync(
      join(stateDir, "runs", `${run.run_id}.json`),
      JSON.stringify({
        branch: "fix/pr-7",
        finished_at: TS_3,
        head_sha: SHA_B,
        kind: "fix",
        outcome: "pushed",
        pr: { number: 7, url: samePr.url },
        repo: REPO,
        run_id: run.run_id,
        summary: "Pushed fix",
        v: 1,
        work_id: run.work_id,
      }),
    );
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        { kind: "fix", pr: samePr, run, stateDirectory: stateDir },
      ),
    ).toEqual({ action: "close" });
  });

  test("reconcileRun runs hc kill -> finished -> hc rm and updates SQLite run state to closed", async () => {
    const base = mkdtempSync(join(tmpdir(), "reconcile-"));
    const db = openRegistry(join(base, "registry.sqlite"));
    const calls: string[] = [];
    const runTool: RunTool = (argv) => {
      calls.push(argv.join(" "));
      if (argv[1] === "get") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ state: "live", status: { state: "done" } }),
        });
      }
      if (argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: "t11", state: "finished" }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t11" }),
      });
    };
    try {
      const work = workId.githubIssue(REPO, 42);
      reserveRun(db, {
        kind: "ticket",
        now: TS_1,
        repo: REPO,
        runId: "20261231T220000Z-111111",
        sha: null,
        workId: work,
      });
      const run: RunRow = {
        attempt: 1,
        kind: "ticket",
        repo: REPO,
        run_id: "20261231T220000Z-111111",
        sha: null,
        started_at: TS_1,
        state: "active",
        terminal_id: "t11",
        updated_at: TS_1,
        verdict: null,
        work_id: work,
      };
      const pr = {
        ci: "pass" as const,
        head_sha: SHA_A,
        number: 50,
        review: "pending" as const,
        url: "https://github.com/acme/webapp/pull/50",
      };
      const decision = await reconcileRun(
        { kind: "ticket", pr, run, stateDirectory: base },
        db,
        captureIo({ runTool }),
      );
      expect(decision).toEqual({ action: "close" });
      expect(calls).toEqual([
        "hc get t11 --json",
        "hc kill t11 --json",
        "hc rm t11 --json",
      ]);
      const row = db
        .query<{ state: string }, [string]>(
          "SELECT state FROM runs WHERE run_id = ?",
        )
        .get(run.run_id);
      expect(row?.state).toBe("closed");
    } finally {
      db.close();
    }
  });
});

async function setupLaunchFixture(): Promise<{
  readonly env: Readonly<Record<string, string>>;
  readonly ticket: TicketItem;
  readonly pr: PullRequestItem;
  readonly tool: ReturnType<typeof tick>;
  readonly launchedArgvs: (readonly string[])[];
  readonly hybridTool: RunTool;
}> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tick-launch-")));
  const gitRepo = await initGitRepo(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `max_active = 2
[repos."acme/webapp"]
checkout = "${gitRepo.path}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 1
ticket_template = "agy"
`,
  );
  const env = {
    HOME: base,
    XDG_CONFIG_HOME: join(base, "cfg"),
    XDG_STATE_HOME: join(base, "state"),
  };
  const ticket: TicketItem = {
    blocked_by: [],
    key: "#42",
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: "Build launch",
    tracker: "github",
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/issues/42",
    work_id: workId.githubIssue(REPO, 42),
  };
  const pr: PullRequestItem = {
    author: "alice",
    base_ref: "main",
    ci: "fail",
    forge: "github",
    head_ref: "fix/pr-9",
    head_sha: gitRepo.sha,
    is_draft: false,
    mergeable: "conflicting",
    my_review: null,
    number: 9,
    repo: REPO,
    review_decision: "changes-needed",
    state: "open",
    title: "Fix PR",
    unresolved_threads: 2,
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/pull/9",
    work_id: workId.githubPullRequest(REPO, 9),
  };
  const launchedArgvs: (readonly string[])[] = [];
  const hybridTool: RunTool = (argv, options) => {
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      launchedArgvs.push(argv);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t77",
          first_message: { sent: true, started: true, turn: 0 },
        }),
      });
    }
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    return gitOnlyRunTool(argv, options);
  };
  return {
    env,
    hybridTool,
    launchedArgvs,
    pr,
    ticket,
    tool: tick(makeSources(ticket, pr)),
  };
}

describe("cockpit-tick launch, fix, close, reply", () => {
  test("launches a ticket with worktree, labels, precondition check, and refuses stale/duplicate/bad-sha", async () => {
    const { env, hybridTool, launchedArgvs, pr, ticket, tool } =
      await setupLaunchFixture();
    const run = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env, runTool: hybridTool }));

    expect(
      await run([
        "launch",
        "--kind",
        "ticket",
        "--id",
        ticket.work_id,
        "--if-updated-at",
        TS_1,
      ]),
    ).toBe(5);
    expect(
      await run([
        "launch",
        "--kind",
        "ticket",
        "--id",
        ticket.work_id,
        "--if-updated-at",
        TS_2,
        "--space",
        "sp-1",
        "--tab",
        "tb-1",
      ]),
    ).toBe(0);
    expect(launchedArgvs).toHaveLength(1);
    const argv = launchedArgvs[0] ?? [];
    expect(argv).toContain("herdr.space=sp-1");
    expect(argv).toContain("herdr.tab=tb-1");
    expect(argv).toContain(`work.id=${ticket.work_id}`);
    expect(argv).toContain("work.kind=ticket");
    expect(argv).toContain(`work.repo=${REPO}`);
    const nameIndex = argv.indexOf("--name");
    expect(argv[nameIndex + 1]).toBe("ticket-42");
    const cwdIndex = argv.indexOf("--cwd");
    expect(argv[cwdIndex + 1]?.endsWith("/issue-42")).toBe(true);
    expect(
      await run(["launch", "--kind", "ticket", "--id", ticket.work_id]),
    ).toBe(5);
    expect(await run(["fix", "--id", pr.work_id, "--if-sha", SHA_B])).toBe(5);
  });

  test("launches a Linear ticket using PRJ-NNN branch and worktree name", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "tick-linear-")));
    const gitRepo = await initGitRepo(base);
    const cfgDir = join(base, "cfg", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `max_active = 2
[repos."acme/webapp"]
checkout = "${gitRepo.path}"
forge = "github"
tracker = "linear"
public = false
trusted = true
max_active = 1
ticket_template = "agy"
[repos."acme/webapp".linear]
workspace = "acme"
team = "PRJ"
`,
    );
    const env = {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    };
    const linearWorkId = workId.linear("PRJ-123");
    if (linearWorkId === null) {
      throw new Error("expected valid linear work id");
    }
    const linearTicket: TicketItem = {
      blocked_by: [],
      key: "PRJ-123",
      priority: "P1",
      repo: REPO,
      state: "ready",
      title: "Linear task",
      tracker: "linear",
      updated_at: TS_2,
      url: "https://linear.app/acme/issue/PRJ-123",
      work_id: linearWorkId,
    };
    const launchedArgvs: (readonly string[])[] = [];
    const hybridTool: RunTool = (argv, options) => {
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "run") {
        launchedArgvs.push(argv);
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            address: "t78",
            first_message: { sent: true, started: true, turn: 0 },
          }),
        });
      }
      if (argv[0] === "herdr-app") {
        return Promise.resolve({
          kind: "missing",
          message: "herdr-app disabled in test",
        });
      }
      return gitOnlyRunTool(argv, options);
    };
    const tool = tick({
      getPullRequest: () => Promise.reject(new Error("unused")),
      listReviews: () => Promise.reject(new Error("unused")),
      listTickets: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [linearTicket],
          observed_at: TS_2,
          source: `tracker:${REPO}`,
          v: 1,
        }),
    });
    expect(
      await tool(
        ["launch", "--kind", "ticket", "--id", linearTicket.work_id],
        captureIo({ env, runTool: hybridTool }),
      ),
    ).toBe(0);
    const argv = launchedArgvs[0] ?? [];
    const nameIndex = argv.indexOf("--name");
    expect(argv[nameIndex + 1]).toBe("ticket-prj-123");
    const cwdIndex = argv.indexOf("--cwd");
    expect(argv[cwdIndex + 1]?.endsWith("/PRJ-123")).toBe(true);
  });

  test("creates a dedicated worktree space via herdr-app when --space is omitted and closes the placeholder tab", async () => {
    const { env, hybridTool, launchedArgvs, ticket, tool } =
      await setupLaunchFixture();
    const appCalls: (readonly string[])[] = [];
    let adopted = false;
    const withApp: RunTool = (argv, options) => {
      if (argv[0] === "herdr-app") {
        appCalls.push(argv);
        if (argv[1] === "ls") {
          const spaces = adopted
            ? [
                {
                  folder: "/tmp/unused",
                  id: "sp-wt",
                  tabs: [
                    { id: "tb-init", terminals: [{ terminal: "t0" }] },
                    { id: "tb-agent", terminals: [{ terminal: "t77" }] },
                  ],
                },
              ]
            : [];
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({ spaces }),
          });
        }
        if (argv[1] === "do" && argv[2] === "space.new") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({
              space: "sp-wt",
              tab: "tb-init",
              terminal: "t0",
            }),
          });
        }
        if (argv[1] === "do" && argv[2] === "tab.close") {
          return Promise.resolve({ kind: "ok", stderr: "", stdout: "{}" });
        }
      }
      if (argv[0] === "hc" && argv[1] === "run") {
        adopted = true;
      }
      return hybridTool(argv, options);
    };
    expect(
      await tool(
        ["launch", "--kind", "ticket", "--id", ticket.work_id],
        captureIo({ env, runTool: withApp }),
      ),
    ).toBe(0);
    const launchArgv = launchedArgvs[0] ?? [];
    expect(launchArgv).toContain("herdr.space=sp-wt");
    expect(launchArgv.some((arg) => arg.startsWith("herdr.tab="))).toBe(false);
    expect(
      appCalls.some(
        (call) =>
          call[1] === "do" &&
          call[2] === "space.new" &&
          (call[3] ?? "").includes('"#42"') &&
          (call[3] ?? "").includes("/issue-42"),
      ),
    ).toBe(true);
    expect(
      appCalls.some(
        (call) =>
          call[1] === "do" &&
          call[2] === "tab.close" &&
          (call[3] ?? "").includes('"tb-init"'),
      ),
    ).toBe(true);
  });

  test("reply enforces #1075 invariants: recovers interrupted sending and never overwrites applied", async () => {
    const base = mkdtempSync(join(tmpdir(), "tick-reply-"));
    const env = { HOME: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base };
    const dbPath = join(base, "herdr-cockpit", "registry.sqlite");
    const db = openRegistry(dbPath);
    writeDelivery(db, {
      fingerprint: "fp-stuck",
      itemId: "item-1",
      now: TS_1,
      sentAt: TS_1,
      state: "sending",
    });
    db.close();
    const runTool: RunTool = (argv) =>
      Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify(
          argv[1] === "get"
            ? { state: "live", status: { state: "idle" } }
            : { sent: true },
        ),
      });
    const tool = tick({
      getPullRequest: () => Promise.reject(new Error("unused")),
      listReviews: () => Promise.reject(new Error("unused")),
      listTickets: () => Promise.reject(new Error("unused")),
    });
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env, runTool }));

    expect(
      await call([
        "reply",
        "--id",
        "i",
        "--terminal",
        "t1",
        "--fingerprint",
        "fp-e",
        "--answer",
        "   ",
      ]),
    ).toBe(2);
    expect(
      await call([
        "reply",
        "--id",
        "item-1",
        "--terminal",
        "t1",
        "--fingerprint",
        "fp-stuck",
        "--answer",
        "yes",
      ]),
    ).toBe(6);
    expect(
      await call([
        "reply",
        "--id",
        "item-1",
        "--terminal",
        "t1",
        "--fingerprint",
        "fp-stuck",
        "--answer",
        "yes",
        "--confirm-retry",
      ]),
    ).toBe(0);
    expect(
      await call([
        "reply",
        "--id",
        "item-1",
        "--terminal",
        "t1",
        "--fingerprint",
        "fp-stuck",
        "--answer",
        "again",
        "--confirm-retry",
      ]),
    ).toBe(5);
    const dbCheck = openRegistry(dbPath);
    try {
      expect(readDelivery(dbCheck, "fp-stuck")?.state).toBe("applied");
      expect(recoverInterruptedDeliveries(dbCheck, TS_3)).toBe(0);
    } finally {
      dbCheck.close();
    }
  });

  test("reply refuses blocked permissions and records timeout as uncertain", async () => {
    const base = mkdtempSync(join(tmpdir(), "tick-reply-err-"));
    const env = { HOME: base, XDG_CONFIG_HOME: base, XDG_STATE_HOME: base };
    const dbPath = join(base, "herdr-cockpit", "registry.sqlite");
    let status = "blocked";
    const sendResult: ToolResult = { kind: "timeout" };
    const runTool: RunTool = (argv) =>
      Promise.resolve(
        argv[1] === "get"
          ? {
              kind: "ok",
              stderr: "",
              stdout: JSON.stringify({
                state: "live",
                status: { state: status },
              }),
            }
          : sendResult,
      );
    const tool = tick({
      getPullRequest: () => Promise.reject(new Error("unused")),
      listReviews: () => Promise.reject(new Error("unused")),
      listTickets: () => Promise.reject(new Error("unused")),
    });
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env, runTool }));

    expect(
      await call([
        "reply",
        "--id",
        "item-2",
        "--terminal",
        "t2",
        "--fingerprint",
        "fp-perm",
        "--answer",
        "approve",
      ]),
    ).toBe(5);
    status = "idle";
    expect(
      await call([
        "reply",
        "--id",
        "item-3",
        "--terminal",
        "t3",
        "--fingerprint",
        "fp-to",
        "--answer",
        "hi",
      ]),
    ).toBe(6);
    const dbCheck = openRegistry(dbPath);
    try {
      expect(readDelivery(dbCheck, "fp-to")?.state).toBe("uncertain");
    } finally {
      dbCheck.close();
    }
  });
});

async function setupMyPrFixFixture(): Promise<{
  readonly env: Readonly<Record<string, string>>;
  readonly gitSha: Sha;
  readonly prWork: ReturnType<typeof workId.githubPullRequest>;
  readonly myPr: PullRequestItem;
  readonly hybridTool: RunTool;
  readonly launchedArgvs: (readonly string[])[];
  readonly setPr: (pr: PullRequestItem) => void;
  readonly tool: ReturnType<typeof tick>;
}> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tick-fix-mine-")));
  const gitRepo = await initGitRepo(base);
  await realRunTool(["git", "checkout", "-b", "feat/my-conflict-pr"], {
    cwd: gitRepo.path,
    timeoutMs: 10_000,
  });
  await realRunTool(["git", "checkout", "main"], {
    cwd: gitRepo.path,
    timeoutMs: 10_000,
  });
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `max_active = 2
[repos."acme/webapp"]
checkout = "${gitRepo.path}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 1
ticket_template = "agy"
`,
  );
  const prWork = workId.githubPullRequest(REPO, 44);
  const myPr: PullRequestItem = {
    author: "fixture-me",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: "feat/my-conflict-pr",
    head_sha: gitRepo.sha,
    is_draft: false,
    mergeable: "conflicting",
    my_review: null,
    number: 44,
    repo: REPO,
    review_decision: "none",
    state: "open",
    title: "Update config defaults",
    unresolved_threads: 2,
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/pull/44",
    work_id: prWork,
  };
  let currentPr = myPr;
  const launchedArgvs: (readonly string[])[] = [];
  const hybridTool: RunTool = (argv, options) => {
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      launchedArgvs.push(argv);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t91",
          first_message: { sent: true, started: true, turn: 0 },
        }),
      });
    }
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    return gitOnlyRunTool(argv, options);
  };
  const empty = (
    source: string,
  ): Promise<{
    complete: true;
    errors: readonly never[];
    items: readonly never[];
    observed_at: Timestamp;
    source: string;
    v: 1;
  }> =>
    Promise.resolve({
      complete: true,
      errors: [],
      items: [],
      observed_at: TS_2,
      source,
      v: 1,
    });
  const prEnvelope = (): Promise<{
    complete: true;
    errors: readonly never[];
    items: readonly PullRequestItem[];
    observed_at: Timestamp;
    source: string;
    v: 1;
  }> =>
    Promise.resolve({
      complete: true,
      errors: [],
      items: [currentPr],
      observed_at: TS_2,
      source: `forge:${REPO}`,
      v: 1,
    });
  const tool = tick({
    getPullRequest: prEnvelope,
    listMyPullRequests: prEnvelope,
    listReviews: () => empty(`forge:${REPO}`),
    listTickets: () => empty(`tracker:${REPO}`),
  });
  return {
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    gitSha: gitRepo.sha,
    hybridTool,
    launchedArgvs,
    myPr,
    prWork,
    setPr: (pr: PullRequestItem): void => {
      currentPr = pr;
    },
    tool,
  };
}

describe("cockpit-tick fix on author:@me PRs (#31)", () => {
  test("accepts an author:@me PR, reuses head_ref branch, injects conflict/threads/CI motifs into prompt, and refuses merged PRs", async () => {
    const fixture = await setupMyPrFixFixture();
    const io = captureIo({ env: fixture.env, runTool: fixture.hybridTool });
    expect(
      await fixture.tool(
        ["fix", "--id", fixture.prWork, "--if-sha", fixture.gitSha],
        io,
      ),
    ).toBe(0);
    expect(fixture.launchedArgvs).toHaveLength(1);
    const argv = fixture.launchedArgvs[0] ?? [];
    expect(
      argv[argv.indexOf("--cwd") + 1]?.endsWith("/feat-my-conflict-pr"),
    ).toBe(true);
    const prompt = argv[argv.indexOf("--") + 2] ?? "";
    expect(prompt).toContain("merge conflict with main");
    expect(prompt).toContain("2 unresolved review threads");
    expect(prompt).toContain("CI: pass");
    expect(prompt).toContain("Mergeable: conflicting");
    expect(prompt).toContain("Review: none");
    expect(prompt).toContain("Unresolved threads: 2");

    fixture.setPr({ ...fixture.myPr, state: "merged" });
    const mergedIo = captureIo({
      env: fixture.env,
      runTool: fixture.hybridTool,
    });
    expect(
      await fixture.tool(
        ["fix", "--id", fixture.prWork, "--if-sha", fixture.gitSha],
        mergedIo,
      ),
    ).toBe(5);
    expect(mergedIo.stderr()).toContain("is merged");
  });
});

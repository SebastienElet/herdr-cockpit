import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunRow, Sources, State } from "../../src/tick/types.ts";
import { autoDispatch, runWatch } from "../../src/tick/watch.ts";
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
import { AUDIT_FILE } from "../../src/arbitrate/store.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { evaluateClosure } from "../../src/tick/lifecycle.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import packageJson from "../../package.json" with { type: "json" };
import { runTool as realRunTool } from "../../src/process.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/repo-a") ?? fail("repo");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts2");
const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

interface AuditRecord {
  readonly at: string;
  readonly event: string;
  readonly repo: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

interface AutoRepoFixture {
  readonly base: string;
  readonly sha: Sha;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
  readonly auditPath: string;
}

async function initGitRepo(base: string): Promise<{ path: string; sha: Sha }> {
  const repoDir = join(base, "repo-a");
  mkdirSync(repoDir, { recursive: true });
  const runGit = async (args: readonly string[]): Promise<string> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
    return res.stdout.trim();
  };
  await runGit(["init", "-b", "main"]);
  await runGit(["config", "user.email", "probe@example.test"]);
  await runGit(["config", "user.name", "Probe"]);
  writeFileSync(join(repoDir, "README.md"), "repo-a\n");
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);
  const head = await runGit(["rev-parse", "HEAD"]);
  return { path: realpathSync(repoDir), sha: parseSha(head) ?? fail("sha") };
}

async function setupAutoRepo(
  options: Readonly<{ autoReview?: boolean; autoTickets?: boolean }> = {},
): Promise<AutoRepoFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "requested-stop-")));
  const repo = await initGitRepo(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = false
max_active = 2
max_launches_per_tick = 2

[repos."acme/repo-a"]
checkout = "${repo.path}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = ${options.autoTickets ?? true}
auto_review = ${options.autoReview ?? false}
`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    auditPath: join(stateDir, AUDIT_FILE),
    base,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    sha: repo.sha,
    stateDir,
    statePath: join(stateDir, "state.json"),
  };
}

function makeTicket(number: number): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: `Ticket ${number}`,
    tracker: "github",
    updated_at: TS_1,
    url: `https://github.com/acme/repo-a/issues/${number}`,
    work_id: workId.githubIssue(REPO, number),
  };
}

function makeReview(number: number, sha: Sha): PullRequestItem {
  return {
    author: "alice",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_sha: sha,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number,
    repo: REPO,
    review_decision: "pending",
    state: "open",
    title: `Review PR ${number}`,
    unresolved_threads: 0,
    updated_at: TS_1,
    url: `https://github.com/acme/repo-a/pull/${number}`,
    work_id: workId.githubPullRequest(REPO, number),
  };
}

function makeSources(
  tickets: readonly TicketItem[],
  reviews: readonly PullRequestItem[] = [],
  myPullRequests: readonly PullRequestItem[] = [],
): Sources {
  return {
    getPullRequest: ({ number }) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [...reviews, ...myPullRequests].filter(
          (item) => item.number === number,
        ),
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listMyPullRequests: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: myPullRequests,
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: reviews,
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: tickets,
        observed_at: TS_2,
        source: `tracker:${REPO}`,
        v: 1,
      }),
  };
}

function seedActiveRun(
  dbPath: string,
  input: Readonly<{
    kind: "ticket" | "review";
    runId: string;
    sha?: Sha | null;
    terminalId: string;
    workId: ReturnType<typeof workId.githubIssue>;
  }>,
): void {
  const db = openRegistry(dbPath);
  try {
    reserveRun(db, {
      kind: input.kind,
      now: TS_1,
      repo: REPO,
      runId: input.runId,
      sha: input.sha ?? null,
      workId: input.workId,
    });
    updateRun(db, {
      now: TS_1,
      runId: input.runId,
      state: "active",
      terminalId: input.terminalId,
    });
  } finally {
    db.close();
  }
}

function readRunState(dbPath: string, runId: string): string | null {
  const db = openRegistry(dbPath);
  try {
    const row = db
      .query<{ state: string }, [string]>(
        "SELECT state FROM runs WHERE run_id = ?",
      )
      .get(runId);
    return row?.state ?? null;
  } finally {
    db.close();
  }
}

function readPublishedState(statePath: string): State {
  const state = JSON.parse(readFileSync(statePath, "utf8")) as State;
  expect(validateState(state), JSON.stringify(validateState.errors)).toBe(true);
  return state;
}

function readAuditRecords(auditPath: string): AuditRecord[] {
  return readFileSync(auditPath, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditRecord);
}

function makeCloseLaunchTool(): {
  readonly launchedWorkIds: readonly string[];
  readonly runTool: RunTool;
} {
  const launchedWorkIds: string[] = [];
  const runTool: RunTool = (argv, options) => {
    if (argv[0] === "git") {
      return realRunTool(argv, options);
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
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      const label = argv.find((arg) => arg.startsWith("work.id=")) ?? "";
      launchedWorkIds.push(label.slice("work.id=".length));
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: `t-new-${launchedWorkIds.length}`,
          first_message: { sent: true },
        }),
      });
    }
    return Promise.resolve({
      code: 1,
      kind: "failed",
      stderr: `unexpected ${argv.join(" ")}`,
      stdout: "",
    });
  };
  return { launchedWorkIds, runTool };
}

function makeInterruptTool(getStatus: () => string): RunTool {
  return (argv) => {
    if (argv[0] === "hc" && argv[1] === "interrupt") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ interrupted: argv[2] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          terminals: [{ address: "t3", state: "live", status: getStatus() }],
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          state: "live",
          status: { state: getStatus() },
        }),
      });
    }
    return Promise.resolve({
      code: 1,
      kind: "failed",
      stderr: `unexpected ${argv.join(" ")}`,
      stdout: "",
    });
  };
}

describe("requested stop: close --state abandoned and interrupt (#23)", () => {
  test("close --state abandoned suppresses auto-relaunch in once/autoDispatch/watch until explicit launch, while to_resume stays queueable", async () => {
    const fixture = await setupAutoRepo({ autoTickets: true });
    const [issue20, issue21] = [makeTicket(20), makeTicket(21)] as const;
    seedActiveRun(fixture.dbPath, {
      kind: "ticket",
      runId: "20261231T220000Z-aa0020",
      terminalId: "t2",
      workId: issue20.work_id,
    });
    seedActiveRun(fixture.dbPath, {
      kind: "ticket",
      runId: "20261231T220000Z-aa0021",
      terminalId: "t21",
      workId: issue21.work_id,
    });

    const { launchedWorkIds, runTool } = makeCloseLaunchTool();
    const sources = makeSources([issue20, issue21]);
    const tool = tick(sources);
    const makeIo = (): ReturnType<typeof captureIo> =>
      captureIo({
        env: fixture.env,
        now: () => new Date("2026-12-31T22:05:00.000Z"),
        runTool,
      });

    for (const [terminal, fp, state] of [
      ["t2", "deadbeef00000020", "abandoned"],
      ["t21", "deadbeef00000021", "to_resume"],
    ] as const) {
      expect(
        await tool(
          [
            "close",
            "--terminal",
            terminal,
            "--fingerprint",
            fp,
            "--state",
            state,
          ],
          makeIo(),
        ),
      ).toBe(0);
    }

    expect(await tool(["once", "--json"], makeIo())).toBe(0);
    const published = readPublishedState(fixture.statePath);
    expect({
      interventions: published.interventions,
      queue: published.queue.map((entry) => entry.work_id),
    }).toEqual({ interventions: [], queue: [issue21.work_id] });

    expect(await autoDispatch(sources, makeIo())).toBe(1);
    expect(
      await runWatch(
        {
          checkCore: () => true,
          intervalMs: 1000,
          maxCycles: 2,
          sleep: () => Promise.resolve(),
        },
        sources,
        makeIo(),
      ),
    ).toBe(0);
    expect(launchedWorkIds).toEqual([issue21.work_id]);

    expect(
      await tool(
        ["launch", "--kind", "ticket", "--id", issue20.work_id],
        makeIo(),
      ),
    ).toBe(0);
    expect(launchedWorkIds).toEqual([issue21.work_id, issue20.work_id]);
    expect(
      readAuditRecords(fixture.auditPath).find(
        (entry) => entry.detail.run_id === "20261231T220000Z-aa0020",
      ),
    ).toMatchObject({
      detail: {
        fingerprint: "deadbeef00000020",
        run_id: "20261231T220000Z-aa0020",
        state: "abandoned",
        terminal_id: "t2",
        work_id: issue20.work_id,
      },
      event: "intervention_closed",
      repo: REPO,
    });
    expect(statSync(fixture.auditPath).mode & 0o777).toBe(0o600);
  });

  test("close --state abandoned also suppresses auto-relaunch for reviews", async () => {
    const fixture = await setupAutoRepo({
      autoReview: true,
      autoTickets: false,
    });
    const review = makeReview(14, fixture.sha);
    seedActiveRun(fixture.dbPath, {
      kind: "review",
      runId: "20261231T220000Z-rr0014",
      sha: fixture.sha,
      terminalId: "t14",
      workId: review.work_id,
    });

    const { launchedWorkIds, runTool } = makeCloseLaunchTool();
    const sources = makeSources([], [review]);
    const tool = tick(sources);
    expect(
      await tool(
        [
          "close",
          "--terminal",
          "t14",
          "--fingerprint",
          "deadbeef00000014",
          "--state",
          "abandoned",
        ],
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(
      await tool(["once", "--json"], captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    expect(
      await autoDispatch(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    expect(readPublishedState(fixture.statePath).queue).toEqual([]);
    expect(launchedWorkIds).toEqual([]);
  });

  test("interrupt marks run abandoned, writes audit log, and suppresses Terminé sans PR and blocking interventions on idle/done/error", async () => {
    const fixture = await setupAutoRepo({ autoTickets: true });
    const issue30 = makeTicket(30);
    seedActiveRun(fixture.dbPath, {
      kind: "ticket",
      runId: "20261231T220000Z-bb0030",
      terminalId: "t3",
      workId: issue30.work_id,
    });

    let terminalStatus = "working";
    const runTool = makeInterruptTool(() => terminalStatus);
    const sources = makeSources([issue30]);
    const tool = tick(sources);
    const interruptIo = captureIo({ env: fixture.env, runTool });

    expect(
      await tool(
        ["interrupt", "--terminal", "t3", "--fingerprint", "cafebabe00000030"],
        interruptIo,
      ),
    ).toBe(0);
    expect(JSON.parse(interruptIo.stdout())).toMatchObject({
      fingerprint: "cafebabe00000030",
      interrupted: "t3",
      run_id: "20261231T220000Z-bb0030",
      state: "abandoned",
      v: 1,
    });
    expect(readRunState(fixture.dbPath, "20261231T220000Z-bb0030")).toBe(
      "abandoned",
    );
    expect(
      readAuditRecords(fixture.auditPath).map(({ at: _at, ...rest }) => rest),
    ).toEqual([
      {
        detail: {
          cockpit_version: packageJson.version,
          fingerprint: "cafebabe00000030",
          harness_fingerprint: null,
          run_id: "20261231T220000Z-bb0030",
          state: "abandoned",
          terminal_id: "t3",
          work_id: issue30.work_id,
        },
        event: "intervention_interrupted",
        repo: REPO,
      },
    ]);
    expect(statSync(fixture.auditPath).mode & 0o777).toBe(0o600);

    for (const nextStatus of ["idle", "done", "error", "blocked"]) {
      terminalStatus = nextStatus;
      for (const argv of [
        ["once", "--json"],
        ["once", "--read-only", "--json"],
      ]) {
        expect(await tool(argv, captureIo({ env: fixture.env, runTool }))).toBe(
          0,
        );
        expect(readPublishedState(fixture.statePath)).toMatchObject({
          interventions: [],
          queue: [],
        });
      }
    }

    expect(
      await autoDispatch(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
  });

  test("evaluateClosure keeps abandoned runs without raising arbitration", () => {
    const abandonedRun: RunRow = {
      attempt: 1,
      kind: "ticket",
      repo: REPO,
      run_id: "20261231T220000Z-bb0030",
      sha: null,
      started_at: TS_1,
      state: "abandoned",
      terminal_id: "t3",
      updated_at: TS_2,
      verdict: null,
      work_id: workId.githubIssue(REPO, 30),
    };
    expect(
      evaluateClosure(
        { state: "live", status: "done" },
        { kind: "ticket", run: abandonedRun, stateDirectory: "" },
      ),
    ).toEqual({ action: "keep" });
  });

  test("interrupt fails closed on hc error without mutating runs or writing audit", async () => {
    const fixture = await setupAutoRepo({ autoTickets: true });
    const issue31 = makeTicket(31);
    seedActiveRun(fixture.dbPath, {
      kind: "ticket",
      runId: "20261231T220000Z-bb0031",
      terminalId: "t31",
      workId: issue31.work_id,
    });

    const tool = tick(makeSources([issue31]));
    const code = await tool(
      ["interrupt", "--terminal", "t31", "--fingerprint", "cafebabe00000031"],
      captureIo({
        env: fixture.env,
        runTool: () =>
          Promise.resolve({
            code: 1,
            kind: "failed",
            stderr: "core unavailable",
            stdout: "",
          }),
      }),
    );
    expect(code).toBe(3);
    expect(readRunState(fixture.dbPath, "20261231T220000Z-bb0031")).toBe(
      "active",
    );
    expect(existsSync(fixture.auditPath)).toBe(false);
  });

  test("concurrent interrupt during once collection does not raise Terminé sans PR during reconcile", async () => {
    const fixture = await setupAutoRepo({ autoTickets: true });
    const issue32 = makeTicket(32);
    seedActiveRun(fixture.dbPath, {
      kind: "ticket",
      runId: "20261231T220000Z-bb0032",
      terminalId: "t32",
      workId: issue32.work_id,
    });

    const runTool: RunTool = (argv) => {
      if (argv[0] === "hc" && argv[1] === "interrupt") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ interrupted: "t32" }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            terminals: [{ address: "t32", state: "live", status: "done" }],
          }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ state: "live", status: { state: "done" } }),
      });
    };

    let interrupted = false;
    const sources: Sources = {
      ...makeSources([issue32]),
      listTickets: async () => {
        if (!interrupted) {
          interrupted = true;
          await tick(makeSources([issue32]))(
            [
              "interrupt",
              "--terminal",
              "t32",
              "--fingerprint",
              "cafebabe00000032",
            ],
            captureIo({ env: fixture.env, runTool }),
          );
        }
        return {
          complete: true,
          errors: [],
          items: [issue32],
          observed_at: TS_2,
          source: `tracker:${REPO}`,
          v: 1,
        };
      },
    };

    expect(
      await tick(sources)(
        ["once", "--json"],
        captureIo({ env: fixture.env, runTool }),
      ),
    ).toBe(0);
    expect(readPublishedState(fixture.statePath)).toMatchObject({
      interventions: [],
      queue: [],
    });
  });

  test("cockpit-tick watch never auto-launches fix or rebase when auto_rebase=false (default) even though conflicting PR is queued (#31, #38)", async () => {
    const fixture = await setupAutoRepo({
      autoReview: true,
      autoTickets: true,
    });
    const myConflictingPr: PullRequestItem = {
      ...makeReview(88, fixture.sha),
      author: "fixture-me",
      ci: "fail",
      head_ref: "feat/my-pr-88",
      mergeable: "conflicting",
      review_decision: "changes-needed",
      unresolved_threads: 3,
    };
    const launched: (readonly string[])[] = [];
    const runTool: RunTool = (argv) => {
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "run") {
        launched.push(argv);
      }
      return Promise.resolve({ kind: "ok", stderr: "", stdout: "{}" });
    };
    const sources = makeSources([], [], [myConflictingPr]);
    const io = captureIo({ env: fixture.env, runTool });

    expect(
      await runWatch(
        {
          checkCore: () => true,
          intervalMs: 1000,
          maxCycles: 1,
          sleep: () => Promise.resolve(),
        },
        sources,
        io,
      ),
    ).toBe(0);
    expect(launched).toHaveLength(0);
    expect(await autoDispatch(sources, io)).toBe(0);
    const state = readPublishedState(fixture.statePath);
    expect(state.my_pull_requests).toMatchObject([
      {
        ci: "fail",
        mergeable: "conflicting",
        number: 88,
        review: "changes-needed",
        unresolved_threads: 3,
      },
    ]);
    expect(state.queue).toMatchObject([
      {
        kind: "fix",
        launchable: true,
        wait_reason: null,
        work_id: myConflictingPr.work_id,
      },
    ]);
  });
});

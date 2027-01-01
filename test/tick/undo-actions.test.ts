import type { Repo, Timestamp } from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { parseRepo, parseTimestamp, workId } from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import { AUDIT_FILE } from "../../src/arbitrate/store.ts";
import type { RunTool } from "../../src/process.ts";
import { autoDispatch } from "../../src/tick/watch.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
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

interface UndoFixture {
  readonly auditPath: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly statePath: string;
}

async function setupFixture(): Promise<UndoFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "undo-actions-")));
  const repoDir = join(base, "repo-a");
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
  writeFileSync(join(repoDir, "README.md"), "repo-a\n");
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);

  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = false
max_active = 2
max_launches_per_tick = 2

[repos."acme/repo-a"]
checkout = "${realpathSync(repoDir)}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = true
auto_review = false
`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    auditPath: join(stateDir, AUDIT_FILE),
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    statePath: join(stateDir, "state.json"),
  };
}

function seedRun(
  dbPath: string,
  input: Readonly<{
    runId: string;
    state: "active" | "closed" | "lost" | "abandoned";
    terminalId: string;
    ticketNumber: number;
  }>,
): void {
  const db = openRegistry(dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: input.runId,
      sha: null,
      workId: workId.githubIssue(REPO, input.ticketNumber),
    });
    updateRun(db, {
      now: TS_1,
      runId: input.runId,
      state: input.state,
      terminalId: input.terminalId,
    });
  } finally {
    db.close();
  }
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

function makeTicketSources(ticketNumber: number): Sources {
  const ticket = {
    blocked_by: [],
    key: `#${ticketNumber}`,
    priority: "P1" as const,
    repo: REPO,
    state: "ready" as const,
    title: `Ticket ${ticketNumber}`,
    tracker: "github" as const,
    updated_at: TS_1,
    url: `https://github.com/acme/repo-a/issues/${ticketNumber}`,
    work_id: workId.githubIssue(REPO, ticketNumber),
  };
  return {
    getPullRequest: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listMyPullRequests: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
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

function makeRestoreTestTool(): {
  readonly hcCalls: string[];
  readonly launchedWorkIds: string[];
  readonly runTool: RunTool;
} {
  const hcCalls: string[] = [];
  const launchedWorkIds: string[] = [];
  const runTool: RunTool = (argv, options) => {
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    if (argv[0] === "hc" && argv[1] === "ls") {
      hcCalls.push(argv.join(" "));
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      hcCalls.push(argv.join(" "));
      const label = argv.find((arg) => arg.startsWith("work.id=")) ?? "";
      launchedWorkIds.push(label.slice("work.id=".length));
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t52-relaunch",
          first_message: { sent: true },
        }),
      });
    }
    return gitOnlyRunTool(argv, options);
  };
  return { hcCalls, launchedWorkIds, runTool };
}

describe("undoable Stop and Clore engine actions (#52)", () => {
  test("close --defer-terminal stages abandoned without touching hc, and restore reverts run state and queueability", async () => {
    const fixture = await setupFixture();
    const runId = "20261231T220000Z-u00052";
    seedRun(fixture.dbPath, {
      runId,
      state: "lost",
      terminalId: "t52",
      ticketNumber: 52,
    });

    const { hcCalls, launchedWorkIds, runTool } = makeRestoreTestTool();
    const sources = makeTicketSources(52);
    const tool = tick(sources);

    const stageIo = captureIo({ env: fixture.env, runTool });
    expect(
      await tool(
        [
          "close",
          "--terminal",
          "t52",
          "--fingerprint",
          "fp-close-52",
          "--state",
          "abandoned",
          "--defer-terminal",
        ],
        stageIo,
      ),
    ).toBe(0);
    expect({
      auditExists: existsSync(fixture.auditPath),
      hcCalls,
      output: JSON.parse(stageIo.stdout()) as unknown,
      state: readRunState(fixture.dbPath, runId),
    }).toEqual({
      auditExists: false,
      hcCalls: [],
      output: {
        deferred: true,
        fingerprint: "fp-close-52",
        previous_state: "lost",
        run_id: runId,
        state: "abandoned",
        terminal: "t52",
        v: 1,
      },
      state: "abandoned",
    });

    const restoreIo = captureIo({ env: fixture.env, runTool });
    expect(
      await tool(
        [
          "restore",
          "--run",
          runId,
          "--state",
          "lost",
          "--fingerprint",
          "fp-close-52",
        ],
        restoreIo,
      ),
    ).toBe(0);
    expect(readRunState(fixture.dbPath, runId)).toBe("lost");
    expect(JSON.parse(restoreIo.stdout())).toEqual({
      fingerprint: "fp-close-52",
      restored: true,
      run_id: runId,
      state: "lost",
      v: 1,
    });

    expect(
      await tool(["once", "--json"], captureIo({ env: fixture.env, runTool })),
    ).toBe(0);
    const state = JSON.parse(readFileSync(fixture.statePath, "utf8")) as State;
    expect(state.queue.map((entry) => entry.work_id)).toEqual([
      workId.githubIssue(REPO, 52),
    ]);
    expect(
      await autoDispatch(sources, captureIo({ env: fixture.env, runTool })),
    ).toBe(1);
    expect(launchedWorkIds).toEqual([workId.githubIssue(REPO, 52)]);
  });

  test("interrupt --defer-terminal stages abandoned without calling hc interrupt, and finalizes cleanly when window expires", async () => {
    const fixture = await setupFixture();
    const runId = "20261231T220000Z-u00053";
    seedRun(fixture.dbPath, {
      runId,
      state: "active",
      terminalId: "t53",
      ticketNumber: 53,
    });

    const hcCalls: string[] = [];
    const runTool: RunTool = (argv) => {
      hcCalls.push(argv.join(" "));
      if (argv[0] === "hc" && argv[1] === "interrupt") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ interrupted: argv[2] }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    };

    const tool = tick(makeTicketSources(53));

    const stageIo = captureIo({ env: fixture.env, runTool });
    expect(
      await tool(
        [
          "interrupt",
          "--terminal",
          "t53",
          "--fingerprint",
          "fp-stop-53",
          "--defer-terminal",
        ],
        stageIo,
      ),
    ).toBe(0);
    expect(hcCalls).toEqual([]);
    expect(readRunState(fixture.dbPath, runId)).toBe("abandoned");
    expect(existsSync(fixture.auditPath)).toBe(false);
    expect(JSON.parse(stageIo.stdout())).toEqual({
      deferred: true,
      fingerprint: "fp-stop-53",
      previous_state: "active",
      run_id: runId,
      state: "abandoned",
      terminal: "t53",
      v: 1,
    });

    const finalIo = captureIo({ env: fixture.env, runTool });
    expect(
      await tool(
        ["interrupt", "--terminal", "t53", "--fingerprint", "fp-stop-53"],
        finalIo,
      ),
    ).toBe(0);
    expect(hcCalls).toEqual(["hc interrupt t53 --json"]);
    expect(readRunState(fixture.dbPath, runId)).toBe("abandoned");
    expect(existsSync(fixture.auditPath)).toBe(true);
    expect(JSON.parse(finalIo.stdout())).toEqual({
      fingerprint: "fp-stop-53",
      interrupted: "t53",
      run_id: runId,
      state: "abandoned",
      v: 1,
    });
  });

  test("interrupt --defer-terminal preserves closed runs and handles untracked terminals", async () => {
    const fixture = await setupFixture();
    const closedRunId = "20261231T220000Z-u00054";
    seedRun(fixture.dbPath, {
      runId: closedRunId,
      state: "closed",
      terminalId: "t54",
      ticketNumber: 54,
    });

    const tool = tick(makeTicketSources(54));
    const closedIo = captureIo({ env: fixture.env });
    expect(
      await tool(
        [
          "interrupt",
          "--terminal",
          "t54",
          "--fingerprint",
          "fp-closed-54",
          "--defer-terminal",
        ],
        closedIo,
      ),
    ).toBe(0);
    expect(readRunState(fixture.dbPath, closedRunId)).toBe("closed");
    expect(JSON.parse(closedIo.stdout())).toEqual({
      deferred: true,
      fingerprint: "fp-closed-54",
      previous_state: "closed",
      run_id: closedRunId,
      state: "closed",
      terminal: "t54",
      v: 1,
    });

    const untrackedIo = captureIo({ env: fixture.env });
    expect(
      await tool(
        [
          "interrupt",
          "--terminal",
          "t-untracked",
          "--fingerprint",
          "fp-untracked",
          "--defer-terminal",
        ],
        untrackedIo,
      ),
    ).toBe(0);
    expect(JSON.parse(untrackedIo.stdout())).toEqual({
      deferred: true,
      fingerprint: "fp-untracked",
      previous_state: null,
      run_id: null,
      state: null,
      terminal: "t-untracked",
      v: 1,
    });
  });

  test("close --defer-terminal rejects to_resume and restore refuses non-abandoned, missing, invalid, or superseded runs", async () => {
    const fixture = await setupFixture();
    const run1 = "20261231T220000Z-u00055a";
    const run2 = "20261231T220000Z-u00055b";
    seedRun(fixture.dbPath, {
      runId: run1,
      state: "abandoned",
      terminalId: "t55a",
      ticketNumber: 55,
    });

    const tool = tick(makeTicketSources(55));

    expect(
      await tool(
        [
          "close",
          "--terminal",
          "t55a",
          "--fingerprint",
          "fp-55",
          "--state",
          "to_resume",
          "--defer-terminal",
        ],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(2);

    expect(
      await tool(
        ["restore", "--run", run1, "--state", "abandoned"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(2);

    expect(
      await tool(
        ["restore", "--run", "missing-run", "--state", "active"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(5);

    const db = openRegistry(fixture.dbPath);
    try {
      reserveRun(db, {
        kind: "ticket",
        now: TS_2,
        repo: REPO,
        runId: run2,
        sha: null,
        workId: workId.githubIssue(REPO, 55),
      });
      updateRun(db, {
        now: TS_2,
        runId: run2,
        state: "active",
        terminalId: "t55b",
      });
    } finally {
      db.close();
    }

    expect(
      await tool(
        ["restore", "--run", run1, "--state", "active"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(5);
    expect(readRunState(fixture.dbPath, run1)).toBe("abandoned");

    expect(
      await tool(
        ["restore", "--run", run2, "--state", "lost"],
        captureIo({ env: fixture.env }),
      ),
    ).toBe(5);
    expect(readRunState(fixture.dbPath, run2)).toBe("active");
  });
});

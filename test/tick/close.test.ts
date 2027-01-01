import type { Repo, Sha, Timestamp } from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import { describe, expect, test } from "bun:test";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import type { RunRow } from "../../src/tick/types.ts";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { openRegistry } from "../../src/registry.ts";
import { reconcileRun } from "../../src/tick/lifecycle.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");

function unusedSources(): ReturnType<typeof tick> {
  return tick({
    getPullRequest: () => Promise.reject(new Error("unused")),
    listReviews: () => Promise.reject(new Error("unused")),
    listTickets: () => Promise.reject(new Error("unused")),
  });
}

function seedCloseEnv(
  terminalId: string,
  initialState: "active" | "lost" = "active",
): {
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly runId: string;
} {
  const base = mkdtempSync(join(tmpdir(), "tick-close-"));
  const env = {
    HOME: base,
    XDG_CONFIG_HOME: join(base, "cfg"),
    XDG_STATE_HOME: join(base, "state"),
  };
  const dbPath = join(base, "state", "herdr-cockpit", "registry.sqlite");
  const runId = "20261231T220000Z-c105e1";
  const db = openRegistry(dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId,
      sha: null,
      workId: workId.githubIssue(REPO, 24),
    });
    updateRun(db, {
      now: TS_1,
      runId,
      state: initialState,
      terminalId,
    });
  } finally {
    db.close();
  }
  return { dbPath, env, runId };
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

describe("cockpit-tick close", () => {
  test("closes a live terminal via hc kill -> hc rm and marks the run abandoned", async () => {
    const { dbPath, env, runId } = seedCloseEnv("t24");
    const calls: string[] = [];
    const runTool: RunTool = (argv) => {
      calls.push(argv.join(" "));
      if (argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: "t24", state: "finished" }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t24" }),
      });
    };
    const io = captureIo({ env, runTool });
    const code = await unusedSources()(
      [
        "close",
        "--terminal",
        "t24",
        "--fingerprint",
        "fp-live",
        "--state",
        "abandoned",
      ],
      io,
    );
    expect(code).toBe(0);
    expect(calls).toEqual(["hc kill t24 --json", "hc rm t24 --json"]);
    expect(readRunState(dbPath, runId)).toBe("abandoned");
    expect(JSON.parse(io.stdout())).toEqual({
      fingerprint: "fp-live",
      removed: "t24",
      run_id: runId,
      state: "abandoned",
      v: 1,
    });
  });

  test("closes a finished terminal still present in hc via hc kill -> hc rm and updates runs", async () => {
    const { dbPath, env, runId } = seedCloseEnv("t25");
    const calls: string[] = [];
    const runTool: RunTool = (argv) => {
      calls.push(argv.join(" "));
      if (argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            address: "t25",
            exit_code: 0,
            state: "finished",
          }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t25" }),
      });
    };
    const io = captureIo({ env, runTool });
    const code = await unusedSources()(
      [
        "close",
        "--terminal",
        "t25",
        "--fingerprint",
        "fp-finished",
        "--state",
        "to_resume",
      ],
      io,
    );
    expect(code).toBe(0);
    expect(calls).toEqual(["hc kill t25 --json", "hc rm t25 --json"]);
    expect(readRunState(dbPath, runId)).toBe("to_resume");
    expect(JSON.parse(io.stdout())).toEqual({
      fingerprint: "fp-finished",
      removed: "t25",
      run_id: runId,
      state: "to_resume",
      v: 1,
    });
  });

  test("closes a run when hc kill reports not_found (exit 3) without calling hc rm", async () => {
    const { dbPath, env, runId } = seedCloseEnv("t26", "lost");
    const calls: string[] = [];
    const runTool: RunTool = (argv) => {
      calls.push(argv.join(" "));
      return Promise.resolve({
        code: 3,
        kind: "failed",
        stderr: JSON.stringify({
          error: { kind: "not_found", message: "terminal t26 not found" },
        }),
        stdout: "",
      });
    };
    const io = captureIo({ env, runTool });
    const code = await unusedSources()(
      [
        "close",
        "--terminal",
        "t26",
        "--fingerprint",
        "fp-missing",
        "--state",
        "abandoned",
      ],
      io,
    );
    expect(code).toBe(0);
    expect(calls).toEqual(["hc kill t26 --json"]);
    expect(readRunState(dbPath, runId)).toBe("abandoned");
    expect(JSON.parse(io.stdout())).toEqual({
      fingerprint: "fp-missing",
      removed: "t26",
      run_id: runId,
      state: "abandoned",
      v: 1,
    });
  });

  test("closes a run when hc rm reports not_found (exit 3) after hc kill succeeds", async () => {
    const { dbPath, env, runId } = seedCloseEnv("t27");
    const calls: string[] = [];
    const runTool: RunTool = (argv) => {
      calls.push(argv.join(" "));
      if (argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: "t27", state: "finished" }),
        });
      }
      return Promise.resolve({
        code: 3,
        kind: "failed",
        stderr: JSON.stringify({
          error: { kind: "not_found", message: "terminal t27 not found" },
        }),
        stdout: "",
      });
    };
    const io = captureIo({ env, runTool });
    const code = await unusedSources()(
      [
        "close",
        "--terminal",
        "t27",
        "--fingerprint",
        "fp-rm-missing",
        "--state",
        "to_resume",
      ],
      io,
    );
    expect(code).toBe(0);
    expect(calls).toEqual(["hc kill t27 --json", "hc rm t27 --json"]);
    expect(readRunState(dbPath, runId)).toBe("to_resume");
    expect(JSON.parse(io.stdout())).toEqual({
      fingerprint: "fp-rm-missing",
      removed: "t27",
      run_id: runId,
      state: "to_resume",
      v: 1,
    });
  });

  test("is idempotent when called again after the terminal is already removed", async () => {
    const { dbPath, env, runId } = seedCloseEnv("t28");
    let removed = false;
    const runTool: RunTool = (argv) => {
      if (removed) {
        return Promise.resolve({
          code: 3,
          kind: "failed",
          stderr: "not_found",
          stdout: "",
        });
      }
      if (argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: "t28", state: "finished" }),
        });
      }
      removed = true;
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t28" }),
      });
    };
    const tool = unusedSources();
    const args = [
      "close",
      "--terminal",
      "t28",
      "--fingerprint",
      "fp-idem",
      "--state",
      "abandoned",
    ];
    expect(await tool(args, captureIo({ env, runTool }))).toBe(0);
    expect(await tool(args, captureIo({ env, runTool }))).toBe(0);
    expect(readRunState(dbPath, runId)).toBe("abandoned");
  });

  test("fails closed with EXIT.source without updating runs on real Core errors", async () => {
    const failureCases: readonly {
      readonly label: string;
      readonly runTool: RunTool;
    }[] = [
      {
        label: "hc kill timeout",
        runTool: () => Promise.resolve({ kind: "timeout" }),
      },
      {
        label: "hc kill unreachable socket (exit 1)",
        runTool: () =>
          Promise.resolve({
            code: 1,
            kind: "failed",
            stderr: "socket unreachable",
            stdout: "",
          }),
      },
      {
        label: "hc binary missing",
        runTool: () =>
          Promise.resolve({
            kind: "missing",
            message: "ENOENT: hc",
          }),
      },
      {
        label: "hc rm real failure (exit 1)",
        runTool: (argv): Promise<ToolResult> => {
          if (argv[1] === "kill") {
            return Promise.resolve({
              kind: "ok",
              stderr: "",
              stdout: JSON.stringify({ address: "t29", state: "finished" }),
            });
          }
          return Promise.resolve({
            code: 1,
            kind: "failed",
            stderr: "unavailable",
            stdout: "",
          });
        },
      },
    ];

    for (const failure of failureCases) {
      const { dbPath, env, runId } = seedCloseEnv("t29");
      const io = captureIo({ env, runTool: failure.runTool });
      const code = await unusedSources()(
        [
          "close",
          "--terminal",
          "t29",
          "--fingerprint",
          `fp-${failure.label}`,
          "--state",
          "abandoned",
        ],
        io,
      );
      expect(code).toBe(3);
      expect(io.stderr()).toContain("cockpit-tick:");
      expect(readRunState(dbPath, runId)).toBe("active");
    }
  });

  test("reconcileRun still marks a finished run closed if the terminal disappears (exit 3) during closeTerminal", async () => {
    const base = mkdtempSync(join(tmpdir(), "reconcile-gone-"));
    const db = openRegistry(join(base, "registry.sqlite"));
    const work = workId.githubIssue(REPO, 44);
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: "20261231T220000Z-444444",
      sha: null,
      workId: work,
    });
    const run: RunRow = {
      attempt: 1,
      kind: "ticket",
      repo: REPO,
      run_id: "20261231T220000Z-444444",
      sha: null,
      started_at: TS_1,
      state: "active",
      terminal_id: "t44",
      updated_at: TS_1,
      verdict: null,
      work_id: work,
    };
    const runTool: RunTool = (argv) => {
      if (argv[1] === "get") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ state: "finished" }),
        });
      }
      return Promise.resolve({
        code: 3,
        kind: "failed",
        stderr: "not_found",
        stdout: "",
      });
    };
    try {
      const decision = await reconcileRun(
        {
          kind: "ticket",
          pr: {
            ci: "pass",
            head_sha: SHA_A,
            number: 55,
            review: "pending",
            url: "https://github.com/acme/webapp/pull/55",
          },
          run,
          stateDirectory: base,
        },
        db,
        captureIo({ runTool }),
      );
      expect(decision).toEqual({ action: "close" });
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

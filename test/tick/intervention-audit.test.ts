import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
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
import { captureIo } from "../support.ts";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import packageJson from "../../package.json" with { type: "json" };
import { readHarnessFingerprint } from "../../src/tick/intervention-audit.ts";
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
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts2");

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

interface AuditRecord {
  readonly at: string;
  readonly event: string;
  readonly repo: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

interface Fixture {
  readonly base: string;
  readonly env: Readonly<Record<string, string>>;
  readonly dbPath: string;
  readonly statePath: string;
  readonly auditPath: string;
}

function makeFixture(
  options: Readonly<{ harnessContent?: string | undefined }> = {},
): Fixture {
  const base = mkdtempSync(join(tmpdir(), "herdr-audit-"));
  tempDirs.push(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `[repos."acme/webapp"]\ncheckout = "${base}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
  );
  if (options.harnessContent !== undefined) {
    mkdirSync(join(base, ".codex"), { recursive: true });
    writeFileSync(join(base, ".codex", "AGENTS.md"), options.harnessContent);
  }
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
    statePath: join(stateDir, "state.json"),
  };
}

function seedActiveRun(
  dbPath: string,
  input: Readonly<{
    runId: string;
    terminalId: string;
    issueNumber: number;
  }>,
): ReturnType<typeof workId.githubIssue> {
  const work = workId.githubIssue(REPO, input.issueNumber);
  const db = openRegistry(dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: input.runId,
      sha: null,
      workId: work,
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
  return work;
}

function readAudit(auditPath: string): AuditRecord[] {
  return readFileSync(auditPath, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditRecord);
}

function makeTicket(number: number): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority: "P1",
    repo: REPO,
    state: "started",
    title: `Ticket ${number}`,
    tracker: "github",
    updated_at: TS_2,
    url: `https://github.com/acme/webapp/issues/${number}`,
    work_id: workId.githubIssue(REPO, number),
  };
}

function makeSources(
  tickets: readonly TicketItem[],
  prs: readonly PullRequestItem[] = [],
): Sources {
  return {
    getPullRequest: ({ number }): ReturnType<Sources["getPullRequest"]> => {
      const found = prs.find((pr) => pr.number === number);
      return Promise.resolve({
        complete: true,
        errors: [],
        items: found === undefined ? [] : [found],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      });
    },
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
        items: [...tickets],
        observed_at: TS_2,
        source: `tracker:${REPO}`,
        v: 1,
      }),
  };
}

function makeReplyFlowTool(
  readState: () => "done" | "working" | "gone",
  onRemove: () => void,
): RunTool {
  return (argv): Promise<ToolResult> => {
    const current = readState();
    if (argv[0] === "hc" && argv[1] === "ls") {
      const terminals =
        current === "gone"
          ? []
          : [{ address: "t10", state: "live", status: current }];
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      if (current === "gone") {
        return Promise.resolve({
          code: 3,
          kind: "failed",
          stderr: "not found",
          stdout: "",
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          state: "live",
          status: { state: current },
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "send") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ sent: true }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "kill") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: "t10", state: "finished" }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "rm") {
      onRemove();
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t10" }),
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

function statusForPhase(
  phase: "blocked" | "working" | "done_with_pr",
  blockedStatus: string,
): string {
  if (phase === "blocked") {
    return blockedStatus;
  }
  if (phase === "working") {
    return "working";
  }
  return "done";
}

function makeCliUnblockTool(
  runs: readonly Readonly<{
    status: string;
    terminalId: string;
  }>[],
  controls: Readonly<{
    isClosed: (terminalId: string) => boolean;
    markClosed: (terminalId: string) => void;
    readPhase: () => "blocked" | "working" | "done_with_pr";
  }>,
): RunTool {
  return (argv): Promise<ToolResult> => {
    const phase = controls.readPhase();
    if (argv[0] === "hc" && argv[1] === "ls") {
      const terminals = runs
        .filter((item) => !controls.isClosed(item.terminalId))
        .map((item) => ({
          address: item.terminalId,
          state: "live",
          status: statusForPhase(phase, item.status),
        }));
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "get") {
      const target = argv[2] ?? "";
      const item = runs.find((entry) => entry.terminalId === target);
      const status = statusForPhase(phase, item?.status ?? "blocked");
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ state: "live", status: { state: status } }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "kill") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: argv[2], state: "finished" }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "rm") {
      controls.markClosed(argv[2] ?? "");
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: argv[2] }),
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

function writePrRunResult(
  base: string,
  input: Readonly<{
    runId: string;
    work: ReturnType<typeof workId.githubIssue>;
    prUrl: string;
  }>,
): void {
  const runsDir = join(base, "state", "herdr-cockpit", "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${input.runId}.json`),
    JSON.stringify({
      branch: "issue-20",
      finished_at: TS_2,
      head_sha: SHA_A,
      kind: "ticket",
      outcome: "pr_opened",
      pr: { number: 200, url: input.prUrl },
      repo: REPO,
      run_id: input.runId,
      summary: "Opened PR",
      v: 1,
      work_id: input.work,
    }),
  );
}

function assertReplyResumedClosedAudit(
  fixture: Fixture,
  expected: Readonly<{
    fingerprint: string;
    harness: string;
    runId: string;
    work: string;
  }>,
): void {
  expect(statSync(fixture.auditPath).mode & 0o777).toBe(0o600);
  const rawAudit = readFileSync(fixture.auditPath, "utf8");
  expect(rawAudit).not.toContain("SECRET_TOKEN");
  expect(rawAudit).not.toContain("please open PR");
  expect(rawAudit).not.toContain(fixture.base);

  const records = readAudit(fixture.auditPath);
  expect(records).toHaveLength(3);
  const shared = {
    cockpit_version: packageJson.version,
    fingerprint: expected.fingerprint,
    harness_fingerprint: expected.harness,
    run_id: expected.runId,
    terminal_id: "t10",
    work_id: expected.work,
  };
  expect(records[0]).toMatchObject({
    detail: { ...shared, delivery: "applied" },
    event: "intervention_replied",
    repo: REPO,
  });
  expect(records[1]).toMatchObject({
    detail: {
      ...shared,
      from_status: "waiting",
      state: "working",
      via: "reply",
    },
    event: "intervention_resumed",
    repo: REPO,
  });
  expect(records[2]).toMatchObject({
    detail: { ...shared, state: "to_resume" },
    event: "intervention_closed",
    repo: REPO,
  });
}

function seedBlockedRuns(dbPath: string): readonly Readonly<{
  issueNumber: number;
  runId: string;
  status: "blocked" | "auth" | "trust" | "error";
  terminalId: string;
  work: ReturnType<typeof workId.githubIssue>;
}>[] {
  const statuses = ["blocked", "auth", "trust", "error"] as const;
  return statuses.map((status, index) => {
    const issueNumber = 20 + index;
    const runId = `20261231T220000Z-bb002${index}`;
    const terminalId = `t2${index}`;
    const work = seedActiveRun(dbPath, { issueNumber, runId, terminalId });
    return { issueNumber, runId, status, terminalId, work };
  });
}

function makePr20(): PullRequestItem {
  return {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_sha: SHA_A,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number: 200,
    repo: REPO,
    review_decision: "pending",
    state: "open",
    title: "Fix 20",
    unresolved_threads: 0,
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/pull/200",
    work_id: workId.githubPullRequest(REPO, 200),
  };
}

function assertCliUnblockAudit(
  auditPath: string,
  runs: ReturnType<typeof seedBlockedRuns>,
  fpByTerminal: ReadonlyMap<string | null, string>,
): void {
  const records = readAudit(auditPath);
  expect(records).toHaveLength(4);
  for (const item of runs) {
    expect(
      records.find((record) => record.detail.terminal_id === item.terminalId),
    ).toMatchObject({
      detail: {
        cockpit_version: packageJson.version,
        fingerprint: fpByTerminal.get(item.terminalId),
        from_status: item.status,
        harness_fingerprint: null,
        run_id: item.runId,
        state: "working",
        terminal_id: item.terminalId,
        via: "cli",
        work_id: item.work,
      },
      event: "intervention_resumed",
      repo: REPO,
    });
  }
}

describe("intervention audit logging (#26)", () => {
  test("logs reply -> resumed -> close sequence with harness fingerprint, 0600 mode, and never persists --answer or local paths", async () => {
    const harnessText = "# Harness v2027\nRules.\n";
    const expectedHarness = `sha256:${createHash("sha256").update(harnessText).digest("hex")}`;
    const fixture = makeFixture({ harnessContent: harnessText });
    const runId = "20261231T220000Z-aa0010";
    const work = seedActiveRun(fixture.dbPath, {
      issueNumber: 10,
      runId,
      terminalId: "t10",
    });
    let currentState: "done" | "working" | "gone" = "done";
    const runTool = makeReplyFlowTool(
      () => currentState,
      () => {
        currentState = "gone";
      },
    );
    const tool = tick(makeSources([makeTicket(10)]));
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env: fixture.env, runTool }));

    expect(await call(["once", "--json"])).toBe(0);
    const state1 = JSON.parse(readFileSync(fixture.statePath, "utf8")) as State;
    const fingerprint =
      state1.interventions.find((item) => item.terminal_id === "t10")
        ?.fingerprint ?? fail("fingerprint");

    expect(
      await call([
        "reply",
        "--id",
        fingerprint,
        "--terminal",
        "t10",
        "--fingerprint",
        fingerprint,
        "--answer",
        "SECRET_TOKEN_sk_live_99999 please open PR now",
      ]),
    ).toBe(0);
    currentState = "working";
    expect(await call(["once", "--json"])).toBe(0);
    expect(await call(["once", "--json"])).toBe(0);
    expect(
      await call([
        "close",
        "--terminal",
        "t10",
        "--fingerprint",
        fingerprint,
        "--state",
        "to_resume",
      ]),
    ).toBe(0);
    expect(await call(["once", "--json"])).toBe(0);

    assertReplyResumedClosedAudit(fixture, {
      fingerprint,
      harness: expectedHarness,
      runId,
      work,
    });
  });

  test("logs intervention_resumed on direct CLI unblock (blocked/auth/trust/error -> working) and survives automatic terminal closure", async () => {
    const fixture = makeFixture();
    const runs = seedBlockedRuns(fixture.dbPath);
    const pr20 = makePr20();
    let phase: "blocked" | "working" | "done_with_pr" = "blocked";
    const closed: string[] = [];
    const runTool = makeCliUnblockTool(runs, {
      isClosed: (terminalId) => closed.includes(terminalId),
      markClosed: (terminalId) => {
        closed.push(terminalId);
      },
      readPhase: () => phase,
    });
    const tool = tick(
      makeSources(
        runs.map((item) => makeTicket(item.issueNumber)),
        [pr20],
      ),
    );
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env: fixture.env, runTool }));

    expect(await call(["once", "--json"])).toBe(0);
    const state1 = JSON.parse(readFileSync(fixture.statePath, "utf8")) as State;
    const fpByTerminal = new Map(
      state1.interventions
        .filter((item) => item.terminal_id !== null)
        .map((item) => [item.terminal_id, item.fingerprint]),
    );
    expect(fpByTerminal.size).toBe(4);
    expect(existsSync(fixture.auditPath)).toBe(false);

    phase = "working";
    expect(await call(["once", "--json"])).toBe(0);

    writePrRunResult(fixture.base, {
      prUrl: pr20.url,
      runId: runs[0]?.runId ?? fail("first"),
      work: runs[0]?.work ?? fail("first"),
    });
    phase = "done_with_pr";
    expect(await call(["once", "--json"])).toBe(0);
    expect(closed).toContain("t20");
    assertCliUnblockAudit(fixture.auditPath, runs, fpByTerminal);
  });

  test("logs intervention_interrupted with run correlation and fails closed when hc interrupt fails", async () => {
    const fixture = makeFixture();
    const runId = "20261231T220000Z-cc0030";
    const work = seedActiveRun(fixture.dbPath, {
      issueNumber: 30,
      runId,
      terminalId: "t30",
    });

    let shouldFail = true;
    const runTool: RunTool = () =>
      Promise.resolve(
        shouldFail
          ? { code: 1, kind: "failed", stderr: "core unavailable", stdout: "" }
          : {
              kind: "ok",
              stderr: "",
              stdout: JSON.stringify({ interrupted: "t30" }),
            },
      );
    const tool = tick(makeSources([]));
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env: fixture.env, runTool }));

    expect(
      await call([
        "interrupt",
        "--terminal",
        "t30",
        "--fingerprint",
        "cafebabe00000030",
      ]),
    ).toBe(3);
    expect(existsSync(fixture.auditPath)).toBe(false);

    shouldFail = false;
    expect(
      await call([
        "interrupt",
        "--terminal",
        "t30",
        "--fingerprint",
        "cafebabe00000030",
      ]),
    ).toBe(0);
    expect(statSync(fixture.auditPath).mode & 0o777).toBe(0o600);
    const records = readAudit(fixture.auditPath);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      detail: {
        cockpit_version: packageJson.version,
        fingerprint: "cafebabe00000030",
        harness_fingerprint: null,
        run_id: runId,
        state: "abandoned",
        terminal_id: "t30",
        work_id: work,
      },
      event: "intervention_interrupted",
      repo: REPO,
    });
  });

  test("logs reply uncertain and stale outcomes without persisting --answer and skips audit on blocked refusal", async () => {
    const fixture = makeFixture();
    const runId = "20261231T220000Z-dd0040";
    const work = seedActiveRun(fixture.dbPath, {
      issueNumber: 40,
      runId,
      terminalId: "t40",
    });

    let mode: "blocked" | "timeout" | "not_found" = "blocked";
    const runTool: RunTool = (argv): Promise<ToolResult> => {
      if (argv[1] === "get") {
        if (mode === "not_found") {
          return Promise.resolve({
            code: 3,
            kind: "failed",
            stderr: "not found",
            stdout: "",
          });
        }
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            state: "live",
            status: { state: mode === "blocked" ? "blocked" : "idle" },
          }),
        });
      }
      return Promise.resolve({ kind: "timeout" });
    };
    const tool = tick(makeSources([]));
    const call = (argv: readonly string[]): Promise<number> =>
      tool(argv, captureIo({ env: fixture.env, runTool }));

    expect(
      await call([
        "reply",
        "--id",
        "item-40",
        "--terminal",
        "t40",
        "--fingerprint",
        "fp-blocked",
        "--answer",
        "TOP_SECRET_BLOCKED",
      ]),
    ).toBe(5);
    expect(existsSync(fixture.auditPath)).toBe(false);

    mode = "timeout";
    expect(
      await call([
        "reply",
        "--id",
        "item-40",
        "--terminal",
        "t40",
        "--fingerprint",
        "fp-timeout",
        "--answer",
        "TOP_SECRET_TIMEOUT",
      ]),
    ).toBe(6);

    mode = "not_found";
    expect(
      await call([
        "reply",
        "--id",
        "item-40",
        "--terminal",
        "t40",
        "--fingerprint",
        "fp-stale",
        "--answer",
        "TOP_SECRET_STALE",
      ]),
    ).toBe(5);

    const raw = readFileSync(fixture.auditPath, "utf8");
    expect(raw).not.toContain("TOP_SECRET_");
    const records = readAudit(fixture.auditPath);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      detail: {
        cockpit_version: packageJson.version,
        delivery: "uncertain",
        fingerprint: "fp-timeout",
        harness_fingerprint: null,
        run_id: runId,
        terminal_id: "t40",
        work_id: work,
      },
      event: "intervention_replied",
      repo: REPO,
    });
    expect(records[1]).toMatchObject({
      detail: {
        cockpit_version: packageJson.version,
        delivery: "stale",
        fingerprint: "fp-stale",
        harness_fingerprint: null,
        run_id: runId,
        terminal_id: "t40",
        work_id: work,
      },
      event: "intervention_replied",
      repo: REPO,
    });
  });

  test("readHarnessFingerprint hashes symlinked deployed harness and returns null safely when missing or unreadable", () => {
    const base = mkdtempSync(join(tmpdir(), "harness-fp-"));
    tempDirs.push(base);
    expect(readHarnessFingerprint({ HOME: base })).toBeNull();
    expect(readHarnessFingerprint({ HOME: "" })).toBeNull();
    expect(
      readHarnessFingerprint({
        HERDR_HARNESS_PATH: join(base, "missing.md"),
        HOME: base,
      }),
    ).toBeNull();

    const targetDir = join(base, ".dotfiles", "harness");
    mkdirSync(targetDir, { recursive: true });
    const content = "# Canonical Harness\n";
    const expected = `sha256:${createHash("sha256").update(content).digest("hex")}`;
    writeFileSync(join(targetDir, "AGENTS.md"), content);
    expect(readHarnessFingerprint({ HOME: base })).toBe(expected);

    const base2 = mkdtempSync(join(tmpdir(), "harness-fp-sym-"));
    tempDirs.push(base2);
    const sourceFile = join(base2, "real-instructions.md");
    writeFileSync(sourceFile, content);
    mkdirSync(join(base2, ".claude"), { recursive: true });
    symlinkSync(sourceFile, join(base2, ".claude", "CLAUDE.md"));
    expect(readHarnessFingerprint({ HOME: base2 })).toBe(expected);

    expect(
      readHarnessFingerprint({ HERDR_HARNESS_PATH: base2, HOME: base2 }),
    ).toBeNull();
  });
});

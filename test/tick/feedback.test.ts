import {
  EXIT,
  type PullRequestItem,
  type Repo,
  type Sha,
  type TicketItem,
  type Timestamp,
  type WorkId,
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import { AUDIT_FILE } from "../../src/arbitrate/store.ts";
import { Database } from "bun:sqlite";
import { autoFeedback } from "../../src/tick/auto-feedback.ts";
import { captureIo } from "../support.ts";
import { main as configMain } from "../../src/overrides/main.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import packageJson from "../../package.json" with { type: "json" };
import { recordPruneFailure } from "../../src/wt/prune-store.ts";
import { runWatch } from "../../src/tick/watch.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const BB_REPO: Repo = parseRepo("acme/legacy") ?? fail("bb repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T20:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T21:00:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts3");

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

interface Fixture {
  readonly auditPath: string;
  readonly base: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly statePath: string;
}

function makeFixture(
  options: Readonly<{
    cockpitRepo?: string | undefined;
    harnessRepo?: string | undefined;
    harnessContent?: string | undefined;
    includeBitbucketRepo?: boolean | undefined;
  }> = {},
): Fixture {
  const base = mkdtempSync(join(tmpdir(), "herdr-feedback-"));
  tempDirs.push(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  const feedbackLines: string[] = [];
  if (options.cockpitRepo !== undefined || options.harnessRepo !== undefined) {
    feedbackLines.push("[feedback]");
    if (options.cockpitRepo !== undefined) {
      feedbackLines.push(`cockpit_repo = "${options.cockpitRepo}"`);
    }
    if (options.harnessRepo !== undefined) {
      feedbackLines.push(`harness_repo = "${options.harnessRepo}"`);
    }
  }
  const bbSection =
    options.includeBitbucketRepo === true
      ? `\n[repos."${BB_REPO}"]\ncheckout = "${base}"\nforge = "bitbucket"\ntracker = "linear"\nlinear = { workspace = "acme", team = "LEG" }\npublic = false\ntrusted = true\n`
      : "";
  writeFileSync(
    join(cfgDir, "config.toml"),
    `${feedbackLines.join("\n")}
[repos."${REPO}"]
checkout = "${base}"
forge = "github"
tracker = "github"
public = false
trusted = true
${bbSection}`,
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
    stateDir,
    statePath: join(stateDir, "state.json"),
  };
}

function emptySources(
  options: Readonly<{
    tickets?: readonly TicketItem[] | undefined;
    reviews?: readonly PullRequestItem[] | undefined;
    forgeError?: string | undefined;
  }> = {},
): Sources {
  return {
    getPullRequest: (target) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `forge:${target.repo}`,
        v: 1,
      }),
    listMyPullRequests: (repo) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `forge:${repo}`,
        v: 1,
      }),
    listReviews: (repo) =>
      Promise.resolve(
        options.forgeError === undefined
          ? {
              complete: true,
              errors: [],
              items: options.reviews ?? [],
              observed_at: TS_3,
              source: `forge:${repo}`,
              v: 1,
            }
          : {
              complete: false,
              errors: [
                {
                  code: "source",
                  message: options.forgeError,
                  source: `forge:${repo}`,
                },
              ],
              items: [],
              observed_at: TS_3,
              source: `forge:${repo}`,
              v: 1,
            },
      ),
    listTickets: (repo) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: options.tickets ?? [],
        observed_at: TS_3,
        source: `tracker:${repo}`,
        v: 1,
      }),
  };
}

function readState(statePath: string): State {
  const raw: unknown = JSON.parse(readFileSync(statePath, "utf8"));
  const parsed = stateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(parsed.error.message);
  }
  return parsed.data;
}

function readAuditLines(auditPath: string): readonly Readonly<{
  at: string;
  event: string;
  repo: string | null;
  detail: Readonly<Record<string, unknown>>;
}>[] {
  return readFileSync(auditPath, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map(
      (line) =>
        JSON.parse(line) as {
          at: string;
          event: string;
          repo: string | null;
          detail: Readonly<Record<string, unknown>>;
        },
    );
}

const hcOkTool: RunTool = (argv): Promise<ToolResult> => {
  if (argv[0] === "hc") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ terminals: [] }),
    });
  }
  return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
};

function seedFixAndLostAndPrune(fixture: Fixture, wtPath: string): void {
  mkdirSync(wtPath, { recursive: true });
  const db = openRegistry(fixture.dbPath);
  try {
    recordPruneFailure(db, {
      canonicalPath: wtPath,
      failedAt: TS_2,
      reason: "fatal: worktree has untracked files",
      repo: REPO,
      workKey: workId.githubIssue(REPO, 38),
    });
    const fixPr = workId.githubPullRequest(REPO, 41);
    for (const [runId, now, term] of [
      ["fixrun0001", TS_1, "t1a"],
      ["fixrun0002", TS_2, "t1b"],
    ] as const) {
      reserveRun(db, {
        kind: "fix",
        now,
        repo: REPO,
        runId,
        sha: SHA_A,
        workId: fixPr,
      });
      updateRun(db, { now, runId, state: "closed", terminalId: term });
    }
    const lostIssue = workId.githubIssue(REPO, 42);
    reserveRun(db, {
      kind: "ticket",
      now: TS_2,
      repo: REPO,
      runId: "lostrun001",
      sha: null,
      workId: lostIssue,
    });
    updateRun(db, {
      now: TS_2,
      runId: "lostrun001",
      state: "lost",
      terminalId: "t1c",
    });
  } finally {
    db.close();
  }
}

function seedRecurringBlockedAudit(fixture: Fixture): void {
  mkdirSync(fixture.stateDir, { recursive: true });
  const lines = [
    JSON.stringify({
      at: TS_1,
      detail: {
        cockpit_version: packageJson.version,
        fingerprint: "111111111111111111111111",
        from_status: "blocked",
        harness_fingerprint: "sha256:abc",
        run_id: "auditrun01",
        state: "working",
        terminal_id: "t9a",
        via: "reply",
        work_id: workId.githubIssue(REPO, 10),
      },
      event: "intervention_resumed",
      repo: REPO,
    }),
    JSON.stringify({
      at: TS_2,
      detail: {
        cockpit_version: packageJson.version,
        fingerprint: "222222222222222222222222",
        from_status: "blocked",
        harness_fingerprint: "sha256:abc",
        run_id: "auditrun02",
        state: "working",
        terminal_id: "t9b",
        via: "reply",
        work_id: workId.githubIssue(REPO, 11),
      },
      event: "intervention_resumed",
      repo: REPO,
    }),
  ];
  writeFileSync(fixture.auditPath, `${lines.join("\n")}\n`);
}

function seedSingleRun(
  dbPath: string,
  input: Readonly<{
    kind: "fix" | "ticket";
    runId: string;
    state: "closed" | "lost";
    terminalId: string;
    work: WorkId;
  }>,
): void {
  const db = openRegistry(dbPath);
  try {
    reserveRun(db, {
      kind: input.kind,
      now: TS_2,
      repo: REPO,
      runId: input.runId,
      sha: input.kind === "fix" ? SHA_A : null,
      workId: input.work,
    });
    updateRun(db, {
      now: TS_2,
      runId: input.runId,
      state: input.state,
      terminalId: input.terminalId,
    });
  } finally {
    db.close();
  }
}

function expectProjectedMotifs(state: State): void {
  expect(state.feedback?.targets).toEqual({
    cockpit_repo: parseRepo("SebastienElet/herdr-cockpit") ?? fail("repo"),
    harness_repo: parseRepo("SebastienElet/dotfiles") ?? fail("repo"),
  });
  expect(state.feedback?.harness_fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/u);
  const motifs = new Map(
    (state.feedback?.candidates ?? []).map((item) => [item.motif, item]),
  );
  expect(motifs.get("prune_failed")).toMatchObject({
    cockpit_version: packageJson.version,
    count: 1,
    repo: REPO,
    suggested_target: "cockpit",
    work_id: workId.githubIssue(REPO, 38),
  });
  expect(motifs.get("terminal_not_found")).toMatchObject({
    count: 1,
    repo: REPO,
    run_id: "lostrun001",
    suggested_target: "cockpit",
    work_id: workId.githubIssue(REPO, 42),
  });
  expect(motifs.get("post_pr_fix_cycle")).toMatchObject({
    count: 2,
    repo: REPO,
    run_id: "fixrun0002",
    suggested_target: "harness",
    work_id: workId.githubPullRequest(REPO, 41),
  });
  expect(motifs.get("terminal_blocked")).toMatchObject({
    count: 2,
    repo: REPO,
    run_id: "auditrun02",
    suggested_target: "harness",
  });
  expect(motifs.has("source_error")).toBe(false);
}

function expectGhIssueBody(ghArgs: readonly string[], fixWork: WorkId): void {
  expect(ghArgs.slice(0, 5)).toEqual([
    "gh",
    "issue",
    "create",
    "-R",
    "SebastienElet/dotfiles",
  ]);
  const body = ghArgs[ghArgs.indexOf("--body") + 1] ?? "";
  expect(body).toContain("Agent missed lint step before push");
  expect(body).toContain(packageJson.version);
  expect(body).toContain("sha256:");
  expect(body).toContain("post_pr_fix_cycle");
  expect(body).toContain("private repository");
  expect(body).not.toContain(fixWork);
}

function seedFixRuns(
  dbPath: string,
  work: WorkId,
  entries: readonly (readonly [string, Timestamp, string])[],
): void {
  const db = openRegistry(dbPath);
  try {
    for (const [runId, now, term] of entries) {
      reserveRun(db, {
        kind: "fix",
        now,
        repo: REPO,
        runId,
        sha: SHA_A,
        workId: work,
      });
      updateRun(db, { now, runId, state: "closed", terminalId: term });
    }
  } finally {
    db.close();
  }
}

function runSingleWatchCycle(
  fixture: Fixture,
  at: string,
  runTool: RunTool,
): Promise<number> {
  const watchIo = captureIo({
    env: fixture.env,
    now: () => new Date(at),
    runTool,
  });
  return runWatch(
    {
      checkCore: () => true,
      intervalMs: 1000,
      maxCycles: 1,
      sleep: () => Promise.resolve(),
    },
    emptySources(),
    watchIo,
  );
}

describe("feedback projection and explicit CLI actions", () => {
  test("projects prune failures, lifecycle anomalies, post-PR fix cycles, recurring interventions, and repeated source errors without ever auto-creating issues", async () => {
    const fixture = makeFixture({
      cockpitRepo: "SebastienElet/herdr-cockpit",
      harnessContent: "# Harness rules v1\n",
      harnessRepo: "SebastienElet/dotfiles",
    });
    const wtPath = join(fixture.base, "worktrees", "issue-38");
    seedFixAndLostAndPrune(fixture, wtPath);
    seedRecurringBlockedAudit(fixture);

    const ghCalls: string[][] = [];
    const runTool: RunTool = (argv, options): Promise<ToolResult> => {
      if (argv[0] === "gh") {
        ghCalls.push([...argv]);
      }
      if (argv[0] === "git") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: `worktree ${wtPath}\n`,
        });
      }
      return hcOkTool(argv, options);
    };

    const tick1 = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool,
    });
    expect(
      await tick(emptySources({ forgeError: "rate limited" }))(
        ["once", "--read-only"],
        tick1,
      ),
    ).toBe(EXIT.partial);
    expectProjectedMotifs(readState(fixture.statePath));

    const tick2 = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:05:00.000Z"),
      runTool,
    });
    expect(
      await tick(emptySources({ forgeError: "rate limited" }))(
        ["once", "--read-only"],
        tick2,
      ),
    ).toBe(EXIT.partial);
    const sourceErrorCandidate = readState(
      fixture.statePath,
    ).feedback?.candidates.find((item) => item.motif === "source_error");
    expect(sourceErrorCandidate).toMatchObject({
      count: 2,
      repo: REPO,
      suggested_target: "cockpit",
    });
    expect(ghCalls).toEqual([]);
  });

  test("cockpit-tick feedback create publishes via gh issue create with structured metadata, persists issue URL, and removes candidate across subsequent ticks", async () => {
    const fixture = makeFixture({
      cockpitRepo: "SebastienElet/herdr-cockpit",
      harnessContent: "# Harness rules v2\n",
      harnessRepo: "SebastienElet/dotfiles",
    });
    const fixWork = workId.githubPullRequest(REPO, 55);
    seedSingleRun(fixture.dbPath, {
      kind: "fix",
      runId: "fixrun5501",
      state: "closed",
      terminalId: "t5a",
      work: fixWork,
    });

    const tickBefore = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: hcOkTool,
    });
    expect(
      await tick(emptySources())(["once", "--read-only"], tickBefore),
    ).toBe(EXIT.ok);
    const candidate = readState(fixture.statePath).feedback?.candidates.find(
      (item) => item.motif === "post_pr_fix_cycle",
    );
    if (candidate === undefined) {
      throw new Error("expected candidate");
    }

    const createdCalls: string[][] = [];
    const issueUrl = "https://github.com/SebastienElet/dotfiles/issues/321";
    const createIo = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:10:00.000Z"),
      runTool: (argv) => {
        createdCalls.push([...argv]);
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: `${issueUrl}\n`,
        });
      },
    });
    const code = await tick(emptySources())(
      [
        "feedback",
        "create",
        "--target",
        "harness",
        "--yes",
        "--fingerprint",
        candidate.fingerprint,
        "--title",
        "Harness gap: PR #55 needed a fix cycle",
        "--note",
        "Agent missed lint step before push",
        "--repo",
        REPO,
        "--motif",
        "post_pr_fix_cycle",
        "--reason",
        candidate.reason,
        "--run-id",
        "fixrun5501",
        "--work-id",
        fixWork,
      ],
      createIo,
    );
    expect(code).toBe(EXIT.ok);
    expectGhIssueBody(createdCalls[0] ?? [], fixWork);
    expect(JSON.parse(createIo.stdout())).toMatchObject({
      created: true,
      fingerprint: candidate.fingerprint,
      issue_url: issueUrl,
      target: "harness",
      target_repo: "SebastienElet/dotfiles",
      v: 1,
    });
    expect(readAuditLines(fixture.auditPath).at(-1)).toMatchObject({
      detail: { issue_url: issueUrl },
      event: "feedback_reported",
    });

    const tickAfter = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:15:00.000Z"),
      runTool: hcOkTool,
    });
    expect(await tick(emptySources())(["once", "--read-only"], tickAfter)).toBe(
      EXIT.ok,
    );
    expect(
      readState(fixture.statePath).feedback?.candidates.some(
        (item) => item.fingerprint === candidate.fingerprint,
      ),
    ).toBe(false);
  });

  test("cockpit-tick feedback dismiss persists locally without calling gh and suppresses candidate across ticks", async () => {
    const fixture = makeFixture();
    seedSingleRun(fixture.dbPath, {
      kind: "ticket",
      runId: "lostrun999",
      state: "lost",
      terminalId: "t9z",
      work: workId.githubIssue(REPO, 99),
    });

    const tickBefore = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: hcOkTool,
    });
    expect(
      await tick(emptySources())(["once", "--read-only"], tickBefore),
    ).toBe(EXIT.ok);
    const candidate = readState(fixture.statePath).feedback?.candidates.find(
      (item) => item.motif === "terminal_not_found",
    );
    if (candidate === undefined) {
      throw new Error("expected lost terminal candidate");
    }

    let toolCalled = false;
    const dismissIo = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:10:00.000Z"),
      runTool: () => {
        toolCalled = true;
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
      },
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "dismiss",
          "--fingerprint",
          candidate.fingerprint,
          "--motif",
          "terminal_not_found",
          "--repo",
          REPO,
        ],
        dismissIo,
      ),
    ).toBe(EXIT.ok);
    expect(toolCalled).toBe(false);
    expect(JSON.parse(dismissIo.stdout())).toMatchObject({
      already_dismissed: false,
      dismissed: true,
      fingerprint: candidate.fingerprint,
      v: 1,
    });

    const repeatIo = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:11:00.000Z"),
      runTool: hcOkTool,
    });
    expect(
      await tick(emptySources())(
        ["feedback", "dismiss", "--fingerprint", candidate.fingerprint],
        repeatIo,
      ),
    ).toBe(EXIT.ok);
    expect(JSON.parse(repeatIo.stdout())).toMatchObject({
      already_dismissed: true,
      dismissed: true,
    });

    const tickAfter = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:20:00.000Z"),
      runTool: hcOkTool,
    });
    expect(await tick(emptySources())(["once", "--read-only"], tickAfter)).toBe(
      EXIT.ok,
    );
    expect(
      readState(fixture.statePath).feedback?.candidates.some(
        (item) => item.fingerprint === candidate.fingerprint,
      ),
    ).toBe(false);
  });

  test("feedback create validates targets, rejects current_repo, and handles missing URL without marking reported", async () => {
    const fixture = makeFixture({ includeBitbucketRepo: true });
    const missingHarness = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "harness",
          "--yes",
          "--title",
          "Harness issue",
        ],
        missingHarness,
      ),
    ).toBe(EXIT.usage);
    expect(missingHarness.stderr()).toContain("harness_repo");

    const rejectedCurrent = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "current_repo",
          "--yes",
          "--repo",
          REPO,
          "--title",
          "Current repo rejected",
        ],
        rejectedCurrent,
      ),
    ).toBe(EXIT.usage);

    const fp = "abcdef0123456789abcdef01";
    const truncatedGh = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: () =>
        Promise.resolve({ kind: "ok", stderr: "", stdout: "ok\n" }),
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--repo",
          REPO,
          "--fingerprint",
          fp,
          "--title",
          "Gap",
        ],
        truncatedGh,
      ),
    ).toBe(EXIT.uncertain);

    const validCockpit = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: () =>
        Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: "https://github.com/SebastienElet/herdr-cockpit/issues/777\n",
        }),
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--fingerprint",
          fp,
          "--title",
          "--flag-like title",
          "--note",
          "--flag-like note",
        ],
        validCockpit,
      ),
    ).toBe(EXIT.ok);
    expect(JSON.parse(validCockpit.stdout())).toMatchObject({
      created: true,
      issue_url: "https://github.com/SebastienElet/herdr-cockpit/issues/777",
      target: "cockpit",
      target_repo: "SebastienElet/herdr-cockpit",
    });
  });

  test("migrates an existing v4 registry.sqlite to v5 creating feedback_records", () => {
    const base = mkdtempSync(join(tmpdir(), "reg-v4-"));
    tempDirs.push(base);
    const dbPath = join(base, "registry.sqlite");
    const legacy = new Database(dbPath, { create: true, strict: true });
    legacy.run(`
      CREATE TABLE runs (
        work_key TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        kind TEXT NOT NULL,
        repo TEXT NOT NULL,
        sha TEXT,
        run_id TEXT NOT NULL UNIQUE,
        terminal_id TEXT,
        state TEXT NOT NULL,
        verdict TEXT,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (work_key, attempt)
      ) STRICT;
      PRAGMA user_version = 4;
    `);
    legacy.close();

    const upgraded = openRegistry(dbPath);
    try {
      expect(
        upgraded
          .query<{ user_version: number }, []>("PRAGMA user_version")
          .get()?.user_version,
      ).toBe(6);
      expect(
        upgraded
          .query<{ count: number }, []>(
            "SELECT count(*) AS count FROM feedback_records",
          )
          .get()?.count,
      ).toBe(0);
    } finally {
      upgraded.close();
    }
  });

  test("projects url, sha, mode, honors memorized feedback.harness_repo override, and includes commit SHA in issue body", async () => {
    const fixture = makeFixture({ harnessContent: "# Harness rules v3\n" });
    const fixWork = workId.githubPullRequest(REPO, 1131);
    seedFixRuns(fixture.dbPath, fixWork, [
      ["fixrun1131a", TS_1, "ta"],
      ["fixrun1131b", TS_2, "tb"],
      ["fixrun1131c", "2026-12-31T21:30:00.000Z" as Timestamp, "tc"],
    ]);

    const tickIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: hcOkTool,
    });
    expect(await tick(emptySources())(["once", "--read-only"], tickIo)).toBe(
      EXIT.ok,
    );
    const initialState = readState(fixture.statePath);
    const candidate = initialState.feedback?.candidates.find(
      (item) => item.motif === "post_pr_fix_cycle",
    );
    expect({
      candidate,
      harnessRepo: initialState.feedback?.targets.harness_repo,
      mode: initialState.feedback?.mode,
    }).toMatchObject({
      candidate: {
        count: 3,
        sha: SHA_A,
        url: `https://github.com/${REPO}/pull/1131`,
        work_id: fixWork,
      },
      harnessRepo: null,
      mode: "manual",
    });
    if (candidate === undefined) {
      throw new Error("expected candidate");
    }

    expect(
      await configMain(
        ["set", "feedback.harness_repo", JSON.stringify(REPO)],
        captureIo({ env: fixture.env, now: () => new Date(TS_3) }),
      ),
    ).toBe(EXIT.ok);
    expect(readState(fixture.statePath).feedback?.targets.harness_repo).toBe(
      REPO,
    );

    const createdCalls: string[][] = [];
    const createIo = captureIo({
      env: fixture.env,
      now: () => new Date("2026-12-31T22:10:00.000Z"),
      runTool: (argv) => {
        createdCalls.push([...argv]);
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: `https://github.com/${REPO}/issues/404\n`,
        });
      },
    });
    const createArgs = [
      "feedback",
      "create",
      "--target",
      "harness",
      "--yes",
      "--fingerprint",
      candidate.fingerprint,
      "--title",
      candidate.title,
      "--repo",
      REPO,
      "--motif",
      candidate.motif,
      "--reason",
      candidate.reason,
      "--run-id",
      candidate.run_id ?? "",
      "--work-id",
      fixWork,
      "--sha",
      SHA_A,
      "--url",
      `https://github.com/${REPO}/pull/1131`,
      "--count",
      "3",
    ];
    expect(await tick(emptySources())(createArgs, createIo)).toBe(EXIT.ok);
    const [call = []] = createdCalls;
    const body = call[call.indexOf("--body") + 1] ?? "";
    expect(call.slice(0, 5)).toEqual(["gh", "issue", "create", "-R", REPO]);
    expect([
      body.includes(SHA_A),
      body.includes("fixrun1131c"),
      body.includes("`3`"),
      body.includes(`https://github.com/${REPO}/pull/1131`),
    ]).toEqual([true, true, true, true]);
  });

  test("manual mode (default) and global pause never auto-create issues; unpaused auto mode creates one deduplicated issue", async () => {
    const fixture = makeFixture({
      cockpitRepo: "SebastienElet/herdr-cockpit",
      harnessRepo: "SebastienElet/dotfiles",
    });
    const fixWork = workId.githubPullRequest(REPO, 88);
    seedFixRuns(fixture.dbPath, fixWork, [
      ["autofix001", TS_1, "ta1"],
      ["autofix002", TS_2, "ta2"],
    ]);

    const ghCalls: string[][] = [];
    const runTool: RunTool = (argv, options): Promise<ToolResult> => {
      if (argv[0] === "gh") {
        ghCalls.push([...argv]);
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: `https://github.com/SebastienElet/dotfiles/issues/${100 + ghCalls.length}\n`,
        });
      }
      return hcOkTool(argv, options);
    };

    expect(await runSingleWatchCycle(fixture, TS_3, runTool)).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(0);

    expect(
      await configMain(
        ["set", "feedback.mode", '"auto"'],
        captureIo({
          env: fixture.env,
          now: () => new Date("2026-12-31T22:02:00.000Z"),
        }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await runSingleWatchCycle(fixture, "2026-12-31T22:03:00.000Z", runTool),
    ).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(0);
    expect(readState(fixture.statePath).feedback?.candidates).toHaveLength(1);

    expect(
      await configMain(
        ["set", "paused", "false"],
        captureIo({
          env: fixture.env,
          now: () => new Date("2026-12-31T22:04:00.000Z"),
        }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await runSingleWatchCycle(fixture, "2026-12-31T22:05:00.000Z", runTool),
    ).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(1);
    expect(readState(fixture.statePath).feedback?.candidates).toHaveLength(0);

    seedFixRuns(fixture.dbPath, fixWork, [
      ["autofix003", "2026-12-31T22:15:00.000Z" as Timestamp, "ta3"],
    ]);
    expect(
      await runSingleWatchCycle(fixture, "2026-12-31T22:20:00.000Z", runTool),
    ).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(1);
    expect(readState(fixture.statePath).feedback?.candidates).toHaveLength(0);
  });

  test("autoFeedback stops mid-batch if global pause is enabled between candidates", async () => {
    const fixture = makeFixture({
      cockpitRepo: "SebastienElet/herdr-cockpit",
      harnessRepo: "SebastienElet/dotfiles",
    });
    seedFixRuns(fixture.dbPath, workId.githubPullRequest(REPO, 89), [
      ["autofix089a", TS_1, "tb1"],
    ]);
    seedSingleRun(fixture.dbPath, {
      kind: "ticket",
      runId: "lostrun089",
      state: "lost",
      terminalId: "tb2",
      work: workId.githubIssue(REPO, 89),
    });
    expect(
      await tick(emptySources())(
        ["once", "--read-only"],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: hcOkTool,
        }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await configMain(
        ["set", "feedback.mode", '"auto"'],
        captureIo({ env: fixture.env, now: () => new Date(TS_3) }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await configMain(
        ["set", "paused", "false"],
        captureIo({ env: fixture.env, now: () => new Date(TS_3) }),
      ),
    ).toBe(EXIT.ok);
    expect(readState(fixture.statePath).feedback?.candidates).toHaveLength(2);

    const ghCalls: string[][] = [];
    const midBatchTool: RunTool = async (
      argv,
      options,
    ): Promise<ToolResult> => {
      if (argv[0] === "gh") {
        ghCalls.push([...argv]);
        await configMain(
          ["set", "paused", "true"],
          captureIo({
            env: fixture.env,
            now: () => new Date("2026-12-31T22:01:00.000Z"),
          }),
        );
        return {
          kind: "ok",
          stderr: "",
          stdout: `https://github.com/SebastienElet/dotfiles/issues/${200 + ghCalls.length}\n`,
        };
      }
      return hcOkTool(argv, options);
    };
    expect(
      await autoFeedback(
        captureIo({
          env: fixture.env,
          now: () => new Date("2026-12-31T22:01:00.000Z"),
          runTool: midBatchTool,
        }),
      ),
    ).toBe(1);
    expect(ghCalls).toHaveLength(1);
    expect(readState(fixture.statePath).feedback?.candidates).toHaveLength(1);
  });
});

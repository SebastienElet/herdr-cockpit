import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_PR: Sha =
  parseSha("2222222222222222222222222222222222222222") ?? fail("sha");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T21:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T21:30:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts3");
const TS_NOW = new Date("2026-12-31T22:10:00.000Z");

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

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
  readonly base: string;
  readonly cloneDir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
  readonly headSha: Sha;
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const res = await realRunTool(["git", ...args], { cwd, timeoutMs: 10_000 });
  if (res.kind !== "ok") {
    throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(res)}`);
  }
  return res.stdout.trim();
}

async function commitFile(
  cwd: string,
  spec: Readonly<{ file: string; content: string; message: string }>,
): Promise<Sha> {
  writeFileSync(join(cwd, spec.file), spec.content);
  await git(cwd, ["add", spec.file]);
  await git(cwd, ["commit", "-m", spec.message]);
  return parseSha(await git(cwd, ["rev-parse", "HEAD"])) ?? fail("sha");
}

async function initRepoWithBranch(
  base: string,
): Promise<{ readonly cloneDir: string; readonly headSha: Sha }> {
  const origin = join(base, "origin.git");
  const cloneDir = join(base, "webapp");
  mkdirSync(origin, { recursive: true });
  mkdirSync(cloneDir, { recursive: true });
  await git(origin, ["init", "--bare", "-b", "main"]);
  await git(cloneDir, ["init", "-b", "main"]);
  await git(cloneDir, ["config", "user.email", "probe@example.test"]);
  await git(cloneDir, ["config", "user.name", "Probe"]);
  await commitFile(cloneDir, {
    content: "hello\n",
    file: "README.md",
    message: "init",
  });
  await git(cloneDir, ["remote", "add", "origin", origin]);
  await git(cloneDir, ["push", "-u", "origin", "main"]);
  await git(cloneDir, ["checkout", "-b", "issue-42"]);
  const headSha = await commitFile(cloneDir, {
    content: "draft\n",
    file: "work.txt",
    message: "work",
  });
  await git(cloneDir, ["push", "-u", "origin", "issue-42"]);
  await git(cloneDir, ["checkout", "main"]);
  return { cloneDir, headSha };
}

async function setupFixture(): Promise<Fixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "open-pr-guard-")));
  tempDirs.push(base);
  const { cloneDir, headSha } = await initRepoWithBranch(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = false
max_active = 2

[repos."acme/webapp"]
checkout = "${cloneDir}"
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
    base,
    cloneDir,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    headSha,
    stateDir,
    statePath: join(stateDir, "state.json"),
  };
}

function seedTicketRun(
  fixture: Fixture,
  input: Readonly<{
    runId: string;
    workId: ReturnType<typeof workId.githubIssue>;
    prNumber: number;
    branch?: string;
    state?: "closed" | "finished";
  }>,
): void {
  const db = openRegistry(fixture.dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: input.runId,
      sha: null,
      workId: input.workId,
    });
    updateRun(db, {
      now: TS_2,
      runId: input.runId,
      state: input.state ?? "closed",
      terminalId: null,
    });
  } finally {
    db.close();
  }
  const runsDir = join(fixture.stateDir, "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${input.runId}.json`),
    JSON.stringify({
      branch: input.branch ?? "issue-42",
      finished_at: TS_2,
      head_sha: fixture.headSha,
      kind: "ticket",
      outcome: "pr_opened",
      pr: {
        number: input.prNumber,
        url: `https://github.com/${REPO}/pull/${input.prNumber}`,
      },
      repo: REPO,
      run_id: input.runId,
      summary: "Opened PR",
      v: 1,
      work_id: input.workId,
    }),
  );
}

function makeTicket(
  number: number,
  overrides: Partial<TicketItem> = {},
): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: `Ticket ${number}`,
    tracker: "github",
    updated_at: TS_3,
    url: `https://github.com/${REPO}/issues/${number}`,
    work_id: workId.githubIssue(REPO, number),
    ...overrides,
  };
}

function makePr(
  number: number,
  state: PullRequestItem["state"],
  sha: Sha = SHA_PR,
): PullRequestItem {
  return {
    author: "alice",
    base_ref: "main",
    ci: "fail",
    forge: "github",
    head_ref: `issue-42`,
    head_sha: sha,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number,
    repo: REPO,
    review_decision: "changes-needed",
    state,
    title: `PR #${number}`,
    unresolved_threads: 0,
    updated_at: TS_2,
    url: `https://github.com/${REPO}/pull/${number}`,
    work_id: workId.githubPullRequest(REPO, number),
    ...(state === "merged" ? { closed_at: TS_2, merged_at: TS_2 } : {}),
    ...(state === "closed" ? { closed_at: TS_2 } : {}),
  };
}

function okEnvelope<Item>(
  source: string,
  items: readonly Item[],
): Envelope<Item> {
  return {
    complete: true,
    errors: [],
    items,
    observed_at: TS_3,
    source,
    v: 1,
  };
}

function makeSources(
  tickets: readonly TicketItem[],
  prs: ReadonlyMap<number, PullRequestItem>,
): Sources {
  return {
    getPullRequest: ({ number, repo }): Promise<Envelope<PullRequestItem>> => {
      const pr = prs.get(number);
      return Promise.resolve(
        pr === undefined
          ? {
              complete: false,
              errors: [
                {
                  code: "source",
                  message: `PR #${number} not found`,
                  source: `forge:${repo}`,
                },
              ],
              items: [],
              observed_at: TS_3,
              source: `forge:${repo}`,
              v: 1,
            }
          : okEnvelope(`forge:${repo}`, [pr]),
      );
    },
    listReviews: (repo) => Promise.resolve(okEnvelope(`forge:${repo}`, [])),
    listTickets: (repo) =>
      Promise.resolve(okEnvelope(`tracker:${repo}`, tickets)),
  };
}

function makeLaunchTool(): {
  readonly launchedArgvs: (readonly string[])[];
  readonly runTool: RunTool;
} {
  const launchedArgvs: (readonly string[])[] = [];
  const runTool: RunTool = (argv, options) => {
    if (argv[0] === "git") {
      return realRunTool(argv, options);
    }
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
          address: `t-guard-${launchedArgvs.length}`,
          first_message: { sent: true, started: true, turn: 0 },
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
  return { launchedArgvs, runTool };
}

function readState(statePath: string): State {
  const parsed = JSON.parse(readFileSync(statePath, "utf8")) as State;
  expect(validateState(parsed), JSON.stringify(validateState.errors)).toBe(
    true,
  );
  return parsed;
}

function registryCounts(
  dbPath: string,
  workKey: string,
): { readonly runs: number; readonly worktrees: number } {
  const db = openRegistry(dbPath);
  try {
    const runs =
      db
        .query<{ count: number }, [string]>(
          "SELECT COUNT(*) AS count FROM runs WHERE work_key = ?",
        )
        .get(workKey)?.count ?? -1;
    const worktrees =
      db
        .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM worktrees")
        .get()?.count ?? -1;
    return { runs, worktrees };
  } finally {
    db.close();
  }
}

describe("open PR state projection and launch guard (#37)", () => {
  test("projects open-PR tickets as started with pr.state=open while keeping no-PR, merged-PR and closed-PR tickets ready", async () => {
    const fixture = await setupFixture();
    const tickets = [
      makeTicket(42),
      makeTicket(43),
      makeTicket(44),
      makeTicket(45),
      makeTicket(46, {
        blocked_by: [workId.githubIssue(REPO, 99)],
        state: "blocked",
      }),
    ];
    for (const [number, prNumber] of [
      [42, 102],
      [44, 104],
      [45, 105],
      [46, 106],
    ] as const) {
      seedTicketRun(fixture, {
        prNumber,
        runId: `20261231T210000Z-aa00${number}`,
        workId: workId.githubIssue(REPO, number),
      });
    }
    const sources = makeSources(
      tickets,
      new Map([
        [102, makePr(102, "open", fixture.headSha)],
        [104, makePr(104, "merged", fixture.headSha)],
        [105, makePr(105, "closed", fixture.headSha)],
        [106, makePr(106, "open", fixture.headSha)],
      ]),
    );
    const { runTool } = makeLaunchTool();
    const io = captureIo({ env: fixture.env, now: () => TS_NOW, runTool });

    expect(await tick(sources)(["once", "--read-only", "--json"], io)).toBe(0);
    const state = readState(fixture.statePath);
    const projected = state.tickets.map((item) => ({
      prNumber: item.pr?.number ?? null,
      prState: item.pr?.state ?? null,
      state: item.state,
      workId: item.work_id,
    }));
    expect(projected).toEqual([
      {
        prNumber: 102,
        prState: "open",
        state: "started",
        workId: workId.githubIssue(REPO, 42),
      },
      {
        prNumber: null,
        prState: null,
        state: "ready",
        workId: workId.githubIssue(REPO, 43),
      },
      {
        prNumber: null,
        prState: null,
        state: "ready",
        workId: workId.githubIssue(REPO, 44),
      },
      {
        prNumber: null,
        prState: null,
        state: "ready",
        workId: workId.githubIssue(REPO, 45),
      },
      {
        prNumber: 106,
        prState: "open",
        state: "blocked",
        workId: workId.githubIssue(REPO, 46),
      },
    ]);
    expect(state.queue.map((entry) => entry.work_id)).toEqual([
      workId.githubIssue(REPO, 43),
      workId.githubIssue(REPO, 44),
      workId.githubIssue(REPO, 45),
    ]);
  });

  test("refuses cockpit-tick launch --kind ticket with exit 5 without creating worktree or run when an open PR exists, while allowing cockpit-tick fix", async () => {
    const fixture = await setupFixture();
    const issue = makeTicket(42);
    const openPr = makePr(102, "open", fixture.headSha);
    seedTicketRun(fixture, {
      prNumber: 102,
      runId: "20261231T210000Z-bb0042",
      workId: issue.work_id,
    });
    const sources = makeSources([issue], new Map([[102, openPr]]));
    const { launchedArgvs, runTool } = makeLaunchTool();

    const launchIo = captureIo({
      env: fixture.env,
      now: () => TS_NOW,
      runTool,
    });
    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", issue.work_id],
        launchIo,
      ),
    ).toBe(5);
    expect(launchIo.stderr()).toContain("#102");
    expect(launchIo.stderr()).toContain(openPr.url);
    expect(launchedArgvs).toHaveLength(0);
    expect(
      existsSync(join(fixture.base, ".herdr", "worktrees", "webapp")),
    ).toBe(false);
    expect(registryCounts(fixture.dbPath, issue.work_id)).toEqual({
      runs: 1,
      worktrees: 0,
    });

    const fixIo = captureIo({ env: fixture.env, now: () => TS_NOW, runTool });
    expect(
      await tick(sources)(
        ["fix", "--id", openPr.work_id, "--if-sha", openPr.head_sha],
        fixIo,
      ),
    ).toBe(0);
    expect(launchedArgvs).toHaveLength(1);
    expect(launchedArgvs[0]).toContain("work.kind=fix");
    expect(launchedArgvs[0]).toContain(`work.id=${openPr.work_id}`);
  });

  test("fails closed on invalid prior run result file during launch --kind ticket", async () => {
    const fixture = await setupFixture();
    const issue = makeTicket(42);
    seedTicketRun(fixture, {
      prNumber: 102,
      runId: "20261231T210000Z-cc0042",
      workId: issue.work_id,
    });
    writeFileSync(
      join(fixture.stateDir, "runs", "20261231T210000Z-cc0042.json"),
      "{not-valid-json",
    );
    const sources = makeSources([issue], new Map());
    const { launchedArgvs, runTool } = makeLaunchTool();

    const launchIo = captureIo({
      env: fixture.env,
      now: () => TS_NOW,
      runTool,
    });
    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", issue.work_id],
        launchIo,
      ),
    ).toBe(3);
    expect(launchIo.stderr()).toContain("invalid result file");
    expect(launchedArgvs).toHaveLength(0);
  });

  test("allows launch --kind ticket when no PR exists or when previous PR is closed", async () => {
    const fixture = await setupFixture();
    const freshIssue = makeTicket(43);
    const closedPrIssue = makeTicket(45);
    seedTicketRun(fixture, {
      branch: "issue-45",
      prNumber: 105,
      runId: "20261231T210000Z-dd0045",
      workId: closedPrIssue.work_id,
    });
    const sources = makeSources(
      [freshIssue, closedPrIssue],
      new Map([[105, makePr(105, "closed", fixture.headSha)]]),
    );
    const { launchedArgvs, runTool } = makeLaunchTool();

    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", freshIssue.work_id],
        captureIo({ env: fixture.env, now: () => TS_NOW, runTool }),
      ),
    ).toBe(0);
    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", closedPrIssue.work_id],
        captureIo({ env: fixture.env, now: () => TS_NOW, runTool }),
      ),
    ).toBe(0);
    expect(launchedArgvs).toHaveLength(2);
  });
});

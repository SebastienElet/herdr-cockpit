import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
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
import { autoDispatch } from "../../src/tick/watch.ts";
import { captureIo } from "../support.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { renderPrompt } from "../../src/prompts/render.ts";
import { resolveConfirmedPrs } from "../../src/wt/prune-runner.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_PR1: Sha =
  parseSha("1111111111111111111111111111111111111111") ?? fail("sha1");
const TS_TICKET_OPENED: Timestamp =
  parseTimestamp("2026-12-31T21:00:00.000Z") ?? fail("ts0");
const TS_RUN1_START: Timestamp =
  parseTimestamp("2026-12-31T21:05:00.000Z") ?? fail("ts1");
const TS_RUN1_FINISH: Timestamp =
  parseTimestamp("2026-12-31T21:15:00.000Z") ?? fail("ts2");
const TS_PR1_MERGE: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts3");
const TS_REOPENED: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts4");
const TS_TICK_NOW = new Date("2026-12-31T22:10:00.000Z");

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

interface GitRemoteFixture {
  readonly cloneDir: string;
  readonly originMainSha: Sha;
  readonly oldBranchSha: Sha;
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

async function initSeedAndClone(
  base: string,
): Promise<{ readonly seed: string; readonly cloneDir: string }> {
  const origin = join(base, "origin.git");
  const seed = join(base, "seed");
  const cloneDir = join(base, "webapp");
  mkdirSync(origin, { recursive: true });
  mkdirSync(seed, { recursive: true });
  await git(origin, ["init", "--bare", "-b", "main"]);
  await git(seed, ["init", "-b", "main"]);
  await git(seed, ["config", "user.email", "probe@example.test"]);
  await git(seed, ["config", "user.name", "Probe"]);
  await commitFile(seed, {
    content: "v1\n",
    file: "README.md",
    message: "initial",
  });
  await git(seed, ["remote", "add", "origin", origin]);
  await git(seed, ["push", "-u", "origin", "main"]);
  await git(base, ["clone", origin, cloneDir]);
  await git(cloneDir, ["config", "user.email", "probe@example.test"]);
  await git(cloneDir, ["config", "user.name", "Probe"]);
  return { cloneDir: realpathSync(cloneDir), seed };
}

async function createRepoWithMergedOrigin(
  base: string,
  oldBranch: string,
): Promise<GitRemoteFixture> {
  const { cloneDir, seed } = await initSeedAndClone(base);
  await git(seed, ["checkout", "-b", oldBranch]);
  const oldBranchSha = await commitFile(seed, {
    content: "part 1\n",
    file: "part1.txt",
    message: "partial work",
  });
  await git(seed, ["push", "-u", "origin", oldBranch]);
  await git(seed, ["checkout", "main"]);
  await git(seed, ["merge", "--no-ff", oldBranch, "-m", "merge PR #102"]);
  const originMainSha = await commitFile(seed, {
    content: "main moved forward\n",
    file: "post-merge.txt",
    message: "subsequent main commit",
  });
  await git(seed, ["push", "origin", "main"]);
  return { cloneDir, oldBranchSha, originMainSha };
}

interface EnvFixture {
  readonly base: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly dbPath: string;
  readonly statePath: string;
  readonly gitFixture: GitRemoteFixture;
}

async function setupFixture(
  options: Readonly<{
    tracker?: "github" | "linear";
    oldBranch?: string;
    ticketTemplatePath?: string;
  }> = {},
): Promise<EnvFixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "reopen-merge-")));
  const tracker = options.tracker ?? "github";
  const oldBranch =
    options.oldBranch ?? (tracker === "github" ? "issue-42" : "PRJ-123");
  const gitFixture = await createRepoWithMergedOrigin(base, oldBranch);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  const linearBlock =
    tracker === "linear"
      ? `[repos."acme/webapp".linear]\nworkspace = "acme"\nteam = "PRJ"\n`
      : "";
  const promptsBlock =
    options.ticketTemplatePath === undefined
      ? ""
      : `[repos."acme/webapp".prompts]\nticket = "${options.ticketTemplatePath}"\n`;
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = false
max_active = 2
max_launches_per_tick = 2

[repos."acme/webapp"]
checkout = "${gitFixture.cloneDir}"
forge = "github"
tracker = "${tracker}"
public = false
trusted = true
max_active = 2
auto_tickets = true
auto_review = false
${linearBlock}${promptsBlock}`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    base,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    gitFixture,
    stateDir,
    statePath: join(stateDir, "state.json"),
  };
}

function seedPreviousTicketRun(
  fixture: EnvFixture,
  input: Readonly<{
    runId: string;
    workId: ReturnType<typeof workId.githubIssue>;
    branch: string;
    prNumber: number;
    state?: "closed" | "finished" | "active";
    terminalId?: string | null;
  }>,
): void {
  const db = openRegistry(fixture.dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_RUN1_START,
      repo: REPO,
      runId: input.runId,
      sha: null,
      workId: input.workId,
    });
    updateRun(db, {
      now: TS_RUN1_FINISH,
      runId: input.runId,
      state: input.state ?? "closed",
      terminalId: input.terminalId ?? null,
    });
  } finally {
    db.close();
  }
  const runsDir = join(fixture.stateDir, "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${input.runId}.json`),
    JSON.stringify({
      branch: input.branch,
      finished_at: TS_RUN1_FINISH,
      head_sha: SHA_PR1,
      kind: "ticket",
      outcome: "pr_opened",
      pr: {
        number: input.prNumber,
        url: `https://github.com/${REPO}/pull/${input.prNumber}`,
      },
      repo: REPO,
      run_id: input.runId,
      summary: "Implemented first part",
      v: 1,
      work_id: input.workId,
    }),
  );
}

function makeGithubTicket(updatedAt: Timestamp): TicketItem {
  return {
    blocked_by: [],
    key: "#42",
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: "Implement multi-step workflow",
    tracker: "github",
    updated_at: updatedAt,
    url: `https://github.com/${REPO}/issues/42`,
    work_id: workId.githubIssue(REPO, 42),
  };
}

function makeLinearTicket(updatedAt: Timestamp): TicketItem {
  const id = workId.linear("PRJ-123") ?? fail("linear id");
  return {
    blocked_by: [],
    key: "PRJ-123",
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: "Linear partial task",
    tracker: "linear",
    updated_at: updatedAt,
    url: "https://linear.app/acme/issue/PRJ-123",
    work_id: id,
  };
}

function makePr(
  state: PullRequestItem["state"],
  overrides: Partial<PullRequestItem> = {},
): PullRequestItem {
  return {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_sha: SHA_PR1,
    is_draft: false,
    mergeable: "unknown",
    my_review: null,
    number: 102,
    repo: REPO,
    review_decision: "approved",
    state,
    title: "PR #102",
    unresolved_threads: 0,
    updated_at: TS_PR1_MERGE,
    url: `https://github.com/${REPO}/pull/102`,
    work_id: workId.githubPullRequest(REPO, 102),
    ...(state === "merged"
      ? { closed_at: TS_PR1_MERGE, merged_at: TS_PR1_MERGE }
      : {}),
    ...(state === "closed" ? { closed_at: TS_PR1_MERGE } : {}),
    ...overrides,
  };
}

function makeSources(
  tickets: readonly TicketItem[],
  prEnvelope: Envelope<PullRequestItem>,
): Sources {
  return {
    getPullRequest: () => Promise.resolve(prEnvelope),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_REOPENED,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: tickets,
        observed_at: TS_REOPENED,
        source: `tracker:${REPO}`,
        v: 1,
      }),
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
    observed_at: TS_REOPENED,
    source,
    v: 1,
  };
}

function readState(statePath: string): State {
  const parsed = JSON.parse(readFileSync(statePath, "utf8")) as State;
  expect(validateState(parsed), JSON.stringify(validateState.errors)).toBe(
    true,
  );
  return parsed;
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
          address: `t-reopen-${launchedArgvs.length}`,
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

describe("reopen ticket after merged PR (#29)", () => {
  test("excludes a ticket whose previous PR is still open even if the ticket was updated", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0001",
      workId: issue.work_id,
    });
    const { launchedArgvs, runTool } = makeLaunchTool();
    const sources = makeSources(
      [issue],
      okEnvelope(`forge:${REPO}`, [makePr("open")]),
    );
    const io = captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool });

    expect(await tick(sources)(["once", "--json"], io)).toBe(0);
    const state = readState(fixture.statePath);
    expect(state.tickets[0]?.pr).toMatchObject({ number: 102 });
    expect(state.queue).toEqual([]);
    expect(
      await autoDispatch(
        sources,
        captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool }),
      ),
    ).toBe(0);
    expect(launchedArgvs).toHaveLength(0);
  });

  test("does not re-queue a ticket whose previous PR is merged when ticket was not updated after merge/run (anti-loop)", async () => {
    const fixture = await setupFixture();
    const issueId = workId.githubIssue(REPO, 42);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0002",
      workId: issueId,
    });
    for (const updatedAt of [TS_TICKET_OPENED, TS_RUN1_FINISH, TS_PR1_MERGE]) {
      const issue = makeGithubTicket(updatedAt);
      const { launchedArgvs, runTool } = makeLaunchTool();
      const sources = makeSources(
        [issue],
        okEnvelope(`forge:${REPO}`, [makePr("merged")]),
      );
      const io = captureIo({
        env: fixture.env,
        now: () => TS_TICK_NOW,
        runTool,
      });

      expect(await tick(sources)(["once", "--json"], io)).toBe(0);
      const state = readState(fixture.statePath);
      expect(state.tickets[0]?.pr).toBeNull();
      expect(state.queue).toEqual([]);
      expect(
        await autoDispatch(
          sources,
          captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool }),
        ),
      ).toBe(0);
      expect(launchedArgvs).toHaveLength(0);
    }
  });

  test("handles closed-without-merge PR and merged PR without merged_at/closed_at deterministically", async () => {
    const fixture = await setupFixture();
    const issueId = workId.githubIssue(REPO, 42);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0022",
      workId: issueId,
    });
    const { launchedArgvs, runTool } = makeLaunchTool();
    const makeIo = (): ReturnType<typeof captureIo> =>
      captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool });

    const bitbucketMergedPr: PullRequestItem = {
      ...makePr("open"),
      state: "merged",
      updated_at: TS_PR1_MERGE,
    };
    expect(
      await tick(
        makeSources(
          [makeGithubTicket(TS_PR1_MERGE)],
          okEnvelope(`forge:${REPO}`, [bitbucketMergedPr]),
        ),
      )(["once", "--json"], makeIo()),
    ).toBe(0);
    expect(readState(fixture.statePath).queue).toEqual([]);

    const closedPr = makePr("closed");
    expect(
      await tick(
        makeSources(
          [makeGithubTicket(TS_PR1_MERGE)],
          okEnvelope(`forge:${REPO}`, [closedPr]),
        ),
      )(["once", "--json"], makeIo()),
    ).toBe(0);
    expect(readState(fixture.statePath).queue).toEqual([]);

    const reopenedSources = makeSources(
      [makeGithubTicket(TS_REOPENED)],
      okEnvelope(`forge:${REPO}`, [closedPr]),
    );
    expect(await tick(reopenedSources)(["once", "--json"], makeIo())).toBe(0);
    expect(readState(fixture.statePath).queue).toHaveLength(1);
    expect(await autoDispatch(reopenedSources, makeIo())).toBe(1);
    const argv = launchedArgvs[0] ?? [];
    expect(
      (argv[argv.indexOf("--cwd") + 1] ?? "").endsWith("/issue-42-2"),
    ).toBe(true);
    expect(argv.at(-1) ?? "").not.toContain("Previous merged pull request:");
  });

  test("fails closed in queue when forge lookup fails for a tracked ticket PR", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0003",
      workId: issue.work_id,
    });
    const { runTool } = makeLaunchTool();
    const failedPr: Envelope<PullRequestItem> = {
      complete: false,
      errors: [
        { code: "timeout", message: "gh timeout", source: `forge:${REPO}` },
      ],
      items: [],
      observed_at: TS_REOPENED,
      source: `forge:${REPO}`,
      v: 1,
    };
    const sources = makeSources([issue], failedPr);
    const io = captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool });

    expect(await tick(sources)(["once", "--json"], io)).toBe(0);
    const state = readState(fixture.statePath);
    expect(state.tickets[0]?.pr).toBeNull();
    expect(state.queue).toEqual([]);
    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", issue.work_id],
        captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool }),
      ),
    ).toBe(3);
  });

  test("reconciles an active ticket run cleanly when its PR is already merged before tick runs", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_RUN1_FINISH);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0033",
      state: "active",
      terminalId: "t-merged",
      workId: issue.work_id,
    });
    const runTool: RunTool = (argv) => {
      if (argv[0] === "hc" && argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            terminals: [{ address: "t-merged", state: "live", status: "done" }],
          }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "get") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            state: "live",
            status: { state: "done" },
          }),
        });
      }
      if (argv[0] === "hc" && argv[1] === "kill") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: "t-merged", state: "finished" }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: "t-merged" }),
      });
    };
    const sources = makeSources(
      [issue],
      okEnvelope(`forge:${REPO}`, [makePr("merged")]),
    );
    expect(
      await tick(sources)(
        ["once", "--json"],
        captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool }),
      ),
    ).toBe(0);
    const state = readState(fixture.statePath);
    expect(state.interventions).toEqual([]);
    expect(state.runs[0]?.state).toBe("closed");
    expect(state.queue).toEqual([]);
  });

  test("re-queues and launches a reopened GitHub ticket on issue-<N>-2 from origin/main with previous merged PR in prompt", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0004",
      workId: issue.work_id,
    });
    const { launchedArgvs, runTool } = makeLaunchTool();
    const sources = makeSources(
      [issue],
      okEnvelope(`forge:${REPO}`, [makePr("merged")]),
    );
    const makeIo = (): ReturnType<typeof captureIo> =>
      captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool });

    expect(await tick(sources)(["once", "--json"], makeIo())).toBe(0);
    const state = readState(fixture.statePath);
    expect(state.tickets[0]?.pr).toBeNull();
    expect(state.queue).toEqual([
      expect.objectContaining({
        kind: "ticket",
        launchable: true,
        work_id: issue.work_id,
      }),
    ]);
    expect(await autoDispatch(sources, makeIo())).toBe(1);
    const argv = launchedArgvs[0] ?? [];
    const cwd = argv[argv.indexOf("--cwd") + 1] ?? "";
    expect(cwd.endsWith("/issue-42-2")).toBe(true);
    expect(await git(cwd, ["branch", "--show-current"])).toBe("issue-42-2");
    expect(await git(cwd, ["rev-parse", "HEAD"])).toBe(
      fixture.gitFixture.originMainSha,
    );
    expect(await git(cwd, ["rev-parse", "HEAD"])).not.toBe(
      fixture.gitFixture.oldBranchSha,
    );
    expect(argv.at(-1) ?? "").toContain("issue-42-2");
    expect(argv.at(-1) ?? "").toContain("#102");
    expect(argv.at(-1) ?? "").toContain(`https://github.com/${REPO}/pull/102`);
  });

  test("honors explicit --branch override on attempt 2 after a merged PR", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-aa0005",
      workId: issue.work_id,
    });
    const { launchedArgvs, runTool } = makeLaunchTool();
    const sources = makeSources(
      [issue],
      okEnvelope(`forge:${REPO}`, [makePr("merged")]),
    );
    expect(
      await tick(sources)(
        [
          "launch",
          "--kind",
          "ticket",
          "--id",
          issue.work_id,
          "--branch",
          "custom-followup",
        ],
        captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool }),
      ),
    ).toBe(0);
    const argv = launchedArgvs[0] ?? [];
    const cwd = argv[argv.indexOf("--cwd") + 1] ?? "";
    expect(await git(cwd, ["branch", "--show-current"])).toBe(
      "custom-followup",
    );
  });

  test("launches a reopened Linear ticket on <KEY>-2 and exposes previous_pr.* template variables without duplicating context", async () => {
    const templateBase = mkdtempSync(join(tmpdir(), "reopen-tpl-"));
    const customTemplate = join(templateBase, "ticket.md");
    writeFileSync(
      customTemplate,
      "Work {{ticket.key}} on {{branch}}. Prior PR={{previous_pr.number}} ({{previous_pr.url}}). Out={{result_path}}.",
    );
    const fixture = await setupFixture({
      oldBranch: "PRJ-123",
      ticketTemplatePath: customTemplate,
      tracker: "linear",
    });
    const issue = makeLinearTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "PRJ-123",
      prNumber: 102,
      runId: "20261231T210500Z-bb0001",
      workId: issue.work_id,
    });
    const { launchedArgvs, runTool } = makeLaunchTool();
    const sources = makeSources(
      [issue],
      okEnvelope(`forge:${REPO}`, [makePr("merged")]),
    );
    const io = captureIo({ env: fixture.env, now: () => TS_TICK_NOW, runTool });

    expect(
      await tick(sources)(
        ["launch", "--kind", "ticket", "--id", issue.work_id],
        io,
      ),
    ).toBe(0);
    expect(launchedArgvs).toHaveLength(1);
    const argv = launchedArgvs[0] ?? [];
    const cwd = argv[argv.indexOf("--cwd") + 1] ?? "";
    expect(cwd.endsWith("/PRJ-123-2")).toBe(true);
    expect(await git(cwd, ["branch", "--show-current"])).toBe("PRJ-123-2");
    const prompt = argv.at(-1) ?? "";
    expect(prompt).toContain("Work PRJ-123 on PRJ-123-2.");
    expect(prompt).toContain(
      `Prior PR=102 (https://github.com/${REPO}/pull/102).`,
    );
    expect(prompt).not.toContain("Previous merged pull request:");
  });

  test("renderPrompt keeps attempt 1 clean when previous_pr is absent and appends context when merged PR is present", () => {
    const env = { HOME: mkdtempSync(join(tmpdir(), "prompt-prev-")) };
    const first = renderPrompt({
      environment: env,
      kind: "ticket",
      variables: {
        branch: "issue-42",
        "previous_pr.number": "",
        "previous_pr.url": "",
        repo: REPO,
        result_path: "/tmp/r.json",
        "ticket.key": "#42",
        "ticket.title": "Task",
        "ticket.url": `https://github.com/${REPO}/issues/42`,
      },
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.prompt).not.toContain("Previous merged pull request");
    }

    const second = renderPrompt({
      environment: env,
      kind: "ticket",
      previousMergedPr: {
        number: 102,
        url: `https://github.com/${REPO}/pull/102`,
      },
      variables: {
        branch: "issue-42-2",
        "previous_pr.number": "102",
        "previous_pr.url": `https://github.com/${REPO}/pull/102`,
        repo: REPO,
        result_path: "/tmp/r2.json",
        "ticket.key": "#42",
        "ticket.title": "Task",
        "ticket.url": `https://github.com/${REPO}/issues/42`,
      },
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.prompt).toContain("Previous merged pull request: #102");
      expect(second.prompt).toContain(`https://github.com/${REPO}/pull/102`);
    }
  });

  test("resolveConfirmedPrs does not stamp attempt 2 active worktree with attempt 1 merged PR", async () => {
    const fixture = await setupFixture();
    const issue = makeGithubTicket(TS_REOPENED);
    seedPreviousTicketRun(fixture, {
      branch: "issue-42",
      prNumber: 102,
      runId: "20261231T210500Z-cc0001",
      workId: issue.work_id,
    });
    const db = openRegistry(fixture.dbPath);
    try {
      const ioGit = captureIo({ env: fixture.env, runTool: realRunTool });
      const wt1 = await ensureWorktree(
        {
          branch: "issue-42",
          checkout: fixture.gitFixture.cloneDir,
          kind: "branch",
          repo: REPO,
          workKey: issue.work_id,
        },
        ioGit,
        db,
      );
      const wt2 = await ensureWorktree(
        {
          branch: "issue-42-2",
          checkout: fixture.gitFixture.cloneDir,
          kind: "branch",
          repo: REPO,
          workKey: issue.work_id,
        },
        ioGit,
        db,
      );
      if (!wt1.ok || !wt2.ok) {
        throw new Error("worktree setup failed");
      }
      reserveRun(db, {
        kind: "ticket",
        now: TS_REOPENED,
        repo: REPO,
        runId: "20261231T220500Z-cc0002",
        sha: null,
        workId: issue.work_id,
      });
      const confirmed = await resolveConfirmedPrs(
        {
          config: {
            auto_merge: false,
            auto_rebase: false,
            auto_review: false,
            auto_tickets: true,
            checkout: fixture.gitFixture.cloneDir,
            forge: "github",
            max_active: 2,
            preserve_ignored: [],
            public: false,
            tracker: "github",
            trusted: true,
          },
          database: db,
          dryRun: false,
          getPullRequest: () =>
            Promise.resolve(okEnvelope(`forge:${REPO}`, [makePr("merged")])),
          repo: REPO,
          stateDirectory: fixture.stateDir,
        },
        captureIo({ env: fixture.env, now: () => TS_TICK_NOW }),
      );
      expect(confirmed.has(wt1.path)).toBe(true);
      expect(confirmed.has(wt2.path)).toBe(false);
      const finished = (path: string): string | null =>
        db
          .query<{ finished_at: string | null }, [string]>(
            "SELECT finished_at FROM worktrees WHERE canonical_path = ?",
          )
          .get(path)?.finished_at ?? null;
      expect(finished(wt1.path)).toBe(TS_PR1_MERGE);
      expect(finished(wt2.path)).toBeNull();
    } finally {
      db.close();
    }
  });
});

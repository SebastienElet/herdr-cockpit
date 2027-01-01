import type {
  Envelope,
  Repo,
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
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { parseRepo, parseTimestamp, workId } from "../../src/contracts.ts";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { PruneEntry } from "../../src/wt/prune.ts";
import { autoDispatch } from "../../src/tick/watch.ts";
import { captureIo } from "../support.ts";
import { ensureWorktree } from "../../src/wt/ensure.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { pruneRepoWorktrees } from "../../src/wt/prune.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { main as wtMain } from "../../src/wt/main.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const TS_START: Timestamp =
  parseTimestamp("2027-01-01T03:00:00.000Z") ?? fail("tsStart");
const TS_FINISH: Timestamp =
  parseTimestamp("2027-01-01T03:05:00.000Z") ?? fail("tsFinish");
const TS_RECONCILE = new Date("2027-01-01T03:10:00.000Z");
const TS_WITHIN_GRACE = new Date("2027-01-01T03:25:00.000Z");
const TS_AFTER_GRACE = new Date("2027-01-01T03:45:00.000Z");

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

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const res = await realRunTool(["git", ...args], { cwd, timeoutMs: 10_000 });
  if (res.kind !== "ok") {
    throw new Error(`git ${args.join(" ")} failed: ${JSON.stringify(res)}`);
  }
  return res.stdout.trim();
}

async function initRepoWithOrigin(base: string): Promise<string> {
  const origin = join(base, "origin.git");
  const cloneDir = join(base, "webapp");
  mkdirSync(origin, { recursive: true });
  mkdirSync(cloneDir, { recursive: true });
  await git(origin, ["init", "--bare", "-b", "main"]);
  await git(cloneDir, ["init", "-b", "main"]);
  await git(cloneDir, ["config", "user.email", "probe@example.test"]);
  await git(cloneDir, ["config", "user.name", "Probe"]);
  writeFileSync(join(cloneDir, "README.md"), "hello\n");
  await git(cloneDir, ["add", "README.md"]);
  await git(cloneDir, ["commit", "-m", "init"]);
  await git(cloneDir, ["remote", "add", "origin", origin]);
  await git(cloneDir, ["push", "-u", "origin", "main"]);
  return realpathSync(cloneDir);
}

interface Fixture {
  readonly base: string;
  readonly cloneDir: string;
  readonly coreLock: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
  readonly statePath: string;
  readonly worktreePath: string;
}

function initFixtureDirs(
  base: string,
  cloneDir: string,
): Readonly<{
  coreLock: string;
  env: Readonly<Record<string, string>>;
  stateDir: string;
}> {
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `paused = false
max_active = 2
max_launches_per_tick = 2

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
  const coreDir = join(base, "state", "herdr-core", "test");
  mkdirSync(coreDir, { recursive: true });
  writeFileSync(join(coreDir, "test.sock"), "");
  const coreLock = join(coreDir, "core.lock");
  writeFileSync(coreLock, "");
  return {
    coreLock,
    env: {
      HC_SESSION: "test",
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    stateDir: join(base, "state", "herdr-cockpit"),
  };
}

async function setupFixture(
  options: Readonly<{
    issueNumber?: number;
    runId?: string;
    terminalId?: string;
    initialFinishedAt?: Timestamp | null;
  }> = {},
): Promise<Fixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "no-change-")));
  tempDirs.push(base);
  const cloneDir = await initRepoWithOrigin(base);
  const issueNumber = options.issueNumber ?? 1045;
  const runId = options.runId ?? "20270101T030126Z-1f4cae";
  const terminalId = options.terminalId ?? "t6f";
  const { coreLock, env, stateDir } = initFixtureDirs(base, cloneDir);
  const dbPath = join(stateDir, "registry.sqlite");
  const db = openRegistry(dbPath);
  const issueWorkId = workId.githubIssue(REPO, issueNumber);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_START,
      repo: REPO,
      runId,
      sha: null,
      workId: issueWorkId,
    });
    updateRun(db, { now: TS_START, runId, state: "active", terminalId });
    const ensured = await ensureWorktree(
      {
        branch: `issue-${issueNumber}`,
        checkout: cloneDir,
        kind: "branch",
        repo: REPO,
        workKey: issueWorkId,
      },
      captureIo({ env, runTool: realRunTool }),
      db,
    );
    if (!ensured.ok) {
      throw new Error(ensured.message);
    }
    if (options.initialFinishedAt !== undefined) {
      db.query(
        "UPDATE worktrees SET finished_at = ? WHERE canonical_path = ?",
      ).run(options.initialFinishedAt, ensured.path);
    }
    return {
      base,
      cloneDir,
      coreLock,
      dbPath,
      env,
      stateDir,
      statePath: join(stateDir, "state.json"),
      worktreePath: ensured.path,
    };
  } finally {
    db.close();
  }
}

function writeRunJson(
  stateDir: string,
  spec: Readonly<{
    runId: string;
    issueNumber: number;
    outcome: "no_change" | "blocked";
    summary: string;
  }>,
): void {
  const runsDir = join(stateDir, "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(
    join(runsDir, `${spec.runId}.json`),
    JSON.stringify({
      branch: `issue-${spec.issueNumber}`,
      finished_at: TS_FINISH,
      head_sha: null,
      kind: "ticket",
      outcome: spec.outcome,
      pr: null,
      repo: REPO,
      run_id: spec.runId,
      summary: spec.summary,
      v: 1,
      work_id: workId.githubIssue(REPO, spec.issueNumber),
    }),
  );
}

function makeTicket(issueNumber = 1045): TicketItem {
  return {
    blocked_by: [],
    key: `#${issueNumber}`,
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: "Décision d'architecture déjà tranchée",
    tracker: "github",
    updated_at: TS_FINISH,
    url: `https://github.com/${REPO}/issues/${issueNumber}`,
    work_id: workId.githubIssue(REPO, issueNumber),
  };
}

function makeSources(ticketsEnvelope: Envelope<TicketItem>): Sources {
  return {
    getPullRequest: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_FINISH,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_FINISH,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () => Promise.resolve(ticketsEnvelope),
  };
}

function okTickets(items: readonly TicketItem[]): Envelope<TicketItem> {
  return {
    complete: true,
    errors: [],
    items,
    observed_at: TS_FINISH,
    source: `tracker:${REPO}`,
    v: 1,
  };
}

interface HcSpec {
  readonly terminalId: string;
  readonly state: "finished" | "live";
  readonly status?: string;
  readonly exitCode?: number;
  readonly livePaths?: readonly {
    readonly address: string;
    readonly cwd: string;
  }[];
}

function hcLsStdout(spec: HcSpec): string {
  const terminals =
    spec.livePaths === undefined
      ? [
          {
            address: spec.terminalId,
            ...(spec.exitCode === undefined
              ? {}
              : { exit_code: spec.exitCode }),
            state: spec.state,
            ...(spec.status === undefined ? {} : { status: spec.status }),
          },
        ]
      : spec.livePaths.map((term) => ({
          address: term.address,
          cwd: term.cwd,
          state: "live",
        }));
  return JSON.stringify({ terminals });
}

function hcGetStdout(spec: HcSpec, address: string | undefined): string {
  if (spec.livePaths !== undefined) {
    const found = spec.livePaths.find((term) => term.address === address);
    return JSON.stringify({
      cwd: found?.cwd ?? "/tmp",
      foreground: { cwd: found?.cwd ?? "/tmp" },
    });
  }
  return JSON.stringify({
    ...(spec.exitCode === undefined ? {} : { exit_code: spec.exitCode }),
    state: spec.state,
    ...(spec.status === undefined ? {} : { status: { state: spec.status } }),
  });
}

function makeHcTool(spec: HcSpec): {
  readonly killed: string[];
  readonly removed: string[];
  readonly launched: (readonly string[])[];
  readonly runTool: RunTool;
} {
  const killed: string[] = [];
  const removed: string[] = [];
  const launched: (readonly string[])[] = [];
  const ok = (stdout: string): Promise<ToolResult> =>
    Promise.resolve({ kind: "ok", stderr: "", stdout });
  const runTool: RunTool = (argv, options) => {
    if (argv[0] === "git") {
      return realRunTool(argv, options);
    }
    const [, sub, target] = argv;
    if (sub === "ls") {
      return ok(hcLsStdout(spec));
    }
    if (sub === "get") {
      return ok(hcGetStdout(spec, target));
    }
    if (sub === "kill") {
      killed.push(target ?? "");
      return ok(JSON.stringify({ address: target, state: "finished" }));
    }
    if (sub === "rm") {
      removed.push(target ?? "");
      return ok(JSON.stringify({ removed: target }));
    }
    if (sub === "run") {
      launched.push(argv);
      return ok(
        JSON.stringify({
          address: "t-relaunch",
          first_message: { sent: true, started: true, turn: 0 },
        }),
      );
    }
    return Promise.resolve({
      code: 1,
      kind: "failed",
      stderr: `unexpected ${argv.join(" ")}`,
      stdout: "",
    });
  };
  return { killed, launched, removed, runTool };
}

function readState(statePath: string): State {
  const parsed = JSON.parse(readFileSync(statePath, "utf8")) as State;
  expect(validateState(parsed), JSON.stringify(validateState.errors)).toBe(
    true,
  );
  return parsed;
}

function readRegistryRow(
  dbPath: string,
  runId: string,
  worktreePath: string,
): { readonly runState: string | null; readonly finishedAt: string | null } {
  const db = openRegistry(dbPath);
  try {
    const runState =
      db
        .query<{ state: string }, [string]>(
          "SELECT state FROM runs WHERE run_id = ?",
        )
        .get(runId)?.state ?? null;
    const finishedAt =
      db
        .query<{ finished_at: string | null }, [string]>(
          "SELECT finished_at FROM worktrees WHERE canonical_path = ?",
        )
        .get(worktreePath)?.finished_at ?? null;
    return { finishedAt, runState };
  } finally {
    db.close();
  }
}

async function runPruneAt(
  fixture: Fixture,
  at: Date,
  options: Readonly<{
    dryRun: boolean;
    livePaths?: readonly { readonly address: string; readonly cwd: string }[];
  }>,
): Promise<readonly PruneEntry[]> {
  const db = openRegistry(fixture.dbPath);
  try {
    return await withLock(fixture.coreLock, 1, () =>
      pruneRepoWorktrees(
        {
          checkout: fixture.cloneDir,
          database: db,
          dryRun: options.dryRun,
          io: captureIo({
            env: fixture.env,
            now: () => at,
            runTool: makeHcTool({
              livePaths: options.livePaths ?? [],
              state: "finished",
              terminalId: "t6f",
            }).runTool,
          }),
          preserveIgnored: [],
          repo: REPO,
        },
        new Map(),
      ),
    );
  } finally {
    db.close();
  }
}

function assertNoChangeIntervention(state: State): void {
  expect(state.interventions).toHaveLength(1);
  const [item] = state.interventions;
  expect(item?.title).toContain("no_change");
  expect(item?.body).toContain("no_change");
  expect(item?.body).toContain("Analyse terminée sans modification");
  expect(item?.body).not.toContain("sans PR liée ni fichier résultat");
  expect(item?.body).not.toContain("ni fichier résultat");
  expect(item?.body.length).toBeLessThanOrEqual(200);
  expect(item?.body.endsWith("…).")).toBe(true);
}

async function assertNoChangeKept(
  scenario: Readonly<{
    label: string;
    envelope: Envelope<TicketItem>;
    expectedExit: number;
    summary: string;
  }>,
): Promise<void> {
  const runId = "20270101T030126Z-3c3d3e";
  const fixture = await setupFixture({ runId, terminalId: "t6f" });
  writeRunJson(fixture.stateDir, {
    issueNumber: 1045,
    outcome: "no_change",
    runId,
    summary: scenario.summary,
  });
  const sources = makeSources(scenario.envelope);
  const hc = makeHcTool({ exitCode: 0, state: "finished", terminalId: "t6f" });
  const io = (): ReturnType<typeof captureIo> =>
    captureIo({
      env: fixture.env,
      now: () => TS_RECONCILE,
      runTool: hc.runTool,
    });

  expect(await tick(sources)(["once", "--json"], io()), scenario.label).toBe(
    scenario.expectedExit,
  );
  expect(hc.killed).toEqual([]);
  expect(hc.removed).toEqual([]);
  expect(readRegistryRow(fixture.dbPath, runId, fixture.worktreePath)).toEqual({
    finishedAt: null,
    runState: "active",
  });

  const state = readState(fixture.statePath);
  expect(state.queue).toEqual([]);
  expect(await autoDispatch(sources, io())).toBe(0);
  expect(hc.launched).toEqual([]);
  assertNoChangeIntervention(state);

  expect(
    await tick(sources)(["once", "--read-only", "--json"], io()),
    `${scenario.label} (read-only)`,
  ).toBe(scenario.expectedExit);
  expect(readState(fixture.statePath).interventions).toEqual(
    state.interventions,
  );
}

async function assertPruneSafetyGuards(fixture: Fixture): Promise<void> {
  const duringGrace = await runPruneAt(fixture, TS_WITHIN_GRACE, {
    dryRun: true,
  });
  expect(duringGrace[0]?.action).toBe("kept");
  expect(duringGrace[0]?.reason).toContain("grace period");

  writeFileSync(join(fixture.worktreePath, "dirty.txt"), "wip\n");
  const dirty = await runPruneAt(fixture, TS_AFTER_GRACE, { dryRun: false });
  expect(dirty[0]).toMatchObject({
    action: "kept",
    reason: "worktree has uncommitted changes",
  });
  rmSync(join(fixture.worktreePath, "dirty.txt"));

  const liveTerm = await runPruneAt(fixture, TS_AFTER_GRACE, {
    dryRun: false,
    livePaths: [{ address: "t-busy", cwd: fixture.worktreePath }],
  });
  expect(liveTerm[0]).toMatchObject({
    action: "kept",
    reason: "live hc terminal is inside worktree",
  });

  writeFileSync(join(fixture.worktreePath, "local.txt"), "unpushed\n");
  await git(fixture.worktreePath, ["add", "local.txt"]);
  await git(fixture.worktreePath, ["commit", "-m", "unpushed commit"]);
  const unpushed = await runPruneAt(fixture, TS_AFTER_GRACE, {
    dryRun: false,
  });
  expect(unpushed[0]?.action).toBe("kept");
  expect(unpushed[0]?.reason).toContain("unpushed");
  await git(fixture.worktreePath, ["reset", "--hard", "HEAD~1"]);
}

describe("ticket run closure on no_change and result-aware interventions (#45)", () => {
  test("auto-closes a finished ticket run with outcome=no_change when tracker is complete and ticket is closed, closes hc terminal, emits no intervention, and stamps worktrees.finished_at", async () => {
    for (const termSpec of [
      { exitCode: 0, state: "finished" as const },
      { state: "live" as const, status: "done" },
      { state: "live" as const, status: "idle" },
    ]) {
      const runId = "20270101T030126Z-1f4cae";
      const fixture = await setupFixture({ runId, terminalId: "t6f" });
      writeRunJson(fixture.stateDir, {
        issueNumber: 1045,
        outcome: "no_change",
        runId,
        summary: "Clôturée sur décision dans #1038, aucun changement de code.",
      });
      const sources = makeSources(okTickets([]));
      const hc = makeHcTool({ ...termSpec, terminalId: "t6f" });

      expect(
        await tick(sources)(
          ["once", "--read-only", "--json"],
          captureIo({
            env: fixture.env,
            now: () => TS_RECONCILE,
            runTool: hc.runTool,
          }),
        ),
      ).toBe(0);
      expect(readState(fixture.statePath).interventions).toEqual([]);
      expect(
        readRegistryRow(fixture.dbPath, runId, fixture.worktreePath),
      ).toEqual({
        finishedAt: null,
        runState: "active",
      });

      expect(
        await tick(sources)(
          ["once", "--json"],
          captureIo({
            env: fixture.env,
            now: () => TS_RECONCILE,
            runTool: hc.runTool,
          }),
        ),
      ).toBe(0);
      expect(readState(fixture.statePath).interventions).toEqual([]);
      expect(hc.killed).toEqual(["t6f"]);
      expect(hc.removed).toEqual(["t6f"]);
      expect(
        readRegistryRow(fixture.dbPath, runId, fixture.worktreePath),
      ).toEqual({
        finishedAt: "2027-01-01T03:10:00.000Z",
        runState: "closed",
      });
    }
  });

  test("preserves existing non-null worktrees.finished_at when auto-closing a no_change ticket run", async () => {
    const existingStamp =
      parseTimestamp("2027-01-01T02:00:00.000Z") ?? fail("ts");
    const runId = "20270101T030126Z-1f4caf";
    const fixture = await setupFixture({
      initialFinishedAt: existingStamp,
      runId,
      terminalId: "t6f",
    });
    writeRunJson(fixture.stateDir, {
      issueNumber: 1045,
      outcome: "no_change",
      runId,
      summary: "Déjà résolu.",
    });
    const hc = makeHcTool({
      exitCode: 0,
      state: "finished",
      terminalId: "t6f",
    });
    expect(
      await tick(makeSources(okTickets([])))(
        ["once", "--json"],
        captureIo({
          env: fixture.env,
          now: () => TS_RECONCILE,
          runTool: hc.runTool,
        }),
      ),
    ).toBe(0);
    expect(
      readRegistryRow(fixture.dbPath, runId, fixture.worktreePath),
    ).toEqual({
      finishedAt: existingStamp,
      runState: "closed",
    });
  });

  test("stamped no_change worktree becomes eligible for wt prune --auto after grace period while keeping dirty, unpushed and live-terminal safety guards", async () => {
    const runId = "20270101T030126Z-2a2b2c";
    const fixture = await setupFixture({ runId, terminalId: "t6f" });
    writeRunJson(fixture.stateDir, {
      issueNumber: 1045,
      outcome: "no_change",
      runId,
      summary: "Aucun changement requis.",
    });
    const hcClose = makeHcTool({
      exitCode: 0,
      state: "finished",
      terminalId: "t6f",
    });
    expect(
      await tick(makeSources(okTickets([])))(
        ["once", "--json"],
        captureIo({
          env: fixture.env,
          now: () => TS_RECONCILE,
          runTool: hcClose.runTool,
        }),
      ),
    ).toBe(0);

    await assertPruneSafetyGuards(fixture);

    const dryEligible = await runPruneAt(fixture, TS_AFTER_GRACE, {
      dryRun: true,
    });
    expect(dryEligible[0]).toMatchObject({
      action: "would_remove",
      reason: "eligible for automatic prune",
    });

    await withLock(fixture.coreLock, 1, async () => {
      const cliIo = captureIo({
        env: fixture.env,
        now: () => TS_AFTER_GRACE,
        runTool: makeHcTool({
          livePaths: [],
          state: "finished",
          terminalId: "t6f",
        }).runTool,
      });
      expect(await wtMain(["prune", "--auto", "--json"], cliIo)).toBe(0);
      const cliResult = JSON.parse(cliIo.stdout()) as {
        readonly items: readonly {
          readonly action: string;
          readonly reason: string;
        }[];
      };
      expect(cliResult.items[0]).toMatchObject({
        action: "removed",
        reason: "pruned",
      });
    });
    expect(existsSync(fixture.worktreePath)).toBe(false);
    expect(
      readRegistryRow(fixture.dbPath, runId, fixture.worktreePath).finishedAt,
    ).toBeNull();
  });

  test("keeps run active without relaunch loop and surfaces no_change summary when ticket is still open or tracker is incomplete/in error", async () => {
    const extra = "avec détails complémentaires ".repeat(6);
    const summary = `Analyse terminée sans modification de code car le comportement demandé est déjà couvert par la configuration existante et la documentation associée ${extra}`;
    const scenarios = [
      {
        envelope: okTickets([makeTicket(1045)]),
        expectedExit: 0,
        label: "ticket still open",
        summary,
      },
      {
        envelope: {
          complete: false,
          errors: [
            {
              code: "partial" as const,
              message: "more than 500 issues; list truncated",
              source: `tracker:${REPO}`,
            },
          ],
          items: [],
          observed_at: TS_FINISH,
          source: `tracker:${REPO}`,
          v: 1 as const,
        },
        expectedExit: 4,
        label: "tracker incomplete",
        summary,
      },
      {
        envelope: {
          complete: true,
          errors: [
            {
              code: "source" as const,
              message: "gh rate limit",
              source: `tracker:${REPO}`,
            },
          ],
          items: [],
          observed_at: TS_FINISH,
          source: `tracker:${REPO}`,
          v: 1 as const,
        },
        expectedExit: 0,
        label: "tracker has errors",
        summary,
      },
    ];
    for (const scenario of scenarios) {
      await assertNoChangeKept(scenario);
    }
  });

  test("surfaces declared blocked outcome and summary without claiming result file is missing", async () => {
    const runId = "20270101T030126Z-4d4e4f";
    const fixture = await setupFixture({ runId, terminalId: "t6f" });
    const summary = "Décision produit requise avant de modifier le contrat API";
    writeRunJson(fixture.stateDir, {
      issueNumber: 1045,
      outcome: "blocked",
      runId,
      summary,
    });
    const sources = makeSources(okTickets([makeTicket(1045)]));
    const hc = makeHcTool({
      exitCode: 0,
      state: "finished",
      terminalId: "t6f",
    });

    expect(
      await tick(sources)(
        ["once", "--json"],
        captureIo({
          env: fixture.env,
          now: () => TS_RECONCILE,
          runTool: hc.runTool,
        }),
      ),
    ).toBe(0);
    expect(hc.killed).toEqual([]);
    expect(
      readRegistryRow(fixture.dbPath, runId, fixture.worktreePath),
    ).toEqual({
      finishedAt: null,
      runState: "active",
    });

    const state = readState(fixture.statePath);
    expect(state.interventions).toHaveLength(1);
    const [item] = state.interventions;
    expect(item?.title).toContain("#1045");
    expect(item?.title).toContain("blocked");
    expect(item?.body).toContain("blocked");
    expect(item?.body).toContain(summary);
    expect(item?.body).not.toContain("ni fichier résultat");
    expect(item?.body.length).toBeLessThanOrEqual(200);

    expect(
      await tick(sources)(
        ["once", "--read-only", "--json"],
        captureIo({
          env: fixture.env,
          now: () => TS_RECONCILE,
          runTool: hc.runTool,
        }),
      ),
    ).toBe(0);
    expect(readState(fixture.statePath).interventions).toEqual(
      state.interventions,
    );
  });

  test("keeps Terminé sans PR intervention and does not auto-close when result file is absent or invalid even if ticket is closed", async () => {
    for (const invalidContent of [null, "{not-json"]) {
      const runId = "20270101T030126Z-5e5f60";
      const fixture = await setupFixture({ runId, terminalId: "t6f" });
      if (invalidContent !== null) {
        const runsDir = join(fixture.stateDir, "runs");
        mkdirSync(runsDir, { recursive: true });
        writeFileSync(join(runsDir, `${runId}.json`), invalidContent);
      }
      const sources = makeSources(okTickets([]));
      const hc = makeHcTool({
        exitCode: 0,
        state: "finished",
        terminalId: "t6f",
      });

      expect(
        await tick(sources)(
          ["once", "--json"],
          captureIo({
            env: fixture.env,
            now: () => TS_RECONCILE,
            runTool: hc.runTool,
          }),
        ),
      ).toBe(0);
      expect(hc.killed).toEqual([]);
      expect(
        readRegistryRow(fixture.dbPath, runId, fixture.worktreePath),
      ).toEqual({
        finishedAt: null,
        runState: "active",
      });

      const state = readState(fixture.statePath);
      expect(state.interventions).toHaveLength(1);
      const [item] = state.interventions;
      expect(item?.title).toBe("#1045 — Terminé sans PR");
      expect(item?.body).toContain(
        "Terminal terminé sans PR liée ni fichier résultat",
      );
    }
  });
});

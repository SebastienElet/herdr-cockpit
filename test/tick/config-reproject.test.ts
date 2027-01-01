import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
import { Ajv2020 } from "ajv/dist/2020.js";
import { autoDispatch } from "../../src/tick/watch.ts";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { readOverridesFromRegistry } from "../../src/overrides/store.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { run } from "../../src/cli.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";
import { withLock } from "../../src/lock.ts";
import { withStateLock } from "../../src/tick/publish.ts";

const must = <Value>(value: Value | null): Value => {
  if (value === null) {
    throw new Error("invalid fixture value");
  }
  return value;
};

const WEBAPP: Repo = must(parseRepo("acme/webapp"));
const SITE: Repo = must(parseRepo("acme/site"));
const SHA: Sha = must(parseSha("66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3"));
const AT: Timestamp = must(parseTimestamp("2026-12-31T22:00:00.000Z"));
const TICK_NOW = new Date("2026-12-31T22:10:00.000Z");

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

let home = "";

const env = (): Record<string, string> => ({
  HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
  XDG_STATE_HOME: join(home, "state"),
});
const stateDir = (): string => join(home, "state", "herdr-cockpit");
const statePath = (): string => join(stateDir(), "state.json");
const configPath = (): string =>
  join(home, "config", "herdr-cockpit", "config.toml");

function readState(): State {
  const parsed = JSON.parse(readFileSync(statePath(), "utf8")) as State;
  expect(validateState(parsed)).toBe(true);
  return parsed;
}

function envelope<Item>(
  source: string,
  items: readonly Item[],
): Envelope<Item> {
  return { complete: true, errors: [], items, observed_at: AT, source, v: 1 };
}

function makeTicket(
  repo: Repo,
  number: number,
  priority: TicketItem["priority"],
): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority,
    repo,
    state: "ready",
    title: `Ticket ${number}`,
    tracker: "github",
    updated_at: AT,
    url: `https://github.com/${repo}/issues/${number}`,
    work_id: workId.githubIssue(repo, number),
  };
}

function makeReview(
  repo: Repo,
  number: number,
  sha: Sha = SHA,
): PullRequestItem {
  return {
    author: "fixture-alice",
    base_ref: "main",
    ci: "pass",
    forge: "github",
    head_ref: `pr-${number}`,
    head_sha: sha,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number,
    repo,
    review_decision: "pending",
    state: "open",
    title: `PR ${number}`,
    unresolved_threads: 0,
    updated_at: AT,
    url: `https://github.com/${repo}/pull/${number}`,
    work_id: workId.githubPullRequest(repo, number),
  };
}

const hcOneActive: RunTool = (argv): Promise<ToolResult> => {
  const filtered = argv.includes("--label");
  const terminals = filtered
    ? [{ address: "t1", state: "live", status: "working" }]
    : [
        { address: "t1", state: "live", status: "working" },
        { address: "t2", state: "live", status: "done" },
      ];
  return Promise.resolve({
    kind: "ok",
    stderr: "",
    stdout: JSON.stringify({ terminals }),
  });
};

function healthySources(overrides: Partial<Sources> = {}): Sources {
  return {
    getPullRequest: ({ repo }) =>
      Promise.resolve(envelope(`forge:${repo}`, [])),
    listReviews: (repo) =>
      Promise.resolve(
        envelope(
          `forge:${repo}`,
          repo === WEBAPP ? [makeReview(repo, 101)] : [],
        ),
      ),
    listTickets: (repo) =>
      Promise.resolve(
        envelope(
          `tracker:${repo}`,
          repo === WEBAPP
            ? [makeTicket(repo, 17, "P1"), makeTicket(repo, 18, "P0")]
            : [makeTicket(repo, 21, "P1")],
        ),
      ),
    ...overrides,
  };
}

function runConfig(...args: readonly string[]): Promise<number> {
  return run("cockpit-config", args, captureIo({ env: env() }));
}

function writeBasicConfig(webappCheckout: string): void {
  mkdirSync(join(home, "config", "herdr-cockpit"), { recursive: true });
  writeFileSync(
    configPath(),
    `paused = false
max_active = 2
max_launches_per_tick = 3

[repos."acme/webapp"]
checkout = "${webappCheckout}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
auto_tickets = false
auto_review = false

[repos."acme/site"]
checkout = "${join(home, "site")}"
forge = "github"
tracker = "github"
public = true
trusted = true
max_active = 1
auto_tickets = false
auto_review = false
`,
  );
}

async function initGitRepo(dir: string): Promise<{ path: string; sha: Sha }> {
  mkdirSync(dir, { recursive: true });
  const runGit = async (args: readonly string[]): Promise<string> => {
    const res = await realRunTool(["git", ...args], {
      cwd: dir,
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
  writeFileSync(join(dir, "README.md"), "webapp\n");
  await runGit(["add", "README.md"]);
  await runGit(["commit", "-m", "init"]);
  const head = await runGit(["rev-parse", "HEAD"]);
  return { path: realpathSync(dir), sha: must(parseSha(head)) };
}

function makeLaunchTool(
  repoDir: string,
  onLaunch: (workIdArg: string, launchNumber: number) => Promise<void> | void,
): { readonly launched: string[]; readonly runTool: RunTool } {
  const launched: string[] = [];
  let seq = 0;
  const runTool: RunTool = async (argv, options) => {
    const head = argv[0] ?? "";
    if (head === "git") {
      return realRunTool(argv, { ...options, cwd: options?.cwd ?? repoDir });
    }
    if (head === "hc" && argv[1] === "ls") {
      return {
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      };
    }
    if (head === "hc" && argv[1] === "run") {
      seq += 1;
      const workLabel =
        argv
          .find((arg) => arg.startsWith("work.id="))
          ?.slice("work.id=".length) ?? "";
      launched.push(workLabel);
      await onLaunch(workLabel, seq);
      return {
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ address: `t${seq}` }),
      };
    }
    if (head === "hc" && argv[1] === "show") {
      return {
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: argv[2] ?? "t1",
          state: "live",
          status: "idle",
        }),
      };
    }
    if (head === "hc" && argv[1] === "send") {
      return { kind: "ok", stderr: "", stdout: "" };
    }
    if (head === "herdr-app") {
      return { kind: "ok", stderr: "", stdout: "" };
    }
    return {
      code: 1,
      kind: "failed",
      stderr: `unexpected ${argv.join(" ")}`,
      stdout: "",
    };
  };
  return { launched, runTool };
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "herdr-cockpit-reproject-")));
  writeBasicConfig(join(home, "webapp"));
});

afterEach(() => {
  rmSync(home, { force: true, recursive: true });
});

async function seedPublishedState(): Promise<void> {
  const tickIo = captureIo({
    env: env(),
    now: () => TICK_NOW,
    runTool: hcOneActive,
  });
  expect(await tick(healthySources())(["once", "--read-only"], tickIo)).toBe(0);
}

describe("cockpit-config instant state.json re-projection", () => {
  test("re-projects paused on/off without running cockpit-tick while preserving generated_at", async () => {
    await seedPublishedState();
    const initialGeneratedAt = readState().generated_at;

    expect(await runConfig("set", "paused", "true")).toBe(0);
    const paused = readState();
    expect(paused.generated_at).toBe(initialGeneratedAt);
    expect(paused.paused).toBe(true);
    expect(
      paused.queue.every(
        (entry) => !entry.launchable && entry.wait_reason === "Pause active",
      ),
    ).toBe(true);

    expect(await runConfig("set", "paused", "false")).toBe(0);
    const resumed = readState();
    expect(resumed.generated_at).toBe(initialGeneratedAt);
    expect(resumed.paused).toBe(false);
    expect(resumed.queue[0]).toMatchObject({
      launchable: true,
      wait_reason: null,
      work_id: workId.githubIssue(WEBAPP, 18),
    });
  });

  test("re-projects capacity, auto flags and unset without running cockpit-tick while preserving generated_at", async () => {
    await seedPublishedState();
    const initial = readState();
    expect(initial.queue.filter((entry) => entry.launchable)).toHaveLength(1);

    expect(await runConfig("set", "max_active", "5")).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.max_active", "3")).toBe(0);
    expect(
      await runConfig("set", "repo.acme/webapp.auto_tickets", "true"),
    ).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.auto_review", "true")).toBe(
      0,
    );
    const tuned = readState();
    expect(tuned.generated_at).toBe(initial.generated_at);
    expect(tuned.capacity.max_active).toBe(5);
    expect(tuned.capacity.repos[WEBAPP]).toMatchObject({
      active: 1,
      auto_review: true,
      auto_tickets: true,
      max_active: 3,
    });
    expect(tuned.queue.filter((entry) => entry.launchable)).toHaveLength(2);
    expect(
      tuned.queue.find(
        (entry) => entry.work_id === workId.githubIssue(WEBAPP, 17),
      )?.wait_reason,
    ).toBe("Plafond dépôt atteint (3/3)");

    expect(await runConfig("unset", "repo.acme/webapp.auto_tickets")).toBe(0);
    expect(readState().capacity.repos[WEBAPP]?.auto_tickets).toBe(false);
  });

  test("preserves kind=fix queue entries and updates auto_rebase during re-projection", async () => {
    const conflictingPr: PullRequestItem = {
      ...makeReview(WEBAPP, 301, SHA),
      author: "fixture-me",
      mergeable: "conflicting",
      review_decision: "none",
    };
    const sources = healthySources({
      listMyPullRequests: (repo) =>
        Promise.resolve(
          envelope(`forge:${repo}`, repo === WEBAPP ? [conflictingPr] : []),
        ),
    });
    const tickIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(await tick(sources)(["once", "--read-only"], tickIo)).toBe(0);
    expect(
      readState().queue.some(
        (entry) =>
          entry.kind === "fix" &&
          entry.work_id === workId.githubPullRequest(WEBAPP, 301),
      ),
    ).toBe(true);

    expect(await runConfig("set", "repo.acme/webapp.auto_rebase", "true")).toBe(
      0,
    );
    const updated = readState();
    expect(updated.capacity.repos[WEBAPP]?.auto_rebase).toBe(true);
    expect(updated.capacity.repos[WEBAPP]?.trusted).toBe(true);
    expect(updated.capacity.repos[SITE]?.trusted).toBe(true);
    expect(
      updated.queue.some(
        (entry) =>
          entry.kind === "fix" &&
          entry.work_id === workId.githubPullRequest(WEBAPP, 301),
      ),
    ).toBe(true);
  });

  test("re-projects pin and unpin queue ordering immediately while preserving generated_at", async () => {
    await seedPublishedState();
    const initialGeneratedAt = readState().generated_at;

    expect(await runConfig("pin", workId.githubIssue(WEBAPP, 17))).toBe(0);
    const pinned = readState();
    expect(pinned.generated_at).toBe(initialGeneratedAt);
    expect(pinned.queue[0]).toMatchObject({
      launchable: true,
      pinned: true,
      rank: 1,
      work_id: workId.githubIssue(WEBAPP, 17),
    });

    expect(await runConfig("unpin", workId.githubIssue(WEBAPP, 17))).toBe(0);
    const unpinned = readState();
    expect(unpinned.generated_at).toBe(initialGeneratedAt);
    expect(unpinned.queue[0]).toMatchObject({
      pinned: false,
      rank: 1,
      work_id: workId.githubIssue(WEBAPP, 18),
    });
  });

  test("preserves Source indisponible wait_reason when re-projecting paused false", async () => {
    const firstIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(await tick(healthySources())(["once", "--read-only"], firstIo)).toBe(
      0,
    );

    const failingTracker = healthySources({
      listTickets: (repo) =>
        Promise.resolve(
          repo === SITE
            ? {
                ...envelope<TicketItem>(`tracker:${repo}`, []),
                complete: false,
                errors: [
                  {
                    code: "auth",
                    message: "tracker failed",
                    source: `tracker:${repo}`,
                  },
                ],
              }
            : envelope(`tracker:${repo}`, [makeTicket(repo, 18, "P0")]),
        ),
    });
    const secondIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(await tick(failingTracker)(["once", "--read-only"], secondIo)).toBe(
      4,
    );

    expect(await runConfig("set", "paused", "true")).toBe(0);
    expect(await runConfig("set", "paused", "false")).toBe(0);
    const state = readState();
    expect(
      state.queue.find(
        (entry) => entry.work_id === workId.githubIssue(SITE, 21),
      ),
    ).toMatchObject({
      launchable: false,
      wait_reason: "Source indisponible",
    });
  });

  test("preserves review launchability when listMyPullRequests failed while listReviews succeeded", async () => {
    const partialForgeSources = healthySources({
      listMyPullRequests: (repo) =>
        Promise.resolve({
          ...envelope<PullRequestItem>(`forge:${repo}`, []),
          complete: false,
          errors: [
            {
              code: "source",
              message: "own PRs failed",
              source: `forge:${repo}`,
            },
          ],
        }),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
    });
    const tickIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(
      await tick(partialForgeSources)(["once", "--read-only"], tickIo),
    ).toBe(4);
    const before = readState();
    expect(before.sources.repos[WEBAPP]?.forge.ok).toBe(false);
    expect(before.queue[0]).toMatchObject({
      kind: "review",
      launchable: true,
      wait_reason: null,
      work_id: workId.githubPullRequest(WEBAPP, 101),
    });

    expect(await runConfig("set", "repo.acme/webapp.auto_review", "true")).toBe(
      0,
    );
    const after = readState();
    expect(after.capacity.repos[WEBAPP]?.auto_review).toBe(true);
    expect(after.queue[0]).toMatchObject({
      kind: "review",
      launchable: true,
      wait_reason: null,
      work_id: workId.githubPullRequest(WEBAPP, 101),
    });
  });

  test("leaves SQLite and state.json untouched when state.lock times out and fails fast on invalid args", async () => {
    await seedPublishedState();
    const stateLock = join(stateDir(), "state.lock");
    const registryPath = join(stateDir(), "registry.sqlite");

    await withLock(stateLock, 10, async () => {
      const invalidStart = Date.now();
      expect(await runConfig("set", "repo.acme/webapp.public", "true")).toBe(2);
      expect(Date.now() - invalidStart).toBeLessThan(1500);

      const immediateBusy = await withStateLock(stateLock, () => "never", 0);
      expect(immediateBusy.ok).toBe(false);

      expect(await runConfig("set", "paused", "true")).toBe(5);
    });

    expect(
      readOverridesFromRegistry(registryPath).get("paused"),
    ).toBeUndefined();
    expect(readState().paused).toBe(false);
  }, 15_000);

  test("skips re-projection cleanly when state.json is absent and leaves state.json untouched on invalid args", async () => {
    expect(await runConfig("set", "paused", "true")).toBe(0);
    expect(existsSync(statePath())).toBe(false);

    const tickIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(await tick(healthySources())(["once", "--read-only"], tickIo)).toBe(
      0,
    );
    const before = readFileSync(statePath(), "utf8");

    expect(await runConfig("set", "repo.acme/webapp.public", "true")).toBe(2);
    expect(readFileSync(statePath(), "utf8")).toBe(before);
  });

  test("does not block on cockpit.lock while serializing on state.lock", async () => {
    const tickIo = captureIo({
      env: env(),
      now: () => TICK_NOW,
      runTool: hcOneActive,
    });
    expect(await tick(healthySources())(["once", "--read-only"], tickIo)).toBe(
      0,
    );

    const cockpitLock = join(stateDir(), "cockpit.lock");
    const elapsedMs = await withLock(cockpitLock, 5, async () => {
      const start = Date.now();
      expect(await runConfig("set", "paused", "true")).toBe(0);
      return Date.now() - start;
    });
    expect(elapsedMs).toBeLessThan(2000);
    expect(readState().paused).toBe(true);

    const stateLock = join(stateDir(), "state.lock");
    const holderDone = Promise.withResolvers<null>();
    const events: string[] = [];
    const holder = withLock(stateLock, 5, async () => {
      events.push("holder:acquired");
      await Bun.sleep(150);
      events.push("holder:releasing");
      holderDone.resolve(null);
    });
    await Bun.sleep(30);
    const runWriter = async (): Promise<number> => {
      const code = await runConfig("set", "max_active", "4");
      events.push(`writer:${code}`);
      return code;
    };
    const writer = runWriter();
    await holderDone.promise;
    await holder;
    expect(await writer).toBe(0);
    expect(events).toEqual(["holder:acquired", "holder:releasing", "writer:0"]);
    expect(readState().capacity.max_active).toBe(4);
  });

  test("preserves overrides committed while cockpit-tick once is collecting and serializes concurrent config writes", async () => {
    await seedPublishedState();

    const collectionStarted = Promise.withResolvers<null>();
    const resumeCollection = Promise.withResolvers<null>();
    let notified = false;
    const slowSources = healthySources({
      listTickets: async (repo) => {
        if (repo === WEBAPP && !notified) {
          notified = true;
          collectionStarted.resolve(null);
          await resumeCollection.promise;
        }
        return envelope(
          `tracker:${repo}`,
          repo === WEBAPP
            ? [makeTicket(repo, 17, "P1"), makeTicket(repo, 18, "P0")]
            : [makeTicket(repo, 21, "P1")],
        );
      },
    });

    const tickPromise = tick(slowSources)(
      ["once", "--read-only"],
      captureIo({
        env: env(),
        now: () => new Date("2026-12-31T22:15:00.000Z"),
        runTool: hcOneActive,
      }),
    );
    await collectionStarted.promise;

    const codes = await Promise.all([
      runConfig("set", "paused", "true"),
      runConfig("set", "repo.acme/webapp.auto_tickets", "true"),
      runConfig("pin", workId.githubIssue(WEBAPP, 17)),
    ]);
    expect(codes).toEqual([0, 0, 0]);
    expect(readState()).toMatchObject({
      paused: true,
      queue: [
        expect.objectContaining({
          pinned: true,
          work_id: workId.githubIssue(WEBAPP, 17),
        }),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ],
    });

    resumeCollection.resolve(null);
    expect(await tickPromise).toBe(0);

    const finalState = readState();
    expect(String(finalState.generated_at)).toBe("2026-12-31T22:15:00.000Z");
    expect(finalState.paused).toBe(true);
    expect(finalState.capacity.repos[WEBAPP]?.auto_tickets).toBe(true);
    expect(finalState.queue[0]).toMatchObject({
      launchable: false,
      pinned: true,
      wait_reason: "Pause active",
      work_id: workId.githubIssue(WEBAPP, 17),
    });
  });
});

describe("autoDispatch re-checks live overrides between launches", () => {
  test("stops launching remaining queue items when paused becomes true mid-loop", async () => {
    const repo = await initGitRepo(join(home, "webapp"));
    writeBasicConfig(repo.path);
    expect(await runConfig("set", "max_active", "4")).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.max_active", "4")).toBe(0);
    expect(
      await runConfig("set", "repo.acme/webapp.auto_tickets", "true"),
    ).toBe(0);

    const sources: Sources = {
      getPullRequest: ({ repo: targetRepo }) =>
        Promise.resolve(envelope(`forge:${targetRepo}`, [])),
      listReviews: (targetRepo) =>
        Promise.resolve(envelope(`forge:${targetRepo}`, [])),
      listTickets: (targetRepo) =>
        Promise.resolve(
          envelope(
            `tracker:${targetRepo}`,
            targetRepo === WEBAPP
              ? [makeTicket(WEBAPP, 18, "P0"), makeTicket(WEBAPP, 17, "P1")]
              : [],
          ),
        ),
    };

    const { launched, runTool } = makeLaunchTool(
      repo.path,
      async (_id, seq) => {
        if (seq === 1) {
          expect(await runConfig("set", "paused", "true")).toBe(0);
        }
      },
    );
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), now: () => TICK_NOW, runTool }),
      ),
    ).toBe(0);

    expect(
      await autoDispatch(sources, captureIo({ env: env(), runTool })),
    ).toBe(1);
    expect(launched).toEqual([workId.githubIssue(WEBAPP, 18)]);
  });

  test("skips remaining tickets when auto_tickets is disabled mid-loop and skips reviews when auto_review is disabled mid-loop", async () => {
    const repo = await initGitRepo(join(home, "webapp"));
    writeBasicConfig(repo.path);
    expect(await runConfig("set", "max_active", "4")).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.max_active", "4")).toBe(0);
    expect(
      await runConfig("set", "repo.acme/webapp.auto_tickets", "true"),
    ).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.auto_review", "true")).toBe(
      0,
    );

    const sources: Sources = {
      getPullRequest: ({ repo: targetRepo }) =>
        Promise.resolve(envelope(`forge:${targetRepo}`, [])),
      listReviews: (targetRepo) =>
        Promise.resolve(
          envelope(
            `forge:${targetRepo}`,
            targetRepo === WEBAPP ? [makeReview(WEBAPP, 101, repo.sha)] : [],
          ),
        ),
      listTickets: (targetRepo) =>
        Promise.resolve(
          envelope(
            `tracker:${targetRepo}`,
            targetRepo === WEBAPP
              ? [makeTicket(WEBAPP, 18, "P0"), makeTicket(WEBAPP, 17, "P1")]
              : [],
          ),
        ),
    };

    const { launched, runTool } = makeLaunchTool(
      repo.path,
      async (_id, seq) => {
        if (seq === 1) {
          expect(
            await runConfig("set", "repo.acme/webapp.auto_tickets", "false"),
          ).toBe(0);
          expect(
            await runConfig("set", "repo.acme/webapp.auto_review", "false"),
          ).toBe(0);
        }
      },
    );
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), now: () => TICK_NOW, runTool }),
      ),
    ).toBe(0);

    expect(
      await autoDispatch(sources, captureIo({ env: env(), runTool })),
    ).toBe(1);
    expect(launched).toEqual([workId.githubIssue(WEBAPP, 18)]);
  });

  test("skips remaining conflicting PR fixes when auto_rebase is disabled mid-loop", async () => {
    const repo = await initGitRepo(join(home, "webapp"));
    writeBasicConfig(repo.path);
    expect(await runConfig("set", "max_active", "4")).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.max_active", "4")).toBe(0);
    expect(await runConfig("set", "repo.acme/webapp.auto_rebase", "true")).toBe(
      0,
    );

    const makeConflictingPr = (num: number): PullRequestItem => ({
      ...makeReview(WEBAPP, num, repo.sha),
      author: "fixture-me",
      mergeable: "conflicting",
      review_decision: "none",
    });
    const conflictingPrs: readonly PullRequestItem[] = [
      makeConflictingPr(301),
      makeConflictingPr(302),
    ];
    const sources: Sources = {
      getPullRequest: ({ number: prNumber, repo: targetRepo }) =>
        Promise.resolve(
          envelope(
            `forge:${targetRepo}`,
            conflictingPrs.filter((pr) => pr.number === prNumber),
          ),
        ),
      listMyPullRequests: (targetRepo) =>
        Promise.resolve(
          envelope(
            `forge:${targetRepo}`,
            targetRepo === WEBAPP ? conflictingPrs : [],
          ),
        ),
      listReviews: (targetRepo) =>
        Promise.resolve(envelope(`forge:${targetRepo}`, [])),
      listTickets: (targetRepo) =>
        Promise.resolve(envelope(`tracker:${targetRepo}`, [])),
    };

    const { launched, runTool } = makeLaunchTool(
      repo.path,
      async (_id, seq) => {
        if (seq === 1) {
          expect(
            await runConfig("set", "repo.acme/webapp.auto_rebase", "false"),
          ).toBe(0);
        }
      },
    );
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), now: () => TICK_NOW, runTool }),
      ),
    ).toBe(0);

    expect(
      await autoDispatch(sources, captureIo({ env: env(), runTool })),
    ).toBe(1);
    expect(launched).toEqual([workId.githubPullRequest(WEBAPP, 301)]);
  });
});

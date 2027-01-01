import type {
  Envelope,
  Repo,
  TicketItem,
  Timestamp,
  TriageItem,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import { listTriage, normalizeGithubTriage } from "../../src/issues/triage.ts";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { parseRepo, parseTimestamp, workId } from "../../src/contracts.ts";
import { autoDispatch } from "../../src/tick/watch.ts";
import { join } from "node:path";
import { liveSources } from "../../src/sources.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { run as runCli } from "../../src/cli.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const must = <Value>(value: Value | null): Value => {
  if (value === null) {
    throw new Error("invalid test value");
  }
  return value;
};

const WEBAPP = must(parseRepo("acme/webapp"));
const SITE = must(parseRepo("acme/site"));
const BILLING = must(parseRepo("acme/billing-api"));
const AT = must(parseTimestamp("2026-12-31T22:00:00.000Z"));
const AT_OLDER = must(parseTimestamp("2026-12-31T20:00:00.000Z"));
const AT_NEWER = must(parseTimestamp("2026-12-31T22:15:00.000Z"));

let home = "";

const env = (): Record<string, string> => ({
  HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
  XDG_STATE_HOME: join(home, "state"),
});

const statePath = (): string =>
  join(home, "state", "herdr-cockpit", "state.json");
const configPath = (): string =>
  join(home, "config", "herdr-cockpit", "config.toml");

function writeConfig(extraWebapp = ""): void {
  mkdirSync(join(home, "config", "herdr-cockpit"), { recursive: true });
  writeFileSync(
    configPath(),
    `paused = false
max_active = 2

[repos."acme/webapp"]
checkout = "${join(home, "webapp")}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 1
auto_tickets = true
${extraWebapp}

[repos."acme/site"]
checkout = "${join(home, "site")}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 1
auto_tickets = false

[repos."acme/billing-api"]
checkout = "${join(home, "billing-api")}"
forge = "bitbucket"
tracker = "linear"
linear = { workspace = "acme", team = "REP" }
public = false
trusted = true
max_active = 1
`,
  );
}

async function initGitRepo(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const run = async (args: readonly string[]): Promise<void> => {
    const res = await realRunTool(["git", ...args], {
      cwd: dir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(`git failed: ${JSON.stringify(res)}`);
    }
  };
  await run(["init", "-b", "main"]);
  await run(["config", "user.email", "probe@example.test"]);
  await run(["config", "user.name", "Probe"]);
  writeFileSync(join(dir, "README.md"), "hi\n");
  await run(["add", "README.md"]);
  await run(["commit", "-m", "init"]);
}

function envelope<Item>(
  source: string,
  items: readonly Item[],
): Envelope<Item> {
  return { complete: true, errors: [], items, observed_at: AT, source, v: 1 };
}

function makeTriage(
  repo: Repo,
  number: number,
  createdAt: Timestamp,
): TriageItem {
  return {
    author: "Veille",
    body_excerpt: `Aperçu #${String(number)}`,
    created_at: createdAt,
    labels: ["triage"],
    number,
    repo,
    title: `Triage #${String(number)}`,
    url: `https://github.com/${repo}/issues/${String(number)}`,
    work_id: workId.githubIssue(repo, number),
  };
}

function makeTicket(repo: Repo, number: number): TicketItem {
  return {
    blocked_by: [],
    key: `#${String(number)}`,
    priority: "P1",
    repo,
    state: "ready",
    title: `Assigned #${String(number)}`,
    tracker: "github",
    updated_at: AT,
    url: `https://github.com/${repo}/issues/${String(number)}`,
    work_id: workId.githubIssue(repo, number),
  };
}

const emptyHc: RunTool = (argv): Promise<ToolResult> => {
  if (argv[0] === "hc" && argv[1] === "ls") {
    return Promise.resolve({
      kind: "ok",
      stderr: "",
      stdout: JSON.stringify({ terminals: [] }),
    });
  }
  return Promise.resolve({
    code: 1,
    kind: "failed",
    stderr: `unexpected ${argv.join(" ")}`,
    stdout: "",
  });
};

function createAssignLifecycleHarness(): {
  readonly sources: Sources;
  readonly runTool: RunTool;
  readonly launchedArgvs: (readonly string[])[];
} {
  let assigned = false;
  const launchedArgvs: (readonly string[])[] = [];
  const sources: Sources = {
    getPullRequest: ({ repo }) =>
      Promise.resolve(envelope(`forge:${repo}`, [])),
    listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
    listTickets: (repo) =>
      Promise.resolve(
        envelope(
          `tracker:${repo}`,
          repo === WEBAPP && assigned ? [makeTicket(WEBAPP, 88)] : [],
        ),
      ),
    listTriage: (repo) =>
      Promise.resolve(
        envelope(
          `triage:${repo}`,
          repo === WEBAPP && !assigned
            ? [makeTriage(WEBAPP, 88, AT_NEWER)]
            : [],
        ),
      ),
  };
  const runTool: RunTool = (argv, options) => {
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
          address: "t88",
          first_message: { sent: true, started: true, turn: 0 },
        }),
      });
    }
    if (argv[0] === "gh" && argv[2] === "view") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          assignees: [],
          number: 88,
          state: "OPEN",
          url: "https://github.com/acme/webapp/issues/88",
        }),
      });
    }
    if (argv[0] === "gh" && argv[2] === "edit") {
      assigned = true;
      return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
    }
    if (argv[0] === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    return gitOnlyRunTool(argv, options);
  };
  return { launchedArgvs, runTool, sources };
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "herdr-triage-")));
  writeConfig();
});

afterEach(() => {
  rmSync(home, { force: true, recursive: true });
});

describe("triage collection and projection in cockpit-tick", () => {
  test("liveSources exposes listTriage", () => {
    expect(liveSources.listTriage).toBe(listTriage);
  });

  test("collects GitHub unassigned issues sorted newest-first, skips Linear repos, and never adds them to tickets[] or queue[]", async () => {
    const triageReposCalled: string[] = [];
    const sources: Sources = {
      getPullRequest: ({ repo }) =>
        Promise.resolve(envelope(`forge:${repo}`, [])),
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
      listTriage: (repo) => {
        triageReposCalled.push(repo);
        if (repo === WEBAPP) {
          return Promise.resolve(
            envelope(`triage:${repo}`, [makeTriage(WEBAPP, 10, AT_OLDER)]),
          );
        }
        return Promise.resolve(
          envelope(`triage:${repo}`, [makeTriage(SITE, 20, AT_NEWER)]),
        );
      },
    };

    const io = captureIo({ env: env(), runTool: emptyHc });
    expect(await tick(sources)(["once", "--read-only", "--json"], io)).toBe(0);
    expect(triageReposCalled.toSorted()).toEqual(["acme/site", "acme/webapp"]);

    const state = JSON.parse(readFileSync(statePath(), "utf8")) as State;
    expect(state.triage?.map((item) => item.work_id)).toEqual([
      workId.githubIssue(SITE, 20),
      workId.githubIssue(WEBAPP, 10),
    ]);
    expect(state.tickets).toEqual([]);
    expect(state.queue).toEqual([]);
    expect(state.sources.repos[WEBAPP]?.triage?.ok).toBe(true);
    expect(state.sources.repos[SITE]?.triage?.ok).toBe(true);
    expect(state.sources.repos[BILLING]?.triage).toBeUndefined();
    expect(state.capacity.repos[WEBAPP]?.auto_tickets).toBe(true);
    expect(state.capacity.repos[SITE]?.auto_tickets).toBe(false);
  });

  test("isolates triage failure per repo and does not block collecting or auto-launching assigned tickets", async () => {
    await initGitRepo(join(home, "webapp"));
    writeConfig('ticket_template = "agy"');

    const assigned = makeTicket(WEBAPP, 42);
    const sources: Sources = {
      getPullRequest: ({ repo }) =>
        Promise.resolve(envelope(`forge:${repo}`, [])),
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo) =>
        Promise.resolve(
          envelope(`tracker:${repo}`, repo === WEBAPP ? [assigned] : []),
        ),
      listTriage: (repo) => {
        if (repo === WEBAPP) {
          return Promise.resolve({
            complete: false,
            errors: [
              {
                code: "source",
                message: "HTTP 502 triage failed",
                source: `triage:${repo}`,
              },
            ],
            items: [],
            observed_at: AT,
            source: `triage:${repo}`,
            v: 1,
          });
        }
        return Promise.resolve(
          envelope(`triage:${repo}`, [makeTriage(SITE, 30, AT_NEWER)]),
        );
      },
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
            address: "t99",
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

    const tickIo = captureIo({ env: env(), runTool: hybridTool });
    expect(await tick(sources)(["once", "--read-only", "--json"], tickIo)).toBe(
      4,
    );

    const state = JSON.parse(readFileSync(statePath(), "utf8")) as State;
    expect(state.sources.repos[WEBAPP]?.triage).toEqual({
      complete: false,
      error: "HTTP 502 triage failed",
      observed_at: null,
      ok: false,
    });
    expect(state.sources.repos[WEBAPP]?.tracker.ok).toBe(true);
    expect(state.errors).toContainEqual({
      code: "source",
      message: "HTTP 502 triage failed",
      source: "triage:acme/webapp",
    });
    expect(state.triage?.map((item) => item.work_id)).toEqual([
      workId.githubIssue(SITE, 30),
    ]);
    expect(state.tickets.map((item) => item.work_id)).toEqual([
      assigned.work_id,
    ]);
    expect(state.queue[0]).toMatchObject({
      launchable: true,
      work_id: assigned.work_id,
    });

    const dispatchIo = captureIo({ env: env(), runTool: hybridTool });
    expect(await autoDispatch(sources, dispatchIo)).toBe(1);
    expect(launchedArgvs).toHaveLength(1);
    expect(launchedArgvs[0]).toContain(`work.id=${assigned.work_id}`);
  });

  test("preserves previous triage items for a repo whose triage fetch fails and drops items once assigned or closed", async () => {
    const issue = makeTriage(WEBAPP, 77, AT_NEWER);
    let mode: "present" | "failed" | "gone" = "present";
    const sources: Sources = {
      getPullRequest: ({ repo }) =>
        Promise.resolve(envelope(`forge:${repo}`, [])),
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
      listTriage: (repo) => {
        if (repo !== WEBAPP || mode === "gone") {
          return Promise.resolve(envelope(`triage:${repo}`, []));
        }
        if (mode === "failed") {
          return Promise.resolve({
            complete: false,
            errors: [
              {
                code: "timeout",
                message: "timed out",
                source: `triage:${repo}`,
              },
            ],
            items: [],
            observed_at: AT,
            source: `triage:${repo}`,
            v: 1,
          });
        }
        return Promise.resolve(envelope(`triage:${repo}`, [issue]));
      },
    };

    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), runTool: emptyHc }),
      ),
    ).toBe(0);
    expect(
      (JSON.parse(readFileSync(statePath(), "utf8")) as State).triage,
    ).toHaveLength(1);

    mode = "failed";
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), runTool: emptyHc }),
      ),
    ).toBe(4);
    const duringFailure = JSON.parse(
      readFileSync(statePath(), "utf8"),
    ) as State;
    expect(duringFailure.triage).toHaveLength(1);
    expect(duringFailure.sources.repos[WEBAPP]?.triage).toMatchObject({
      observed_at: AT,
      ok: false,
    });

    mode = "gone";
    expect(
      await tick(sources)(
        ["once", "--read-only"],
        captureIo({ env: env(), runTool: emptyHc }),
      ),
    ).toBe(0);
    expect(
      (JSON.parse(readFileSync(statePath(), "utf8")) as State).triage,
    ).toEqual([]);
  });
});

describe("cockpit-tick triage CLI action", () => {
  const unusedSources: Sources = {
    getPullRequest: () => Promise.reject(new Error("unused")),
    listReviews: () => Promise.reject(new Error("unused")),
    listTickets: () => Promise.reject(new Error("unused")),
  };

  test("assigns an open unassigned GitHub issue after re-reading it on GitHub and does not launch any agent", async () => {
    const calls: (readonly string[])[] = [];
    const io = captureIo({
      env: env(),
      runTool: (argv) => {
        calls.push(argv);
        if (argv[2] === "view") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({
              assignees: [],
              number: 51,
              state: "OPEN",
              url: "https://github.com/acme/webapp/issues/51",
            }),
          });
        }
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
      },
    });

    const code = await tick(unusedSources)(
      ["triage", "--action", "assign", "--id", "github:acme/webapp/issues/51"],
      io,
    );
    expect(code).toBe(0);
    expect(calls).toEqual([
      [
        "gh",
        "issue",
        "view",
        "51",
        "-R",
        "acme/webapp",
        "--json",
        "number,state,assignees,url",
      ],
      [
        "gh",
        "issue",
        "edit",
        "51",
        "-R",
        "acme/webapp",
        "--add-assignee",
        "@me",
      ],
    ]);
    expect(JSON.parse(io.stdout())).toMatchObject({
      action: "assign",
      number: 51,
      repo: "acme/webapp",
      state: "assigned",
      v: 1,
      work_id: "github:acme/webapp/issues/51",
    });
  });

  test("closes an open unassigned GitHub issue with reason not planned without assigning or launching", async () => {
    const calls: (readonly string[])[] = [];
    const io = captureIo({
      env: env(),
      runTool: (argv) => {
        calls.push(argv);
        if (argv[2] === "view") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify({
              assignees: [],
              number: 52,
              state: "OPEN",
              url: "https://github.com/acme/webapp/issues/52",
            }),
          });
        }
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
      },
    });

    const code = await tick(unusedSources)(
      ["triage", "--action", "close", "--id", "github:acme/webapp/issues/52"],
      io,
    );
    expect(code).toBe(0);
    expect(calls[1]).toEqual([
      "gh",
      "issue",
      "close",
      "52",
      "-R",
      "acme/webapp",
      "--reason",
      "not planned",
    ]);
    expect(JSON.parse(io.stdout())).toMatchObject({
      action: "close",
      number: 52,
      reason: "not_planned",
      repo: "acme/webapp",
      state: "closed",
      v: 1,
      work_id: "github:acme/webapp/issues/52",
    });
  });

  test("refuses with exit 5 without modifying when the issue is already closed, already assigned, or a PR", async () => {
    const scenarios = [
      {
        label: "closed",
        payload: {
          assignees: [],
          number: 60,
          state: "CLOSED",
          url: "https://github.com/acme/webapp/issues/60",
        },
      },
      {
        label: "assigned",
        payload: {
          assignees: [{ login: "alice" }],
          number: 61,
          state: "OPEN",
          url: "https://github.com/acme/webapp/issues/61",
        },
      },
      {
        label: "pull request",
        payload: {
          assignees: [],
          number: 62,
          state: "OPEN",
          url: "https://github.com/acme/webapp/pull/62",
        },
      },
      {
        label: "transferred issue",
        payload: {
          assignees: [],
          number: 99,
          state: "OPEN",
          url: "https://github.com/other/repo/issues/99",
        },
      },
    ];

    for (const scenario of scenarios) {
      const targetNumber =
        scenario.label === "transferred issue" ? 63 : scenario.payload.number;
      const calls: (readonly string[])[] = [];
      const io = captureIo({
        env: env(),
        runTool: (argv) => {
          calls.push(argv);
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: JSON.stringify(scenario.payload),
          });
        },
      });
      const code = await tick(unusedSources)(
        [
          "triage",
          "--action",
          "assign",
          "--id",
          `github:acme/webapp/issues/${String(targetNumber)}`,
        ],
        io,
      );
      expect(code, scenario.label).toBe(5);
      expect(calls, scenario.label).toHaveLength(1);
      expect(io.stderr(), scenario.label).toContain("cockpit-tick triage:");
    }
  });

  test("assigning moves the issue into tickets/queue on next tick and respects effective auto_tickets overrides", async () => {
    await initGitRepo(join(home, "webapp"));
    writeConfig('ticket_template = "agy"');

    const harness = createAssignLifecycleHarness();
    const runWith = (args: readonly string[]): Promise<number> =>
      tick(harness.sources)(
        args,
        captureIo({ env: env(), runTool: harness.runTool }),
      );
    const dispatch = (): Promise<number> =>
      autoDispatch(
        harness.sources,
        captureIo({ env: env(), runTool: harness.runTool }),
      );

    const setAutoTickets = (enabled: boolean): Promise<number> =>
      runCli(
        "cockpit-config",
        ["set", "repo.acme/webapp.auto_tickets", String(enabled)],
        captureIo({ env: env() }),
      );

    expect(await runWith(["once", "--read-only", "--json"])).toBe(0);
    expect(await dispatch()).toBe(0);
    expect(await setAutoTickets(false)).toBe(0);
    expect(
      await runWith([
        "triage",
        "--action",
        "assign",
        "--id",
        "github:acme/webapp/issues/88",
      ]),
    ).toBe(0);
    expect(harness.launchedArgvs).toHaveLength(0);
    expect(await runWith(["once", "--read-only", "--json"])).toBe(0);
    const afterOverride = JSON.parse(
      readFileSync(statePath(), "utf8"),
    ) as State;
    expect({
      autoTickets: afterOverride.capacity.repos[WEBAPP]?.auto_tickets,
      tickets: afterOverride.tickets.map((item) => item.work_id),
      triage: afterOverride.triage,
    }).toEqual({
      autoTickets: false,
      tickets: [workId.githubIssue(WEBAPP, 88)],
      triage: [],
    });
    expect(await dispatch()).toBe(0);
    expect(await setAutoTickets(true)).toBe(0);
    expect(await runWith(["once", "--read-only", "--json"])).toBe(0);
    expect(await dispatch()).toBe(1);
    expect(harness.launchedArgvs).toHaveLength(1);
    expect(harness.launchedArgvs[0]).toContain(
      "work.id=github:acme/webapp/issues/88",
    );
  });

  test("publishes valid state.json under 768 KiB even with 250 issues carrying very long bodies", async () => {
    const hugeBody = `${"Texte très long d'une issue générée par un bot. ".repeat(200)}\nOuvert par : Amélioration continue`;
    const normalized = normalizeGithubTriage(
      Array.from({ length: 250 }, (_unused, index) => ({
        assignees: [],
        author: { login: "fixture-me" },
        body: hugeBody,
        createdAt: `2026-12-31T20:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}Z`,
        labels: [{ name: "auto" }],
        number: index + 1,
        state: "OPEN",
        title: `Issue #${String(index + 1)}`,
        url: `https://github.com/acme/webapp/issues/${String(index + 1)}`,
      })),
      WEBAPP,
    );
    const items = normalized?.items ?? [];
    const sources: Sources = {
      getPullRequest: ({ repo }) =>
        Promise.resolve(envelope(`forge:${repo}`, [])),
      listReviews: (repo) => Promise.resolve(envelope(`forge:${repo}`, [])),
      listTickets: (repo) => Promise.resolve(envelope(`tracker:${repo}`, [])),
      listTriage: (repo) =>
        Promise.resolve(
          envelope(`triage:${repo}`, repo === WEBAPP ? items : []),
        ),
    };
    const io = captureIo({ env: env(), runTool: emptyHc });
    expect(await tick(sources)(["once", "--read-only", "--json"], io)).toBe(0);
    const raw = readFileSync(statePath(), "utf8");
    expect(Buffer.byteLength(raw)).toBeLessThan(768 * 1024);
    const state = JSON.parse(raw) as State;
    expect(state.triage).toHaveLength(100);
    expect(state.triage?.[0]?.number).toBe(250);
    expect(state.triage?.[0]?.author).toBe("Amélioration continue");
  });

  test("refuses unconfigured repositories, Linear repositories, and bad usage with exit 2 without calling gh", async () => {
    let called = false;
    const tool: RunTool = () => {
      called = true;
      return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
    };

    const cases: readonly (readonly string[])[] = [
      ["triage", "--action", "assign", "--id", "github:acme/unknown/issues/1"],
      [
        "triage",
        "--action",
        "close",
        "--id",
        "github:acme/billing-api/issues/1",
      ],
      ["triage", "--action", "assign", "--id", "github:acme/webapp/pull/1"],
      ["triage", "--action", "assign", "--id", "linear:REP-1"],
      ["triage", "--action", "defer", "--id", "github:acme/webapp/issues/1"],
      ["triage", "--id", "github:acme/webapp/issues/1"],
    ];

    for (const argv of cases) {
      const io = captureIo({ env: env(), runTool: tool });
      expect(await tick(unusedSources)(argv, io), argv.join(" ")).toBe(2);
    }
    expect(called).toBe(false);
  });

  test("returns exit 3 on GitHub failure and exit 6 on mutation timeout", async () => {
    const viewErrIo = captureIo({
      env: env(),
      runTool: () =>
        Promise.resolve({
          code: 1,
          kind: "failed",
          stderr: "HTTP 503",
          stdout: "",
        }),
    });
    expect(
      await tick(unusedSources)(
        [
          "triage",
          "--action",
          "assign",
          "--id",
          "github:acme/webapp/issues/70",
        ],
        viewErrIo,
      ),
    ).toBe(3);
    expect(viewErrIo.stderr()).toContain("HTTP 503");

    const mutErrIo = captureIo({
      env: env(),
      runTool: (argv) =>
        Promise.resolve(
          argv[2] === "view"
            ? {
                kind: "ok",
                stderr: "",
                stdout: JSON.stringify({
                  assignees: [],
                  number: 71,
                  state: "OPEN",
                  url: "https://github.com/acme/webapp/issues/71",
                }),
              }
            : {
                code: 1,
                kind: "failed",
                stderr: "mutation failed",
                stdout: "",
              },
        ),
    });
    expect(
      await tick(unusedSources)(
        ["triage", "--action", "close", "--id", "github:acme/webapp/issues/71"],
        mutErrIo,
      ),
    ).toBe(3);
    expect(mutErrIo.stderr()).toContain("mutation failed");

    const mutTimeoutIo = captureIo({
      env: env(),
      runTool: (argv) =>
        Promise.resolve(
          argv[2] === "view"
            ? {
                kind: "ok",
                stderr: "",
                stdout: JSON.stringify({
                  assignees: [],
                  number: 72,
                  state: "OPEN",
                  url: "https://github.com/acme/webapp/issues/72",
                }),
              }
            : { kind: "timeout" },
        ),
    });
    expect(
      await tick(unusedSources)(
        [
          "triage",
          "--action",
          "assign",
          "--id",
          "github:acme/webapp/issues/72",
        ],
        mutTimeoutIo,
      ),
    ).toBe(6);
  });
});

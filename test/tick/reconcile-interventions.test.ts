import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import { describe, expect, test } from "bun:test";
import {
  getTerminal,
  interruptTerminal,
  sendToTerminal,
} from "../../src/tick/hc-actions.ts";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { reserveRun, writeDelivery } from "../../src/tick/run-store.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { reconcileRun } from "../../src/tick/lifecycle.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const SHA_B: Sha =
  parseSha("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") ?? fail("shaB");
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

interface StateSummary {
  readonly interventions: readonly {
    readonly fingerprint: string;
    readonly title: string;
    readonly body: string;
    readonly delivery: string;
  }[];
}

function setupOnceEnv(): {
  readonly env: Readonly<Record<string, string>>;
  readonly dbPath: string;
  readonly statePath: string;
  readonly pr: PullRequestItem;
  readonly ticket: TicketItem;
} {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "once-int-")));
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(
    join(cfgDir, "config.toml"),
    `[repos."acme/webapp"]\ncheckout = "${base}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
  );
  const env = {
    HOME: base,
    XDG_CONFIG_HOME: join(base, "cfg"),
    XDG_STATE_HOME: join(base, "state"),
  };
  const dbPath = join(base, "state", "herdr-cockpit", "registry.sqlite");
  const db = openRegistry(dbPath);
  const ticketWork = workId.githubIssue(REPO, 12);
  const fixWork = workId.githubPullRequest(REPO, 9);
  reserveRun(db, {
    kind: "ticket",
    now: TS_1,
    repo: REPO,
    runId: "20261231T220000Z-aaaa11",
    sha: null,
    workId: ticketWork,
  });
  db.query(
    "UPDATE runs SET state = 'active', terminal_id = 't12' WHERE run_id = ?",
  ).run("20261231T220000Z-aaaa11");
  reserveRun(db, {
    kind: "fix",
    now: TS_1,
    repo: REPO,
    runId: "20261231T220000Z-bbbb22",
    sha: SHA_A,
    workId: fixWork,
  });
  db.query(
    "UPDATE runs SET state = 'active', terminal_id = 't99' WHERE run_id = ?",
  ).run("20261231T220000Z-bbbb22");
  db.close();
  const pr: PullRequestItem = {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_ref: "fix/real-branch",
    head_sha: SHA_B,
    is_draft: false,
    my_review: null,
    number: 9,
    repo: REPO,
    review_decision: "approved",
    state: "open",
    title: "Fix PR",
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/pull/9",
    work_id: fixWork,
  };
  const ticket: TicketItem = {
    blocked_by: [],
    key: "#12",
    priority: null,
    repo: REPO,
    state: "started",
    title: "Stuck ticket",
    tracker: "github",
    updated_at: TS_2,
    url: "https://github.com/acme/webapp/issues/12",
    work_id: ticketWork,
  };
  return {
    dbPath,
    env,
    pr,
    statePath: join(base, "state", "herdr-cockpit", "state.json"),
    ticket,
  };
}

async function seedRepoWithBranch(branch: string): Promise<{
  readonly base: string;
  readonly repoDir: string;
  readonly headSha: Sha;
}> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fix-headref-")));
  const repoDir = join(base, "webapp");
  mkdirSync(repoDir, { recursive: true });
  const runGit = async (args: readonly string[]): Promise<string> => {
    const res = await realRunTool(["git", ...args], {
      cwd: repoDir,
      timeoutMs: 10_000,
    });
    if (res.kind !== "ok") {
      throw new Error(JSON.stringify(res));
    }
    return res.stdout.trim();
  };
  await runGit(["init", "-b", "main"]);
  await runGit(["config", "user.email", "p@example.test"]);
  await runGit(["config", "user.name", "P"]);
  writeFileSync(join(repoDir, "a.txt"), "1\n");
  await runGit(["add", "a.txt"]);
  await runGit(["commit", "-m", "init"]);
  await runGit(["branch", branch]);
  const headSha = parseSha(await runGit(["rev-parse", "HEAD"])) ?? fail("sha");
  return { base, headSha, repoDir: realpathSync(repoDir) };
}

describe("PR #12 review fixes", () => {
  test("hc-actions distinguishes not_found (exit 3) from Core failure, uses -- on send, and >10s timeout on interrupt", async () => {
    const calls: { argv: readonly string[]; timeoutMs: number }[] = [];
    const runTool: RunTool = (argv, options) => {
      calls.push({ argv, timeoutMs: options.timeoutMs });
      if (argv[1] === "get" && argv[2] === "missing") {
        return Promise.resolve({
          code: 3,
          kind: "failed",
          stderr: "not_found",
          stdout: "",
        });
      }
      if (argv[1] === "get" && argv[2] === "down") {
        return Promise.resolve({ kind: "timeout" });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ sent: true }),
      });
    };
    const io = captureIo({ runTool });
    expect(await getTerminal("missing", io)).toEqual({ kind: "not_found" });
    const down = await getTerminal("down", io);
    expect(down.kind).toBe("error");
    await sendToTerminal("t1", "-y", io);
    await interruptTerminal("t1", io);
    expect(calls[2]?.argv).toEqual(["hc", "send", "--json", "--", "t1", "-y"]);
    expect(calls[3]?.timeoutMs).toBeGreaterThan(10_000);
  });

  test("reconcileRun keeps run active on Core failure and marks lost only on exit 3", async () => {
    const base = mkdtempSync(join(tmpdir(), "core-err-"));
    const db = openRegistry(join(base, "registry.sqlite"));
    const work = workId.githubIssue(REPO, 8);
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: "20261231T220000Z-abcdef",
      sha: null,
      workId: work,
    });
    const run = {
      attempt: 1,
      kind: "ticket" as const,
      repo: REPO,
      run_id: "20261231T220000Z-abcdef",
      sha: null,
      started_at: TS_1,
      state: "active" as const,
      terminal_id: "t8",
      updated_at: TS_1,
      verdict: null,
      work_id: work,
    };
    try {
      const onError = await reconcileRun(
        { kind: "ticket", run, stateDirectory: base },
        db,
        captureIo({ runTool: () => Promise.resolve({ kind: "timeout" }) }),
      );
      expect(onError).toEqual({ action: "keep" });
      expect(
        db
          .query<{ state: string }, [string]>(
            "SELECT state FROM runs WHERE run_id = ?",
          )
          .get(run.run_id)?.state,
      ).toBe("reserved");

      const onMissing = await reconcileRun(
        { kind: "ticket", run, stateDirectory: base },
        db,
        captureIo({
          runTool: () =>
            Promise.resolve({
              code: 3,
              kind: "failed",
              stderr: "",
              stdout: "",
            }),
        }),
      );
      expect(onMissing).toEqual({
        action: "arbitrate",
        reason: "Terminal introuvable",
      });
      expect(
        db
          .query<{ state: string }, [string]>(
            "SELECT state FROM runs WHERE run_id = ?",
          )
          .get(run.run_id)?.state,
      ).toBe("lost");
    } finally {
      db.close();
    }
  });

  test("cockpit-tick once projects blocked hc terminals, failed-closure runs, and deliveries, and closes fix on new forge SHA", async () => {
    const { dbPath, env, pr, statePath, ticket } = setupOnceEnv();
    const closedTerminals: string[] = [];
    const runTool: RunTool = (argv) => {
      if (argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            terminals: [
              { address: "t12", state: "live", status: "done" },
              { address: "t99", state: "live", status: "done" },
              {
                address: "t55",
                name: "agent-55",
                state: "live",
                status: "blocked",
              },
            ],
          }),
        });
      }
      if (argv[1] === "get") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({
            state: "live",
            status: { msg: "Aucune modification requise", state: "done" },
          }),
        });
      }
      if (argv[1] === "kill") {
        closedTerminals.push(argv[2] ?? "");
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ address: argv[2], state: "finished" }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ removed: argv[2] }),
      });
    };
    const tool = tick({
      getPullRequest: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [pr],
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
    });

    expect(await tool(["once", "--json"], captureIo({ env, runTool }))).toBe(0);
    expect(closedTerminals).toEqual(["t99"]);
    const published = JSON.parse(
      await Bun.file(statePath).text(),
    ) as StateSummary;
    expect(validateState(published)).toBe(true);
    const stuckItem = published.interventions.find(
      (item) => item.title === "#12 · Stuck ticket — Terminé sans PR",
    );
    expect(stuckItem?.body).toBe(
      "Terminal terminé sans PR liée ni fichier résultat (statut done : Aucune modification requise).",
    );

    const blockedItem = published.interventions.find(
      (item) => item.title === "agent-55 — Bloqué",
    );
    expect(blockedItem).toBeDefined();
    const db2 = openRegistry(dbPath);
    if (blockedItem !== undefined) {
      writeDelivery(db2, {
        fingerprint: blockedItem.fingerprint,
        itemId: "t55",
        now: TS_2,
        sentAt: TS_2,
        state: "uncertain",
      });
    }
    db2.close();
    expect(
      await tool(
        ["once", "--read-only", "--json"],
        captureIo({ env, runTool }),
      ),
    ).toBe(0);
    const republished = JSON.parse(
      await Bun.file(statePath).text(),
    ) as StateSummary;
    expect(validateState(republished)).toBe(true);
    expect(
      republished.interventions.find(
        (item) => item.fingerprint === blockedItem?.fingerprint,
      )?.delivery,
    ).toBe("uncertain");
  });

  test("fix launch uses PR head_ref branch instead of pr-<n>", async () => {
    const { base, headSha, repoDir } = await seedRepoWithBranch("feat/my-pr");
    const cfgDir = join(base, "cfg", "herdr-cockpit");
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(
      join(cfgDir, "config.toml"),
      `[repos."acme/webapp"]\ncheckout = "${repoDir}"\nforge = "github"\ntracker = "github"\npublic = false\ntrusted = true\n`,
    );
    const env = {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    };
    const prWork = workId.githubPullRequest(REPO, 9);
    const pr: PullRequestItem = {
      author: "alice",
      ci: "fail",
      forge: "github",
      head_ref: "feat/my-pr",
      head_sha: headSha,
      is_draft: false,
      my_review: null,
      number: 9,
      repo: REPO,
      review_decision: "changes-needed",
      state: "open",
      title: "Fix",
      updated_at: TS_2,
      url: "https://github.com/acme/webapp/pull/9",
      work_id: prWork,
    };
    const hybrid: RunTool = (argv, opts) => {
      if (argv[0] === "git") {
        return realRunTool(argv, opts);
      }
      if (argv[1] === "ls") {
        return Promise.resolve({
          kind: "ok",
          stderr: "",
          stdout: JSON.stringify({ terminals: [] }),
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t88",
          first_message: { sent: true },
        }),
      });
    };
    const tool = tick({
      getPullRequest: () =>
        Promise.resolve({
          complete: true,
          errors: [],
          items: [pr],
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
          items: [],
          observed_at: TS_2,
          source: `tracker:${REPO}`,
          v: 1,
        }),
    });
    const io = captureIo({ env, runTool: hybrid });
    expect(await tool(["fix", "--id", prWork, "--if-sha", headSha], io)).toBe(
      0,
    );
    const out = JSON.parse(io.stdout()) as { readonly worktree: string };
    expect(out.worktree).toEndWith("/webapp/feat-my-pr");
  });
});

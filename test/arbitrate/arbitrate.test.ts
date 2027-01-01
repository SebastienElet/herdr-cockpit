import {
  AUDIT_FILE,
  FULL_AUTO_BLOCKERS,
  FULL_AUTO_BLOCKER_CODES,
} from "../../src/arbitrate/store.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Sources, State } from "../../src/tick/types.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { run } from "../../src/cli.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const NOW = "2026-12-31T22:30:00Z";
const REV_A = "a".repeat(64);
const REV_B = "b".repeat(64);

const CONFIG = `
paused = false
max_active = 2

[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true
product_project = "Webapp"

[repos."acme/billing-api"]
checkout = "~/Code/billing-api"
forge = "github"
tracker = "github"
public = false
trusted = true
product_project = "Billing"
`;

let home = "";

const env = (
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> => ({
  HERDR_PRODUCT_DISCOVERY_REVIEW: join(home, "review.ts"),
  HERDR_PRODUCT_INBOX: join(home, "inbox.md"),
  HOME: home,
  XDG_CONFIG_HOME: join(home, "config"),
  XDG_STATE_HOME: join(home, "state"),
  ...extra,
});
const stateDir = (): string => join(home, "state", "herdr-cockpit");

const emptySources: Sources = {
  getPullRequest: () =>
    Promise.resolve({
      complete: true,
      errors: [],
      items: [],
      observed_at: NOW as never,
      source: "forge:acme/webapp",
      v: 1 as const,
    }),
  listReviews: (repo: string) =>
    Promise.resolve({
      complete: true,
      errors: [],
      items: [],
      observed_at: NOW as never,
      source: `forge:${repo}`,
      v: 1 as const,
    }),
  listTickets: (repo: string) =>
    Promise.resolve({
      complete: true,
      errors: [],
      items: [],
      observed_at: NOW as never,
      source: `tracker:${repo}`,
      v: 1 as const,
    }),
};

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "herdr-cockpit-arbitrate-"));
  mkdirSync(join(home, "config", "herdr-cockpit"), { recursive: true });
  writeFileSync(join(home, "config", "herdr-cockpit", "config.toml"), CONFIG);
  writeFileSync(join(home, "inbox.md"), "# dummy\n");
  writeFileSync(join(home, "review.ts"), "// dummy\n");
});

afterEach(() => {
  rmSync(home, { force: true, recursive: true });
});

function makeTool(
  activeCount: number,
  options: Readonly<{ conflict?: boolean }> = {},
): { runTool: RunTool; calls: string[][] } {
  const calls: string[][] = [];
  const runTool: RunTool = (argv): Promise<ToolResult> => {
    calls.push([...argv]);
    if (argv[0] === "bun" && argv.includes("--detailed")) {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          decisions: [
            {
              affects: ["Q001", "Q002"],
              id: "D001",
              note: "2026-12-29. Options A/B.",
              options: [
                {
                  key: "A",
                  label: "Strict mode",
                  recommended: true,
                  source_date: "2026-12-29",
                },
                {
                  key: "B",
                  label: "Permissive",
                  recommended: false,
                  source_date: null,
                },
              ],
              project: "Webapp",
              state: "proposed",
              subject: "Default export mode?",
              unlocks: ["Q001"],
            },
            {
              affects: ["Q010"],
              id: "D002",
              note: "2026-12-29. Billing option.",
              options: [],
              project: "Billing",
              state: "proposed",
              subject: "Invoice currency?",
              unlocks: ["Q010"],
            },
          ],
          revision: REV_A,
        }),
      });
    }
    if (argv[0] === "bun" && (argv[2] === "decide" || argv[2] === "defer")) {
      if (options.conflict === true) {
        return Promise.resolve({
          code: 5,
          kind: "failed",
          stderr: "Revision conflict",
          stdout: "",
        });
      }
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          id: argv[4],
          revision: REV_B,
          state: argv[2] === "decide" ? "decided" : "deferred",
        }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "ls") {
      const terminals = Array.from({ length: activeCount }, (_u, idx) => ({
        address: `t${idx + 1}`,
        state: "live",
        status: "working",
      }));
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals }),
      });
    }
    if (argv[0] === "hc" && argv[1] === "run") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t99",
          first_message: { sent: true },
        }),
      });
    }
    return Promise.resolve({
      code: 1,
      kind: "failed",
      stderr: "unexpected",
      stdout: "",
    });
  };
  return { calls, runTool };
}

describe("Lot 6 arbitration and product-discovery", () => {
  test("projects product decisions, attaches matching proposals, rejects stale fingerprints, and exposes locked full_auto", async () => {
    const { runTool } = makeTool(0);
    const io1 = captureIo({ env: env(), runTool });
    expect(await tick(emptySources)(["once", "--read-only"], io1)).toBe(0);
    const state1 = JSON.parse(
      readFileSync(join(stateDir(), "state.json"), "utf8"),
    ) as State;
    expect(state1.sources.inbox.ok).toBe(true);
    expect(state1.arbitrator).toEqual({
      active_repos: [],
      full_auto_available: false,
      full_auto_blocker_codes: [...FULL_AUTO_BLOCKER_CODES],
      full_auto_blockers: [...FULL_AUTO_BLOCKERS],
    });
    const webappDecision = state1.interventions.find(
      (item) => item.origin === "product" && item.product?.id === "D001",
    );
    expect(String(webappDecision?.repo)).toBe("acme/webapp");
    expect(webappDecision?.product?.unlocks).toEqual(["Q001"]);

    // Write a proposal batch containing one valid fingerprint and one stale fingerprint.
    mkdirSync(join(stateDir(), "proposals"), { recursive: true });
    writeFileSync(
      join(stateDir(), "proposals", "arb-test.json"),
      JSON.stringify({
        batch_id: "arb-20261231T223000Z-abc123",
        created_at: NOW,
        items: [
          {
            fingerprint: webappDecision?.fingerprint,
            option_key: "A",
            rationale: "Preserves existing callers.",
            sources: [{ date: "2026-12-29", label: "inbox.md#D001" }],
            suggested_answer: "Option A — Strict mode",
          },
          {
            fingerprint: "deadbeefdeadbeef",
            option_key: "B",
            rationale: "Stale item must be dropped.",
            sources: [{ date: "2026-12-29", label: "old" }],
            suggested_answer: "Stale",
          },
        ],
        repo: "acme/webapp",
        v: 1,
      }),
    );

    const io2 = captureIo({ env: env(), runTool });
    expect(await tick(emptySources)(["once", "--read-only"], io2)).toBe(0);
    const state2 = JSON.parse(
      readFileSync(join(stateDir(), "state.json"), "utf8"),
    ) as State;
    const withProposal = state2.interventions.find(
      (item) => item.fingerprint === webappDecision?.fingerprint,
    );
    expect(withProposal?.proposal?.option_key).toBe("A");
    expect(
      state2.interventions.some(
        (item) => item.proposal?.fingerprint === "deadbeefdeadbeef",
      ),
    ).toBe(false);
  });

  test("arbitrate --mode prepare isolates strictly by repo, respects global cap, and locks full_auto", async () => {
    const { runTool } = makeTool(0);
    await tick(emptySources)(
      ["once", "--read-only"],
      captureIo({ env: env(), runTool }),
    );

    // Full auto is explicitly refused with exit 5 and audited.
    const fullAutoIo = captureIo({ env: env(), runTool });
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "full_auto"],
        fullAutoIo,
      ),
    ).toBe(5);
    expect(fullAutoIo.stderr()).toContain("P0-1");

    // Global cap reached (2/2) -> refused with exit 5.
    const cappedIo = captureIo({ env: env(), runTool: makeTool(2).runTool });
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        cappedIo,
      ),
    ).toBe(5);

    // Prepare succeeds for acme/webapp and contains zero items from acme/billing-api.
    const okIo = captureIo({ env: env(), runTool });
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        okIo,
      ),
    ).toBe(0);
    const out = JSON.parse(okIo.stdout()) as {
      request_path: string;
      item_count: number;
      terminal_id: string;
    };
    expect(out.item_count).toBe(1);
    expect(out.terminal_id).toBe("t99");
    const request = JSON.parse(readFileSync(out.request_path, "utf8")) as {
      repo: string;
      items: { repo: string; product?: { id: string } }[];
    };
    expect(request.repo).toBe("acme/webapp");
    expect(request.items.every((item) => item.repo === "acme/webapp")).toBe(
      true,
    );
    expect(request.items.some((item) => item.product?.id === "D002")).toBe(
      false,
    );
    const audit = readFileSync(join(stateDir(), AUDIT_FILE), "utf8");
    expect(audit).toContain("arbitrate_full_auto_blocked");
    expect(audit).toContain("arbitrate_prepared");
  });

  test("decide and defer delegate to review.ts, audit writes, and return exit 5 on conflict", async () => {
    const okIo = captureIo({ env: env(), runTool: makeTool(0).runTool });
    expect(
      await run(
        "cockpit-tick",
        [
          "decide",
          "--id",
          "D001",
          "--if-revision",
          REV_A,
          "--option",
          "A",
          "--note",
          "Confirmed by human",
        ],
        okIo,
      ),
    ).toBe(0);
    expect(JSON.parse(okIo.stdout())).toMatchObject({
      id: "D001",
      revision: REV_B,
      state: "decided",
    });

    const conflictIo = captureIo({
      env: env(),
      runTool: makeTool(0, { conflict: true }).runTool,
    });
    expect(
      await run(
        "cockpit-tick",
        ["defer", "--id", "D001", "--if-revision", REV_A, "--note", "Later"],
        conflictIo,
      ),
    ).toBe(5);
    const audit = readFileSync(join(stateDir(), AUDIT_FILE), "utf8");
    expect(audit).toContain("product_decided");
    expect(audit).toContain("product_conflict");
  });

  test("rejects a second arbitrate before tick once and drops cross-repo proposals", async () => {
    const { runTool } = makeTool(0);
    await tick(emptySources)(
      ["once", "--read-only"],
      captureIo({ env: env(), runTool }),
    );
    const state1 = JSON.parse(
      readFileSync(join(stateDir(), "state.json"), "utf8"),
    ) as State;
    const webappItem = state1.interventions.find(
      (item) => item.origin === "product" && item.product?.id === "D001",
    );

    // First prepare reserves in registry.sqlite; second call before tick once must fail (exit 5).
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        captureIo({ env: env(), runTool }),
      ),
    ).toBe(0);
    const secondIo = captureIo({ env: env(), runTool });
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        secondIo,
      ),
    ).toBe(5);
    expect(secondIo.stderr()).toContain("active run");

    // A proposal tagged with another repo must not attach even with matching fingerprint; corrupt JSON surfaces in errors.
    mkdirSync(join(stateDir(), "proposals"), { recursive: true });
    writeFileSync(
      join(stateDir(), "proposals", "cross-repo.json"),
      JSON.stringify({
        batch_id: "arb-20261231T223100Z-def456",
        created_at: NOW,
        items: [
          {
            fingerprint: webappItem?.fingerprint,
            option_key: "B",
            rationale: "Wrong repo batch.",
            sources: [{ date: "2026-12-29", label: "other" }],
            suggested_answer: "Cross-repo leak",
          },
        ],
        repo: "acme/billing-api",
        v: 1,
      }),
    );
    writeFileSync(join(stateDir(), "proposals", "corrupt.json"), "{bad");
    await tick(emptySources)(
      ["once", "--read-only"],
      captureIo({ env: env(), runTool }),
    );
    const state2 = JSON.parse(
      readFileSync(join(stateDir(), "state.json"), "utf8"),
    ) as State;
    const reloaded = state2.interventions.find(
      (item) => item.fingerprint === webappItem?.fingerprint,
    );
    expect(reloaded?.proposal).toBeUndefined();
    expect(
      state2.errors.some((error) => error.source === "proposal:corrupt.json"),
    ).toBe(true);
  });

  test("marks run abandoned and exits 3 when hc run fails cleanly", async () => {
    const base = makeTool(0).runTool;
    await tick(emptySources)(
      ["once", "--read-only"],
      captureIo({ env: env(), runTool: base }),
    );
    const failingHc: RunTool = (argv, options) => {
      if (argv[0] === "hc" && argv[1] === "run") {
        return Promise.resolve({
          code: 1,
          kind: "failed",
          stderr: "template not found",
          stdout: "",
        });
      }
      return base(argv, options);
    };
    const firstIo = captureIo({ env: env(), runTool: failingHc });
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        firstIo,
      ),
    ).toBe(3);
    // Because the failed launch was marked abandoned, a retry with healthy hc is unblocked.
    expect(
      await run(
        "cockpit-tick",
        ["arbitrate", "--repo", "acme/webapp", "--mode", "prepare"],
        captureIo({ env: env(), runTool: base }),
      ),
    ).toBe(0);
  });
});

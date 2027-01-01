import type { Repo, Sha, TicketItem, Timestamp } from "../../src/contracts.ts";
import { describe, expect, test } from "bun:test";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import type { EffectiveConfig } from "../../src/overrides/store.ts";
import type { RunRow } from "../../src/tick/types.ts";
import type { Snapshot } from "../../src/tick/collect.ts";
import { buildInterventions } from "../../src/tick/interventions.ts";
import { plan } from "../../src/tick/plan.ts";
import { project } from "../../src/tick/project.ts";
import { reprojectOverrides } from "../../src/tick/reproject.ts";
import { stateSchema } from "../../src/tick/schemas.ts";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const NOW: Timestamp =
  parseTimestamp("2026-12-31T22:30:00.000Z") ?? fail("now");
const NOW_DATE = new Date("2026-12-31T22:30:00.000Z");

const FRENCH_STATE_STRINGS = [
  "Pause active",
  "Source indisponible",
  "Plafond ce Mac atteint",
  "Plafond dépôt atteint",
  "Terminé sans PR",
  "Sans changement (no_change)",
  "Bloqué (blocked)",
  "Review sans verdict",
  "Fix sans push",
  "Terminal introuvable",
  "Lancement incertain",
  "Échec wt prune",
  "remise conditionnelle",
  "profil arbitre isolé",
] as const;

function makeConfig(paused = false): EffectiveConfig {
  return {
    max_active: 2,
    paused,
    pinned_ids: [],
    repos: new Map([
      [
        REPO,
        {
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          checkout: "/tmp/webapp",
          forge: "github",
          max_active: 1,
          overridden: [],
          preserve_ignored: [],
          public: false,
          tracker: "github",
          trusted: true,
        },
      ],
    ]),
  };
}

function makeTicket(number: number): TicketItem {
  return {
    blocked_by: [],
    key: `#${number}`,
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: `Implement feature ${number}`,
    tracker: "github",
    updated_at: NOW,
    url: `https://github.com/acme/webapp/issues/${number}`,
    work_id: workId.githubIssue(REPO, number),
  };
}

function makeRun(overrides: Partial<RunRow> = {}): RunRow {
  return {
    attempt: 1,
    kind: "ticket",
    repo: REPO,
    run_id: "20270101T012041Z-11266e",
    sha: null,
    started_at: NOW,
    state: "active",
    terminal_id: "t12",
    updated_at: NOW,
    verdict: null,
    work_id: workId.githubIssue(REPO, 10),
    ...overrides,
  };
}

describe("English default and structured machine-readable reason codes", () => {
  test("plan emits English wait_reason alongside structured wait codes and parameters", () => {
    const candidate = {
      kind: "ticket" as const,
      priority: "P1" as const,
      repo: REPO,
      since: NOW,
      source_ok: true,
      title: "Fix queue",
      work_id: workId.githubIssue(REPO, 1),
    };

    const [pausedEntry] = plan([candidate], {
      active: 0,
      max_active: 3,
      paused: true,
      pinned_ids: [],
      repos: new Map([[REPO, { active: 0, max_active: 2 }]]),
    });
    expect(pausedEntry?.wait).toEqual({ code: "paused" });
    expect(pausedEntry?.wait_reason).toBe("Paused");

    const [sourceDownEntry] = plan([{ ...candidate, source_ok: false }], {
      active: 0,
      max_active: 3,
      paused: false,
      pinned_ids: [],
      repos: new Map([[REPO, { active: 0, max_active: 2 }]]),
    });
    expect(sourceDownEntry?.wait).toEqual({ code: "source_unavailable" });
    expect(sourceDownEntry?.wait_reason).toBe("Source unavailable");

    const [globalCapEntry] = plan([candidate], {
      active: 3,
      max_active: 3,
      paused: false,
      pinned_ids: [],
      repos: new Map([[REPO, { active: 0, max_active: 2 }]]),
    });
    expect(globalCapEntry?.wait).toEqual({
      active: 3,
      code: "global_cap_reached",
      max_active: 3,
    });
    expect(globalCapEntry?.wait_reason).toBe("Machine cap reached (3/3)");

    const [repoCapEntry] = plan([candidate], {
      active: 1,
      max_active: 3,
      paused: false,
      pinned_ids: [],
      repos: new Map([[REPO, { active: 1, max_active: 1 }]]),
    });
    expect(repoCapEntry?.wait).toEqual({
      active: 1,
      code: "repo_cap_reached",
      max_active: 1,
    });
    expect(repoCapEntry?.wait_reason).toBe("Repo cap reached (1/1)");
  });

  test("reprojectOverrides preserves source_unavailable using structured wait.code regardless of wait_reason text", () => {
    const config = makeConfig(false);
    const repoConfig = config.repos.get(REPO) ?? fail("repoConfig");
    const snapshot: Snapshot = {
      agents: {
        active: 0,
        byRepo: new Map([[REPO, 0]]),
        status: { complete: true, error: null, observed_at: NOW, ok: true },
        terminals: [],
      },
      config,
      errors: [],
      repos: [
        {
          config: repoConfig,
          repo: REPO,
          reviews: {
            complete: true,
            errors: [],
            items: [],
            observed_at: NOW,
            source: `forge:${REPO}`,
            v: 1,
          },
          tickets: {
            complete: false,
            errors: [
              { code: "source", message: "down", source: `tracker:${REPO}` },
            ],
            items: [makeTicket(1)],
            observed_at: NOW,
            source: `tracker:${REPO}`,
            v: 1,
          },
        },
      ],
      runs: [],
      ticketPullRequests: new Map(),
      verdicts: new Map(),
    };
    const initial = project(snapshot, null, NOW_DATE);
    const mutatedQueue = [];
    for (const entry of initial.queue) {
      mutatedQueue.push({
        ...entry,
        wait_reason: "Custom external label",
      });
    }
    const mutated = {
      ...initial,
      queue: mutatedQueue,
    };
    const reprojected = reprojectOverrides(mutated, config);
    expect(reprojected.queue[0]?.launchable).toBe(false);
    expect(reprojected.queue[0]?.wait).toEqual({ code: "source_unavailable" });
    expect(reprojected.queue[0]?.wait_reason).toBe("Source unavailable");
  });

  test("state.json interventions and arbitrator expose structured codes and zero French text", () => {
    const config = makeConfig(false);
    const repoConfig = config.repos.get(REPO) ?? fail("repoConfig");
    const ticket = makeTicket(10);
    const snapshot: Snapshot = {
      agents: {
        active: 1,
        byRepo: new Map([[REPO, 1]]),
        status: { complete: true, error: null, observed_at: NOW, ok: true },
        terminals: [
          { address: "t12", exit_code: 1, reason: "exited", state: "finished" },
          {
            address: "t55",
            name: "agent-55",
            state: "live",
            status: "blocked",
          },
        ],
      },
      config,
      errors: [],
      pruneFailures: [
        {
          canonical_path: "/tmp/worktrees/webapp/issue-10",
          failed_at: NOW,
          reason: "fatal: locked worktree",
          repo: REPO,
          work_key: ticket.work_id,
        },
      ],
      repos: [
        {
          config: repoConfig,
          repo: REPO,
          reviews: {
            complete: true,
            errors: [],
            items: [],
            observed_at: NOW,
            source: `forge:${REPO}`,
            v: 1,
          },
          tickets: {
            complete: true,
            errors: [],
            items: [ticket],
            observed_at: NOW,
            source: `tracker:${REPO}`,
            v: 1,
          },
        },
      ],
      runs: [
        makeRun(),
        makeRun({
          kind: "review",
          run_id: "20270101T012042Z-223344",
          sha: SHA_A,
          state: "lost",
          terminal_id: "t13",
          work_id: workId.githubPullRequest(REPO, 44),
        }),
      ],
      ticketPullRequests: new Map(),
      verdicts: new Map(),
    };

    const state = project(snapshot, null, NOW_DATE);
    expect(stateSchema.safeParse(state)).toMatchObject({ success: true });

    const serialized = JSON.stringify(state);
    for (const french of FRENCH_STATE_STRINGS) {
      expect(serialized).not.toContain(french);
    }

    expect(state.arbitrator?.full_auto_blocker_codes).toEqual([
      "p0_1_conditional_send_unproven",
      "p0_2_isolated_arbitrator_profile_unproven",
    ]);

    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot,
      stateDirectory: "",
    });
    const noPr = items.find((item) => item.reason?.code === "run_no_pr");
    expect(noPr?.reason).toMatchObject({
      code: "run_no_pr",
      exit_code: 1,
      work_key: "#10",
    });
    const blocked = items.find(
      (item) => item.reason?.code === "terminal_blocked",
    );
    expect(blocked?.reason).toMatchObject({
      code: "terminal_blocked",
      terminal_status: "blocked",
      work_key: "agent-55",
    });
    const lost = items.find(
      (item) => item.reason?.code === "terminal_not_found",
    );
    expect(lost?.reason?.code).toBe("terminal_not_found");
    const prune = items.find(
      (item) => item.reason?.code === "worktree_prune_failed",
    );
    expect(prune?.reason?.code).toBe("worktree_prune_failed");
    expect(prune?.title).toContain("wt prune failed");
  });
});

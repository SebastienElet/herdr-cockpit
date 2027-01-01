import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
  WorkId,
} from "../../src/contracts.ts";
import type { RunRow, StateIntervention } from "../../src/tick/types.ts";
import { describe, expect, test } from "bun:test";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { EffectiveConfig } from "../../src/overrides/store.ts";
import type { LiveTerminal } from "../../src/tick/hc.ts";
import type { PruneFailureRow } from "../../src/wt/prune-store.ts";
import type { Snapshot } from "../../src/tick/collect.ts";
import { buildInterventions } from "../../src/tick/interventions.ts";
import { createHash } from "node:crypto";
import { project } from "../../src/tick/project.ts";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const NOW: Timestamp =
  parseTimestamp("2026-12-31T22:30:00.000Z") ?? fail("now");
const NOW_DATE = new Date("2026-12-31T22:30:00.000Z");

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);

function expectedFingerprint(parts: readonly string[]): string {
  return createHash("sha256")
    .update(parts.join("|"))
    .digest("hex")
    .slice(0, 24);
}

function findRunItem(
  items: readonly StateIntervention[],
  runId: string,
  reason: string,
): StateIntervention | undefined {
  const fingerprint = expectedFingerprint(["run", runId, reason]);
  return items.find((item) => item.fingerprint === fingerprint);
}

function makeConfig(): EffectiveConfig {
  return {
    max_active: 3,
    paused: false,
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

function makeTicket(overrides: Partial<TicketItem> = {}): TicketItem {
  return {
    blocked_by: [],
    key: "#1080",
    priority: "P1",
    repo: REPO,
    state: "started",
    title: "Rendre lisibles les actions humaines",
    tracker: "github",
    updated_at: NOW,
    url: "https://github.com/acme/webapp/issues/1080",
    work_id: workId.githubIssue(REPO, 1080),
    ...overrides,
  };
}

function makeReview(overrides: Partial<PullRequestItem> = {}): PullRequestItem {
  return {
    author: "alice",
    ci: "pass",
    forge: "github",
    head_sha: SHA_A,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number: 1077,
    repo: REPO,
    review_decision: "pending",
    state: "open",
    title: "Corriger la projection des statuts",
    unresolved_threads: 0,
    updated_at: NOW,
    url: "https://github.com/acme/webapp/pull/1077",
    work_id: workId.githubPullRequest(REPO, 1077),
    ...overrides,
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
    work_id: workId.githubIssue(REPO, 1080),
    ...overrides,
  };
}

function makeSnapshot(
  options: Readonly<{
    tickets?: readonly TicketItem[];
    reviews?: readonly PullRequestItem[];
    runs?: readonly RunRow[];
    terminals?: readonly LiveTerminal[];
    trackedPullRequestTitles?: ReadonlyMap<WorkId, string>;
    pruneFailures?: readonly PruneFailureRow[];
  }> = {},
): Snapshot {
  const config = makeConfig();
  const repoConfig = config.repos.get(REPO) ?? fail("repoConfig");
  return {
    agents: {
      active: 0,
      byRepo: new Map([[REPO, 0]]),
      status: { complete: true, error: null, observed_at: NOW, ok: true },
      terminals: options.terminals ?? [],
    },
    config,
    errors: [],
    ...(options.pruneFailures === undefined
      ? {}
      : { pruneFailures: options.pruneFailures }),
    repos: [
      {
        config: repoConfig,
        repo: REPO,
        reviews: {
          complete: true,
          errors: [],
          items: options.reviews ?? [],
          observed_at: NOW,
          source: `forge:${REPO}`,
          v: 1,
        },
        tickets: {
          complete: true,
          errors: [],
          items: options.tickets ?? [],
          observed_at: NOW,
          source: `tracker:${REPO}`,
          v: 1,
        },
      },
    ],
    runs: options.runs ?? [],
    ticketPullRequests: new Map(),
    ...(options.trackedPullRequestTitles === undefined
      ? {}
      : { trackedPullRequestTitles: options.trackedPullRequestTitles }),
    verdicts: new Map(),
  };
}

describe("human_action intervention formatting", () => {
  test("formats finished runs with known ticket and PR titles and hc context", () => {
    const ticket = makeTicket();
    const review = makeReview();
    const fixWork = workId.githubPullRequest(REPO, 42);
    const snapshot = makeSnapshot({
      reviews: [review],
      runs: [
        makeRun({
          run_id: "20270101T010000Z-aaaa01",
          terminal_id: "t1",
          work_id: ticket.work_id,
        }),
        makeRun({
          kind: "review",
          run_id: "20270101T010000Z-aaaa02",
          sha: SHA_A,
          terminal_id: "t2",
          work_id: review.work_id,
        }),
        makeRun({
          kind: "fix",
          run_id: "20270101T010000Z-aaaa03",
          sha: SHA_A,
          terminal_id: "t3",
          work_id: fixWork,
        }),
      ],
      terminals: [
        { address: "t1", exit_code: 1, reason: "exited", state: "finished" },
        { address: "t2", state: "live", status: "done" },
        { address: "t3", reason: "killed", signal: 9, state: "finished" },
      ],
      tickets: [ticket],
      trackedPullRequestTitles: new Map([[fixWork, "Réparer le build CI"]]),
    });
    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot,
      stateDirectory: "",
    });

    const noPr = findRunItem(
      items,
      "20270101T010000Z-aaaa01",
      "Terminé sans PR",
    );
    expect(noPr?.title).toBe(
      "#1080 · Rendre lisibles les actions humaines — Terminé sans PR",
    );
    expect(noPr?.body).toContain("sans PR");
    expect(noPr?.body).toContain("code de sortie 1");
    expect(noPr?.body).not.toContain("20270101T010000Z-aaaa01");
    expect(noPr?.body).not.toContain("github:acme/webapp/issues/1080");
    expect(noPr?.body.length).toBeLessThanOrEqual(200);

    const noVerdict = findRunItem(
      items,
      "20270101T010000Z-aaaa02",
      "Review sans verdict",
    );
    expect(noVerdict?.title).toBe(
      "PR #1077 · Corriger la projection des statuts — Review sans verdict",
    );
    expect(noVerdict?.body).toContain("statut done");

    const noPush = findRunItem(
      items,
      "20270101T010000Z-aaaa03",
      "Fix sans push",
    );
    expect(noPush?.title).toBe("PR #42 · Réparer le build CI — Fix sans push");
    expect(noPush?.body).toContain("signal 9");
  });

  test("formats uncertain and lost runs with known Linear and GitHub tickets", () => {
    const ticket = makeTicket();
    const linearWork = workId.linear("POL-641") ?? fail("linear");
    const linearTicket = makeTicket({
      key: "POL-641",
      title: "Intégrer la facturation directe",
      tracker: "linear",
      url: "https://linear.app/acme/issue/POL-641",
      work_id: linearWork,
    });
    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [
          makeRun({
            run_id: "20270101T010000Z-aaaa04",
            state: "uncertain",
            terminal_id: null,
            work_id: linearWork,
          }),
          makeRun({
            run_id: "20270101T010000Z-aaaa05",
            state: "lost",
            terminal_id: "t5",
            work_id: ticket.work_id,
          }),
        ],
        tickets: [ticket, linearTicket],
      }),
      stateDirectory: "",
    });

    const uncertain = findRunItem(
      items,
      "20270101T010000Z-aaaa04",
      "Lancement incertain",
    );
    expect(uncertain?.title).toBe(
      "POL-641 · Intégrer la facturation directe — Lancement incertain",
    );
    expect(uncertain?.body).not.toContain("linear:POL-641");

    const lost = findRunItem(
      items,
      "20270101T010000Z-aaaa05",
      "Terminal introuvable",
    );
    expect(lost?.title).toBe(
      "#1080 · Rendre lisibles les actions humaines — Terminal introuvable",
    );
    expect(lost?.body).toContain("introuvable");
  });

  test("falls back cleanly to short key when run item is absent from snapshot", () => {
    const bbPr = workId.bitbucketPullRequest(REPO, 88);
    const linearWork = workId.linear("ENG-9") ?? fail("linear");
    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [
          makeRun({
            run_id: "20270101T010000Z-bbbb01",
            state: "lost",
            work_id: workId.githubIssue(REPO, 1085),
          }),
          makeRun({
            kind: "review",
            run_id: "20270101T010000Z-bbbb02",
            state: "uncertain",
            work_id: bbPr,
          }),
          makeRun({
            run_id: "20270101T010000Z-bbbb03",
            state: "lost",
            work_id: linearWork,
          }),
        ],
      }),
      stateDirectory: "",
    });

    const ghItem = findRunItem(
      items,
      "20270101T010000Z-bbbb01",
      "Terminal introuvable",
    );
    expect(ghItem?.title).toBe("#1085 — Terminal introuvable");
    expect(ghItem?.body).not.toContain("github:");
    expect(ghItem?.body).not.toContain("20270101T010000Z-bbbb01");

    const bbItem = findRunItem(
      items,
      "20270101T010000Z-bbbb02",
      "Lancement incertain",
    );
    expect(bbItem?.title).toBe("PR #88 — Lancement incertain");

    const linItem = findRunItem(
      items,
      "20270101T010000Z-bbbb03",
      "Terminal introuvable",
    );
    expect(linItem?.title).toBe("ENG-9 — Terminal introuvable");
  });

  test("attaches ticket/PR title and blocking context for blocked, auth, trust and error terminals", () => {
    const ticket = makeTicket();
    const review = makeReview();
    const { items } = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        reviews: [review],
        runs: [
          makeRun({
            run_id: "20270101T010000Z-cccc01",
            terminal_id: "t-auth",
            work_id: ticket.work_id,
          }),
          makeRun({
            kind: "review",
            run_id: "20270101T010000Z-cccc02",
            terminal_id: "t-trust",
            work_id: review.work_id,
          }),
          makeRun({
            run_id: "20270101T010000Z-cccc03",
            terminal_id: "t-err",
            work_id: workId.githubIssue(REPO, 999),
          }),
        ],
        terminals: [
          {
            address: "t-auth",
            name: "ticket-1080",
            state: "live",
            status: "auth",
            title: "gh pr create",
          },
          { address: "t-trust", state: "live", status: "trust" },
          { address: "t-err", exit_code: 2, state: "live", status: "error" },
          {
            address: "t-free",
            name: "agent-55",
            state: "live",
            status: "blocked",
          },
        ],
        tickets: [ticket],
      }),
      stateDirectory: "",
    });

    const auth = items.find((item) => item.terminal_id === "t-auth");
    expect(auth?.title).toContain(
      "#1080 · Rendre lisibles les actions humaines",
    );
    expect(auth?.body).toContain("autorisation");
    expect(auth?.body).toContain("gh pr create");

    const trust = items.find((item) => item.terminal_id === "t-trust");
    expect(trust?.title).toContain(
      "PR #1077 · Corriger la projection des statuts",
    );
    expect(trust?.body).toContain("confiance");

    const err = items.find((item) => item.terminal_id === "t-err");
    expect(err?.title).toBe("#999 — En erreur");
    expect(err?.body).toContain("code de sortie 2");

    const free = items.find((item) => item.terminal_id === "t-free");
    expect(free?.title).toBe("agent-55 — Bloqué");
    expect(free?.body).toContain("réponse");
  });

  test("truncates long titles and hc details cleanly while staying schema-valid", () => {
    const longTitle =
      "Améliorer l'affichage des interventions humaines dans le cockpit "
        .repeat(6)
        .slice(0, 290);
    const longMessage =
      "Détail très long retourné par hc sur la fin du terminal ".repeat(10);
    const ticket = makeTicket({ title: longTitle });
    const run = makeRun({
      run_id: "20270101T010000Z-dddd01",
      terminal_id: "t-long",
      work_id: ticket.work_id,
    });
    const state = project(
      makeSnapshot({
        runs: [run],
        terminals: [
          {
            address: "t-long",
            state: "live",
            status: "done",
            title: longMessage,
          },
        ],
        tickets: [ticket],
      }),
      null,
      NOW_DATE,
    );

    expect(validateState(state), JSON.stringify(validateState.errors)).toBe(
      true,
    );
    const [intervention] = state.interventions;
    expect(intervention?.title.startsWith("#1080 · ")).toBe(true);
    expect(intervention?.title.endsWith(" — Terminé sans PR")).toBe(true);
    expect(intervention?.title.length).toBeLessThanOrEqual(180);
    expect(intervention?.body.length).toBeLessThanOrEqual(200);
    expect(intervention?.body.endsWith("…).")).toBe(true);
  });

  test("keeps fingerprint stable across title, snapshot presence and hc context changes", () => {
    const run = makeRun({
      run_id: "20270101T010000Z-eeee01",
      terminal_id: "t-fp",
      work_id: workId.githubIssue(REPO, 1080),
    });
    const [runWithTitle] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [run],
        terminals: [
          { address: "t-fp", state: "live", status: "done", title: "msg A" },
        ],
        tickets: [makeTicket({ title: "Titre A" })],
      }),
      stateDirectory: "",
    }).items;
    const [runWithoutTitle] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [run],
        terminals: [
          {
            address: "t-fp",
            exit_code: 1,
            reason: "exited",
            state: "finished",
            title: "msg B",
          },
        ],
        tickets: [],
      }),
      stateDirectory: "",
    }).items;

    expect(runWithTitle?.fingerprint).toBe(
      expectedFingerprint([
        "run",
        "20270101T010000Z-eeee01",
        "Terminé sans PR",
      ]),
    );
    expect(runWithTitle?.fingerprint).toBe(runWithoutTitle?.fingerprint);
    expect(runWithTitle?.title).not.toBe(runWithoutTitle?.title);

    const [termWithRun] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [run],
        terminals: [
          { address: "t-fp", state: "live", status: "blocked", title: "ctx 1" },
        ],
        tickets: [makeTicket({ title: "Titre A" })],
      }),
      stateDirectory: "",
    }).items;
    const [termWithoutRun] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        runs: [],
        terminals: [
          {
            address: "t-fp",
            name: "other",
            state: "live",
            status: "blocked",
            title: "ctx 2",
          },
        ],
        tickets: [],
      }),
      stateDirectory: "",
    }).items;

    expect(termWithRun?.fingerprint).toBe(
      expectedFingerprint(["terminal", "t-fp", "blocked"]),
    );
    expect(termWithRun?.fingerprint).toBe(termWithoutRun?.fingerprint);
    expect(termWithRun?.title).not.toBe(termWithoutRun?.title);
  });

  test("projects prune failures with stable fingerprint, bounded lengths and MAX_INTERVENTIONS cap", () => {
    const longPath = `/Users/tester/.herdr/worktrees/${"nested/".repeat(40)}issue-19`;
    const longReason = `fatal: cannot remove worktree ${"detail ".repeat(120)}`;
    const failures: PruneFailureRow[] = [
      {
        canonical_path: longPath,
        failed_at: NOW,
        reason: longReason,
        repo: REPO,
        work_key: workId.githubIssue(REPO, 19),
      },
      ...Array.from({ length: 60 }, (_unused, index) => ({
        canonical_path: `/tmp/worktrees/webapp/branch-${index}`,
        failed_at: NOW,
        reason: `fatal: remove failed #${index}`,
        repo: REPO,
        work_key: workId.githubIssue(REPO, index + 100),
      })),
    ];

    const state = project(
      makeSnapshot({ pruneFailures: failures }),
      null,
      NOW_DATE,
    );
    expect(validateState(state), JSON.stringify(validateState.errors)).toBe(
      true,
    );
    expect(state.interventions).toHaveLength(50);

    const primary = failures[0] ?? fail("primary");
    const [single] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({ pruneFailures: [primary] }),
      stateDirectory: "",
    }).items;
    const [sameWithSpaces] = buildInterventions({
      arbitrations: [],
      deliveries: new Map(),
      now: NOW,
      snapshot: makeSnapshot({
        pruneFailures: [
          {
            ...primary,
            reason: `  ${longReason.replaceAll(" ", "\n  ")}  `,
          },
        ],
      }),
      stateDirectory: "",
    }).items;
    expect(single?.category).toBe("human_action");
    expect(single?.repo).toBe(REPO);
    expect(single?.fingerprint).toBe(sameWithSpaces?.fingerprint);
    expect(single?.title.length).toBeLessThanOrEqual(180);
    expect(single?.body.length).toBeLessThanOrEqual(4000);
    const trimmedReason = longReason.trim();
    expect(single?.body.startsWith(trimmedReason)).toBe(true);
    expect(single?.body.indexOf(trimmedReason)).toBeLessThan(
      single?.body.indexOf(longPath) ?? -1,
    );
    expect(single?.prune_failure).toEqual({
      path: longPath,
      reason: trimmedReason,
    });
  });
});

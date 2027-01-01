import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import runFixture from "../fixtures/runs/20261231T220500Z-c3d4e5.json" with { type: "json" };
import runSchema from "../schemas/run.schema.json" with { type: "json" };
import stateFixture from "../fixtures/state/state.json" with { type: "json" };
import stateSchema from "../schemas/state.schema.json" with { type: "json" };
import verdictFixture from "../fixtures/verdicts/20261231T221500Z-a1b2c3.json" with { type: "json" };
import verdictSchema from "../schemas/verdict.schema.json" with { type: "json" };

const STATE_MAX_BYTES = 768 * 1024;
const LOAD_TICKETS = 300;
const LOAD_REVIEWS = 300;
const LOAD_MY_PRS = 100;
const LOAD_TRIAGE = 100;
const LOAD_RUNS = 100;
const LOAD_QUEUE = 100;
const LOAD_INTERVENTIONS = 50;
const LOAD_BLOCKERS = 3;
const TITLE_LENGTH = 120;
const BODY_LENGTH = 1500;
const TRIAGE_EXCERPT_LENGTH = 280;
const SHA_LENGTH = 40;
const FINGERPRINT_LENGTH = 16;
const RUN_SUFFIX_LENGTH = 6;
const HEX = 16;
const LINEAR_SPREAD = 10;
const REPO = "acme-corporation/web-application-monorepo";
const TIMESTAMP = "2026-12-31T22:30:00.123Z";

const ajv = new Ajv2020({
  allErrors: true,
  allowUnionTypes: true,
  strict: true,
});
const validateState = ajv.compile(stateSchema);
const validateVerdict = ajv.compile(verdictSchema);
const validateRun = ajv.compile(runSchema);

const sha = (index: number): string =>
  index.toString(HEX).padStart(SHA_LENGTH, "0");
const text = (length: number, seed: number): string =>
  `${seed} Améliorer l'export des rapports `.repeat(length).slice(0, length);
const runId = (index: number): string =>
  `20261231T221500Z-${index.toString().padStart(RUN_SUFFIX_LENGTH, "0")}`;
const range = (length: number): number[] =>
  Array.from({ length }, (_value, index) => index);
const byteLength = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

const loadTicket = (index: number): unknown => ({
  work_id: `github:${REPO}/issues/${index + 1}`,
  tracker: "github",
  repo: REPO,
  key: `#${index + 1}`,
  title: text(TITLE_LENGTH, index),
  url: `https://github.com/${REPO}/issues/${index + 1}`,
  state: "blocked",
  priority: "P2",
  blocked_by: range(LOAD_BLOCKERS).map(
    (blocker) => `linear:REP-${index * LINEAR_SPREAD + blocker + 1}`,
  ),
  updated_at: TIMESTAMP,
  run_id: runId(index),
  pr: {
    number: index + 1,
    url: `https://github.com/${REPO}/pull/${index + 1}`,
    head_sha: sha(index),
    ci: "fail",
    review: "changes-needed",
    state: "merged",
    mergeable: "conflicting",
    unresolved_threads: 2,
  },
});

const loadReview = (index: number): unknown => ({
  work_id: `bitbucket:${REPO}/pull-requests/${index + 1}`,
  forge: "bitbucket",
  repo: REPO,
  number: index + 1,
  title: text(TITLE_LENGTH, index),
  url: `https://bitbucket.org/${REPO}/pull-requests/${index + 1}`,
  author: "fixture-author-with-a-long-name",
  head_sha: sha(index),
  is_draft: false,
  ci: "pending",
  mergeable: "unknown",
  unresolved_threads: 0,
  updated_at: TIMESTAMP,
  run_id: runId(index),
  verdict: { value: "changes-needed", sha: sha(index), observed_at: TIMESTAMP },
});

const loadMyPullRequest = (index: number): unknown => ({
  work_id: `github:${REPO}/pull/${index + 1}`,
  forge: "github",
  repo: REPO,
  number: index + 1,
  title: text(TITLE_LENGTH, index),
  url: `https://github.com/${REPO}/pull/${index + 1}`,
  head_ref: `feat/branch-${index + 1}`,
  base_ref: "main",
  head_sha: sha(index),
  is_draft: false,
  ci: "pass",
  review: "none",
  mergeable: "conflicting",
  unresolved_threads: 3,
  updated_at: TIMESTAMP,
  run_id: runId(index),
});

const loadQueueItem = (index: number): unknown => ({
  rank: index + 1,
  work_id: `linear:REP-${index + 1}`,
  kind: "ticket",
  repo: REPO,
  title: text(TITLE_LENGTH, index),
  pinned: false,
  launchable: false,
  wait_reason: `${REPO}: 2/2 actifs`,
});

const loadRun = (index: number): unknown => ({
  run_id: runId(index),
  work_id: `linear:REP-${index + 1}`,
  attempt: 1,
  kind: "fix",
  repo: REPO,
  sha: sha(index),
  terminal_id: `t${index}`,
  state: "active",
  verdict: null,
  started_at: TIMESTAMP,
  updated_at: TIMESTAMP,
});

const loadIntervention = (index: number): unknown => ({
  fingerprint: sha(index).slice(0, FINGERPRINT_LENGTH),
  category: "decision",
  origin: "agent",
  repo: REPO,
  terminal_id: `t${index}`,
  title: text(TITLE_LENGTH, index),
  body: text(BODY_LENGTH, index),
  delivery: "uncertain",
  observed_at: TIMESTAMP,
});

const loadTriage = (index: number): unknown => ({
  work_id: `github:${REPO}/issues/${index + 1000}`,
  repo: REPO,
  number: index + 1000,
  title: text(TITLE_LENGTH, index),
  url: `https://github.com/${REPO}/issues/${index + 1000}`,
  author: "Amélioration continue",
  created_at: TIMESTAMP,
  labels: ["enhancement", "ux", "triage"],
  body_excerpt: text(TRIAGE_EXCERPT_LENGTH, index),
});

const loadState = (
  tickets = LOAD_TICKETS,
  myPrs = LOAD_MY_PRS,
  triage = LOAD_TRIAGE,
): unknown => ({
  ...stateFixture,
  queue: range(LOAD_QUEUE).map((index) => loadQueueItem(index)),
  tickets: range(tickets).map((index) => loadTicket(index)),
  reviews: range(LOAD_REVIEWS).map((index) => loadReview(index)),
  my_pull_requests: range(myPrs).map((index) => loadMyPullRequest(index)),
  triage: range(triage).map((index) => loadTriage(index)),
  runs: range(LOAD_RUNS).map((index) => loadRun(index)),
  interventions: range(LOAD_INTERVENTIONS).map((index) =>
    loadIntervention(index),
  ),
});

describe("state.json schema", () => {
  test("accepts the fixture", () => {
    expect(
      validateState(stateFixture),
      JSON.stringify(validateState.errors),
    ).toBe(true);
  });

  test("keeps the fixture under 768 KiB", async () => {
    const bytes = await Bun.file("fixtures/state/state.json").bytes();
    expect(bytes.length).toBeLessThan(STATE_MAX_BYTES);
  });

  test("keeps a realistic full load under 768 KiB", () => {
    const state = loadState();
    expect(validateState(state), JSON.stringify(validateState.errors)).toBe(
      true,
    );
    expect(byteLength(state)).toBeLessThan(STATE_MAX_BYTES);
  });

  test("rejects more items than the projection bounds", () => {
    expect(validateState(loadState(LOAD_TICKETS + 1))).toBe(false);
    expect(validateState(loadState(LOAD_TICKETS, LOAD_MY_PRS + 1))).toBe(false);
    expect(
      validateState(loadState(LOAD_TICKETS, LOAD_MY_PRS, LOAD_TRIAGE + 1)),
    ).toBe(false);
  });

  test("validates triage items including empty body_excerpt and rejects oversized excerpts", () => {
    const valid = {
      ...stateFixture,
      sources: {
        ...stateFixture.sources,
        repos: {
          ...stateFixture.sources.repos,
          "acme/webapp": {
            ...stateFixture.sources.repos["acme/webapp"],
            triage: {
              complete: true,
              error: null,
              observed_at: TIMESTAMP,
              ok: true,
            },
          },
        },
      },
      triage: [
        { ...(loadTriage(0) as Record<string, unknown>), body_excerpt: "" },
      ],
    };
    expect(validateState(valid), JSON.stringify(validateState.errors)).toBe(
      true,
    );
    const oversized = {
      ...stateFixture,
      triage: [
        {
          ...(loadTriage(0) as Record<string, unknown>),
          body_excerpt: "a".repeat(TRIAGE_EXCERPT_LENGTH + 1),
        },
      ],
    };
    expect(validateState(oversized)).toBe(false);
  });

  test("rejects invalid mergeable and negative unresolved_threads", () => {
    expect(
      validateState({
        ...stateFixture,
        my_pull_requests: [
          { ...(loadMyPullRequest(0) as object), mergeable: "dirty" },
        ],
      }),
    ).toBe(false);
    expect(
      validateState({
        ...stateFixture,
        my_pull_requests: [
          { ...(loadMyPullRequest(0) as object), unresolved_threads: -1 },
        ],
      }),
    ).toBe(false);
  });

  test("rejects another version, an unknown field and a short SHA", () => {
    const shortSha = [{ ...stateFixture.reviews[0], head_sha: "66e61dc" }];
    const nextVersion = Object.fromEntries([
      ...Object.entries(stateFixture),
      ["v", 2],
    ]);
    expect(validateState(nextVersion)).toBe(false);
    expect(validateState({ ...stateFixture, extra: true })).toBe(false);
    expect(validateState({ ...stateFixture, reviews: shortSha })).toBe(false);
  });

  test("accepts tickets[].pr.state values open, merged, closed, remains backward-compatible without it, and rejects unknown values", () => {
    const baseTicket = stateFixture.tickets.find(
      (ticket) => ticket.pr !== null,
    );
    expect(baseTicket?.pr).not.toBeNull();
    if (baseTicket === undefined || baseTicket.pr === null) {
      throw new Error("expected ticket fixture with PR");
    }
    for (const prState of ["open", "merged", "closed"] as const) {
      const candidate = {
        ...stateFixture,
        tickets: [{ ...baseTicket, pr: { ...baseTicket.pr, state: prState } }],
      };
      expect(
        validateState(candidate),
        JSON.stringify(validateState.errors),
      ).toBe(true);
    }
    const invalidState = {
      ...stateFixture,
      tickets: [{ ...baseTicket, pr: { ...baseTicket.pr, state: "draft" } }],
    };
    expect(validateState(invalidState)).toBe(false);
  });

  test("accepts optional capacity.repos.<repo>.auto_rebase boolean and rejects non-boolean", () => {
    const withAutoRebase = {
      ...stateFixture,
      capacity: {
        ...stateFixture.capacity,
        repos: {
          ...stateFixture.capacity.repos,
          "acme/webapp": {
            ...stateFixture.capacity.repos["acme/webapp"],
            auto_rebase: true,
          },
        },
      },
    };
    expect(
      validateState(withAutoRebase),
      JSON.stringify(validateState.errors),
    ).toBe(true);
    const invalidAutoRebase = {
      ...stateFixture,
      capacity: {
        ...stateFixture.capacity,
        repos: {
          ...stateFixture.capacity.repos,
          "acme/webapp": {
            ...stateFixture.capacity.repos["acme/webapp"],
            auto_rebase: "yes",
          },
        },
      },
    };
    expect(validateState(invalidAutoRebase)).toBe(false);
  });

  test("accepts optional capacity.repos.<repo>.trusted boolean and rejects non-boolean", () => {
    const withTrusted = {
      ...stateFixture,
      capacity: {
        ...stateFixture.capacity,
        repos: {
          ...stateFixture.capacity.repos,
          "acme/webapp": {
            ...stateFixture.capacity.repos["acme/webapp"],
            trusted: false,
          },
        },
      },
    };
    expect(
      validateState(withTrusted),
      JSON.stringify(validateState.errors),
    ).toBe(true);
    const invalidTrusted = {
      ...stateFixture,
      capacity: {
        ...stateFixture.capacity,
        repos: {
          ...stateFixture.capacity.repos,
          "acme/webapp": {
            ...stateFixture.capacity.repos["acme/webapp"],
            trusted: "yes",
          },
        },
      },
    };
    expect(validateState(invalidTrusted)).toBe(false);
  });

  test("accepts optional auto_merge, forge, codex_review and auto_merged_pull_requests while enforcing bounds and types", () => {
    const valid = {
      ...stateFixture,
      auto_merged_pull_requests: range(50).map((index) => ({
        head_sha: sha(index),
        merged_at: TIMESTAMP,
        number: index + 1,
        repo: REPO,
        title: text(TITLE_LENGTH, index),
        url: `https://github.com/${REPO}/pull/${index + 1}`,
        work_id: `github:${REPO}/pull/${index + 1}`,
      })),
      capacity: {
        ...stateFixture.capacity,
        repos: {
          ...stateFixture.capacity.repos,
          "acme/webapp": {
            ...stateFixture.capacity.repos["acme/webapp"],
            auto_merge: true,
            forge: "github",
          },
        },
      },
      my_pull_requests: [
        {
          ...(loadMyPullRequest(0) as object),
          codex_review: "clear",
          codex_unresolved_threads: 0,
        },
      ],
    };
    expect(validateState(valid), JSON.stringify(validateState.errors)).toBe(
      true,
    );
    expect(
      validateState({
        ...valid,
        auto_merged_pull_requests: [
          ...valid.auto_merged_pull_requests,
          {
            head_sha: sha(51),
            merged_at: TIMESTAMP,
            number: 51,
            repo: REPO,
            title: "overflow",
            url: `https://github.com/${REPO}/pull/51`,
            work_id: `github:${REPO}/pull/51`,
          },
        ],
      }),
    ).toBe(false);
    expect(
      validateState({
        ...valid,
        my_pull_requests: [
          { ...(loadMyPullRequest(0) as object), codex_review: "invalid" },
        ],
      }),
    ).toBe(false);
  });

  test("accepts optional interventions[].prune_failure object or null and rejects malformed payloads", () => {
    const [baseIntervention] = stateFixture.interventions;
    const withPruneFailure = {
      ...stateFixture,
      interventions: [
        {
          ...baseIntervention,
          prune_failure: {
            path: "/Users/tester/.herdr/worktrees/webapp/issue-47",
            reason: "fatal: Directory not empty",
          },
          terminal_id: null,
        },
        {
          ...baseIntervention,
          fingerprint: "1111111111111111",
          prune_failure: null,
        },
      ],
    };
    expect(
      validateState(withPruneFailure),
      JSON.stringify(validateState.errors),
    ).toBe(true);

    expect(
      validateState({
        ...stateFixture,
        interventions: [
          {
            ...baseIntervention,
            prune_failure: { path: "", reason: "fatal: failed" },
          },
        ],
      }),
    ).toBe(false);

    expect(
      validateState({
        ...stateFixture,
        interventions: [
          {
            ...baseIntervention,
            prune_failure: {
              path: "/tmp/wt",
              reason: "x".repeat(2001),
            },
          },
        ],
      }),
    ).toBe(false);
  });
});

describe("verdicts/<run_id>.json schema", () => {
  test("accepts the fixture named after its run_id", () => {
    expect(
      validateVerdict(verdictFixture),
      JSON.stringify(validateVerdict.errors),
    ).toBe(true);
    expect(
      Bun.file(`fixtures/verdicts/${verdictFixture.run_id}.json`).size,
    ).toBeGreaterThan(0);
  });

  test("requires changes-needed when a finding is blocking", () => {
    expect(validateVerdict({ ...verdictFixture, verdict: "approved" })).toBe(
      false,
    );
    expect(
      validateVerdict({ ...verdictFixture, findings: [], verdict: "approved" }),
    ).toBe(true);
  });

  test("rejects an unknown verdict and a run_id unsafe as a file name", () => {
    expect(validateVerdict({ ...verdictFixture, verdict: "lgtm" })).toBe(false);
    expect(
      validateVerdict({ ...verdictFixture, run_id: "../20261231T221500Z" }),
    ).toBe(false);
  });
});

describe("runs/<run_id>.json schema", () => {
  test("accepts the fixture named after its run_id", () => {
    expect(validateRun(runFixture), JSON.stringify(validateRun.errors)).toBe(
      true,
    );
    expect(
      Bun.file(`fixtures/runs/${runFixture.run_id}.json`).size,
    ).toBeGreaterThan(0);
  });

  test("requires the pushed SHA and the pull request when work was pushed", () => {
    expect(validateRun({ ...runFixture, head_sha: null })).toBe(false);
    expect(validateRun({ ...runFixture, outcome: "pushed", pr: null })).toBe(
      false,
    );
    expect(
      validateRun({
        ...runFixture,
        outcome: "no_change",
        head_sha: null,
        pr: null,
      }),
    ).toBe(true);
  });
});

import { describe, expect, test } from "bun:test";
import {
  formatSchemaError,
  runResultSchema,
  stateSchema,
  verdictFileSchema,
} from "../src/tick/schemas.ts";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { publish, readPreviousState } from "../src/tick/publish.ts";
import { readRunResult, readVerdict } from "../src/tick/runs.ts";
import type { State } from "../src/tick/types.ts";
import type { ZodType } from "zod";
import { join } from "node:path";
import runFixture from "../fixtures/runs/20261231T220500Z-c3d4e5.json" with { type: "json" };
import stateFixture from "../fixtures/state/state.json" with { type: "json" };
import { tmpdir } from "node:os";
import verdictFixture from "../fixtures/verdicts/20261231T221500Z-a1b2c3.json" with { type: "json" };

const STATE_MAX_BYTES = 768 * 1024;
const LOAD_TICKETS = 300;
const LOAD_REVIEWS = 300;
const LOAD_MY_PRS = 100;
const LOAD_TRIAGE = 100;
const LOAD_RUNS = 100;
const LOAD_QUEUE = 100;
const LOAD_INTERVENTIONS = 50;
const LOAD_REPOS = 50;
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

function expectValid(schema: ZodType, value: unknown): void {
  const result = schema.safeParse(value);
  expect(
    result.success,
    result.success ? "" : formatSchemaError(result.error.issues),
  ).toBe(true);
}

function expectInvalid(schema: ZodType, value: unknown): void {
  expect(schema.safeParse(value).success).toBe(false);
}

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
  wait: { active: 2, code: "repo_cap_reached", max_active: 2 },
  wait_reason: "Repo cap reached (2/2)",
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
): Record<string, unknown> => ({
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
    expectValid(stateSchema, stateFixture);
  });

  test("keeps the fixture under 768 KiB", async () => {
    const bytes = await Bun.file("fixtures/state/state.json").bytes();
    expect(bytes.length).toBeLessThan(STATE_MAX_BYTES);
  });

  test("keeps a realistic full load under 768 KiB", () => {
    const state = loadState();
    expectValid(stateSchema, state);
    expect(byteLength(state)).toBeLessThan(STATE_MAX_BYTES);
  });

  test("rejects more items than the projection bounds", () => {
    expectInvalid(stateSchema, loadState(LOAD_TICKETS + 1));
    expectInvalid(stateSchema, loadState(LOAD_TICKETS, LOAD_MY_PRS + 1));
    expectInvalid(
      stateSchema,
      loadState(LOAD_TICKETS, LOAD_MY_PRS, LOAD_TRIAGE + 1),
    );
    expectInvalid(stateSchema, {
      ...stateFixture,
      queue: range(LOAD_QUEUE + 1).map((index) => loadQueueItem(index)),
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      runs: range(LOAD_RUNS + 1).map((index) => loadRun(index)),
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      interventions: range(LOAD_INTERVENTIONS + 1).map((index) =>
        loadIntervention(index),
      ),
    });
  });

  test("enforces maxProperties and repo key format on capacity.repos and sources.repos", () => {
    const repoCap = stateFixture.capacity.repos["acme/webapp"];
    const repoSrc = stateFixture.sources.repos["acme/webapp"];
    const fiftyRepos = Object.fromEntries(
      range(LOAD_REPOS).map((index) => [`acme/repo-${index}`, repoCap]),
    );
    const fiftyOneRepos = { ...fiftyRepos, "acme/repo-overflow": repoCap };
    const fiftySources = Object.fromEntries(
      range(LOAD_REPOS).map((index) => [`acme/repo-${index}`, repoSrc]),
    );
    const fiftyOneSources = { ...fiftySources, "acme/repo-overflow": repoSrc };

    expectValid(stateSchema, {
      ...stateFixture,
      capacity: { ...stateFixture.capacity, repos: fiftyRepos },
      sources: { ...stateFixture.sources, repos: fiftySources },
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      capacity: { ...stateFixture.capacity, repos: fiftyOneRepos },
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      sources: { ...stateFixture.sources, repos: fiftyOneSources },
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      capacity: {
        ...stateFixture.capacity,
        repos: { "not a repo": repoCap },
      },
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      sources: {
        ...stateFixture.sources,
        repos: { "missing-slash": repoSrc },
      },
    });
  });

  test("validates format constraints for repo, work_id, run_id, sha, timestamp and url", () => {
    const [baseTicket] = stateFixture.tickets;
    expectValid(stateSchema, {
      ...stateFixture,
      generated_at: "2026-12-31T22:30:00.123456789+02:00",
      runs: [
        {
          ...stateFixture.runs[0],
          kind: "arbitrate",
          work_id: "arbitrate:acme/webapp",
        },
      ],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      generated_at: "2026-12-31 22:30:00Z",
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, repo: "invalid-repo" }],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, work_id: "gitlab:acme/webapp/issues/1" }],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, run_id: "../escape" }],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, url: "http://github.com/acme/webapp" }],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, title: "" }],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      tickets: [{ ...baseTicket, title: "x".repeat(301) }],
    });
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
    expectValid(stateSchema, valid);
    const oversized = {
      ...stateFixture,
      triage: [
        {
          ...(loadTriage(0) as Record<string, unknown>),
          body_excerpt: "a".repeat(TRIAGE_EXCERPT_LENGTH + 1),
        },
      ],
    };
    expectInvalid(stateSchema, oversized);
  });

  test("rejects invalid mergeable and negative unresolved_threads", () => {
    expectInvalid(stateSchema, {
      ...stateFixture,
      my_pull_requests: [
        { ...(loadMyPullRequest(0) as object), mergeable: "dirty" },
      ],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      my_pull_requests: [
        { ...(loadMyPullRequest(0) as object), unresolved_threads: -1 },
      ],
    });
  });

  test("rejects another version, unknown root or nested fields, and a short SHA", () => {
    const shortSha = [{ ...stateFixture.reviews[0], head_sha: "66e61dc" }];
    const nextVersion = Object.fromEntries([
      ...Object.entries(stateFixture),
      ["v", 2],
    ]);
    expectInvalid(stateSchema, nextVersion);
    expectInvalid(stateSchema, { ...stateFixture, extra: true });
    expectInvalid(stateSchema, {
      ...stateFixture,
      capacity: { ...stateFixture.capacity, unknown_key: 1 },
    });
    expectInvalid(stateSchema, { ...stateFixture, reviews: shortSha });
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
      expectValid(stateSchema, candidate);
    }
    const invalidState = {
      ...stateFixture,
      tickets: [{ ...baseTicket, pr: { ...baseTicket.pr, state: "draft" } }],
    };
    expectInvalid(stateSchema, invalidState);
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
    expectValid(stateSchema, withAutoRebase);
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
    expectInvalid(stateSchema, invalidAutoRebase);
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
    expectValid(stateSchema, withTrusted);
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
    expectInvalid(stateSchema, invalidTrusted);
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
    expectValid(stateSchema, valid);
    expectInvalid(stateSchema, {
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
    });
    expectInvalid(stateSchema, {
      ...valid,
      my_pull_requests: [
        { ...(loadMyPullRequest(0) as object), codex_review: "invalid" },
      ],
    });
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
    expectValid(stateSchema, withPruneFailure);

    expectInvalid(stateSchema, {
      ...stateFixture,
      interventions: [
        {
          ...baseIntervention,
          prune_failure: { path: "", reason: "fatal: failed" },
        },
      ],
    });

    expectInvalid(stateSchema, {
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
    });
  });

  test("validates structured queue wait, intervention reason, and arbitrator blocker codes", () => {
    const [baseIntervention] = stateFixture.interventions;
    const [baseQueue] = stateFixture.queue;
    expectValid(stateSchema, {
      ...stateFixture,
      arbitrator: {
        active_repos: [],
        full_auto_available: false,
        full_auto_blocker_codes: [
          "p0_1_conditional_send_unproven",
          "p0_2_isolated_arbitrator_profile_unproven",
        ],
        full_auto_blockers: ["P0-1: unproven", "P0-2: unproven"],
      },
      interventions: [
        {
          ...baseIntervention,
          reason: {
            code: "run_no_pr",
            detail: "no PR opened",
            exit_code: 1,
            terminal_status: "done",
            work_key: "#17",
            work_title: "Fix retry delay",
          },
        },
      ],
      queue: [
        {
          ...baseQueue,
          launchable: false,
          wait: { active: 3, code: "global_cap_reached", max_active: 3 },
          wait_reason: "Machine cap reached (3/3)",
        },
      ],
    });

    expectInvalid(stateSchema, {
      ...stateFixture,
      queue: [
        {
          ...baseQueue,
          wait: { code: "unknown_code" },
        },
      ],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      queue: [
        {
          ...baseQueue,
          wait: { active: -1, code: "global_cap_reached", max_active: 3 },
        },
      ],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      interventions: [
        {
          ...baseIntervention,
          reason: { code: "unknown_reason" },
        },
      ],
    });
    expectInvalid(stateSchema, {
      ...stateFixture,
      arbitrator: {
        active_repos: [],
        full_auto_available: false,
        full_auto_blocker_codes: ["invalid_code"],
        full_auto_blockers: ["P0-1"],
      },
    });
  });

  test("publish validates schema, enforces the 768 KiB cap, and round-trips through readPreviousState", () => {
    const dir = mkdtempSync(join(tmpdir(), "schemas-publish-"));
    try {
      const statePath = join(dir, "state.json");
      const parsed = stateSchema.parse(stateFixture);
      const ok = publish(statePath, parsed);
      expect(ok.ok).toBe(true);
      expect(readPreviousState(statePath)).toEqual(parsed);

      const invalid = publish(statePath, {
        ...parsed,
        extra: true,
      } as unknown as State);
      expect(invalid.ok).toBe(false);
      if (!invalid.ok) {
        expect(invalid.error).toContain("state.json violates its schema");
      }

      const oversized = stateSchema.parse({
        ...loadState(),
        interventions: range(LOAD_INTERVENTIONS).map((index) => ({
          body: "a".repeat(4000),
          category: "decision",
          delivery: "uncertain",
          fingerprint: sha(index).slice(0, FINGERPRINT_LENGTH),
          observed_at: TIMESTAMP,
          origin: "agent",
          proposal: {
            batch_id: "batch-20261231",
            created_at: TIMESTAMP,
            fingerprint: sha(index).slice(0, FINGERPRINT_LENGTH),
            option_key: "A",
            rationale: "r".repeat(2000),
            repo: REPO,
            sources: range(10).map((srcIndex) => ({
              date: "2026-12-31",
              label: `s${srcIndex}-${"x".repeat(190)}`,
            })),
            suggested_answer: "b".repeat(4000),
          },
          repo: REPO,
          terminal_id: `t${index}`,
          title: text(TITLE_LENGTH, index),
        })),
      });
      const tooBig = publish(statePath, oversized);
      expect(tooBig.ok).toBe(false);
      if (!tooBig.ok) {
        expect(tooBig.error).toContain(String(STATE_MAX_BYTES));
      }
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("verdicts/<run_id>.json schema", () => {
  test("accepts the fixture named after its run_id", () => {
    expectValid(verdictFileSchema, verdictFixture);
    expect(
      Bun.file(`fixtures/verdicts/${verdictFixture.run_id}.json`).size,
    ).toBeGreaterThan(0);
  });

  test("requires changes-needed when a finding is blocking", () => {
    expectInvalid(verdictFileSchema, {
      ...verdictFixture,
      verdict: "approved",
    });
    expectInvalid(verdictFileSchema, {
      ...verdictFixture,
      verdict: "commented",
    });
    expectValid(verdictFileSchema, {
      ...verdictFixture,
      findings: [],
      verdict: "approved",
    });
    expectValid(verdictFileSchema, {
      ...verdictFixture,
      findings: [
        {
          line: 10,
          message: "minor nit",
          path: "src/foo.ts",
          severity: "nit",
        },
      ],
      verdict: "commented",
    });
  });

  test("rejects unknown verdict, unknown fields, invalid formats and oversized findings", () => {
    expectInvalid(verdictFileSchema, { ...verdictFixture, verdict: "lgtm" });
    expectInvalid(verdictFileSchema, {
      ...verdictFixture,
      run_id: "../20261231T221500Z",
    });
    expectInvalid(verdictFileSchema, { ...verdictFixture, extra: true });
    expectInvalid(verdictFileSchema, {
      ...verdictFixture,
      findings: [{ ...verdictFixture.findings[0], extra: true }],
    });
    expectInvalid(verdictFileSchema, {
      ...verdictFixture,
      findings: range(101).map((index) => ({
        line: index + 1,
        message: "nit",
        path: "src/a.ts",
        severity: "nit",
      })),
    });
  });

  test("readVerdict validates verdicts/<run_id>.json using the shared Zod schema", () => {
    const dir = mkdtempSync(join(tmpdir(), "schemas-verdict-"));
    try {
      const verdictsDir = join(dir, "verdicts");
      mkdirSync(verdictsDir, { recursive: true });
      const filePath = join(verdictsDir, `${verdictFixture.run_id}.json`);
      writeFileSync(filePath, JSON.stringify(verdictFixture));
      const valid = readVerdict(dir, verdictFixture.run_id);
      expect(valid.kind).toBe("valid");

      writeFileSync(
        filePath,
        JSON.stringify({ ...verdictFixture, verdict: "approved" }),
      );
      const invalid = readVerdict(dir, verdictFixture.run_id);
      expect(invalid.kind).toBe("invalid");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("runs/<run_id>.json schema", () => {
  test("accepts the fixture named after its run_id", () => {
    expectValid(runResultSchema, runFixture);
    expect(
      Bun.file(`fixtures/runs/${runFixture.run_id}.json`).size,
    ).toBeGreaterThan(0);
  });

  test("requires the pushed SHA and the pull request when work was pushed", () => {
    expectInvalid(runResultSchema, { ...runFixture, head_sha: null });
    expectInvalid(runResultSchema, {
      ...runFixture,
      outcome: "pushed",
      pr: null,
    });
    expectInvalid(runResultSchema, {
      ...runFixture,
      outcome: "pr_opened",
      pr: null,
    });
    expectValid(runResultSchema, {
      ...runFixture,
      outcome: "no_change",
      head_sha: null,
      pr: null,
    });
    expectValid(runResultSchema, {
      ...runFixture,
      outcome: "blocked",
      head_sha: null,
      pr: null,
    });
  });

  test("rejects unknown fields, arbitrate work_id, and malformed formats", () => {
    expectInvalid(runResultSchema, { ...runFixture, extra: true });
    expectInvalid(runResultSchema, {
      ...runFixture,
      pr: { ...runFixture.pr, extra: true },
    });
    expectInvalid(runResultSchema, {
      ...runFixture,
      work_id: "arbitrate:acme/webapp",
    });
    expectInvalid(runResultSchema, {
      ...runFixture,
      pr: { ...runFixture.pr, url: "http://github.com/acme/webapp/pull/102" },
    });
  });

  test("readRunResult validates runs/<run_id>.json using the shared Zod schema", () => {
    const dir = mkdtempSync(join(tmpdir(), "schemas-run-"));
    try {
      const runsDir = join(dir, "runs");
      mkdirSync(runsDir, { recursive: true });
      const filePath = join(runsDir, `${runFixture.run_id}.json`);
      writeFileSync(filePath, JSON.stringify(runFixture));
      const valid = readRunResult(dir, runFixture.run_id);
      expect(valid.kind).toBe("valid");

      writeFileSync(
        filePath,
        JSON.stringify({ ...runFixture, outcome: "pushed", pr: null }),
      );
      const invalid = readRunResult(dir, runFixture.run_id);
      expect(invalid.kind).toBe("invalid");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

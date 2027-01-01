import { describe, expect, test } from "bun:test";
import {
  normalizeGithub,
  normalizeLinear,
} from "../../src/issues/normalize.ts";
import type { Priority } from "../../src/contracts.ts";
import { WEBAPP as REPO } from "./support.ts";
import githubIssues from "../../fixtures/gh/issue-list-assigned.json" with { type: "json" };
import linearEmpty from "../../fixtures/linear/issue-mine-empty.json" with { type: "json" };
import linearIssues from "../../fixtures/linear/issue-mine.json" with { type: "json" };

interface Summary {
  readonly blocked_by: readonly string[];
  readonly key: string;
  readonly priority: Priority;
  readonly state: string;
}

const summary = (
  raw: unknown,
  normalize: typeof normalizeLinear,
): Summary[] | undefined =>
  normalize(raw, REPO)?.items.map((item) => ({
    blocked_by: item.blocked_by.map(String),
    key: item.key,
    priority: item.priority,
    state: item.state,
  }));

const withField = (
  template: Readonly<Record<string, unknown>> | undefined,
  key: string,
  value: unknown,
): Record<string, unknown> => ({ ...template, [key]: value });

const priorities = (
  raw: readonly unknown[],
  normalize: typeof normalizeLinear,
): Priority[] | undefined =>
  normalize(raw, REPO)?.items.map((item) => item.priority);

describe("normalizeLinear", () => {
  test("maps the captured issue mine output", () => {
    expect(summary(linearIssues, normalizeLinear)).toEqual([
      { blocked_by: [], key: "REP-11", priority: null, state: "started" },
      { blocked_by: [], key: "REP-10", priority: "P1", state: "ready" },
      {
        blocked_by: ["linear:REP-11"],
        key: "REP-12",
        priority: null,
        state: "blocked",
      },
      {
        blocked_by: ["linear:REP-11", "linear:REP-12"],
        key: "REP-13",
        priority: null,
        state: "blocked",
      },
      {
        blocked_by: ["linear:REP-12", "linear:REP-13"],
        key: "REP-14",
        priority: null,
        state: "blocked",
      },
    ]);
  });

  test("builds canonical identifiers and keeps the tracker fields", () => {
    const first: unknown = normalizeLinear(linearIssues, REPO)?.items[0];
    expect(first).toEqual({
      blocked_by: [],
      key: "REP-11",
      priority: null,
      repo: "acme/webapp",
      state: "started",
      title: "Decide the reporting retention period",
      tracker: "linear",
      updated_at: "2026-12-30T08:40:04.136Z",
      url: "https://linear.app/acme/issue/REP-11",
      work_id: "linear:REP-11",
    });
  });

  test("maps Linear priorities 1 to 4 onto P0 to P3", () => {
    const issues = [1, 2, 3, 4].map((priority) =>
      withField(linearIssues[0], "priority", priority),
    );
    expect(priorities(issues, normalizeLinear)).toEqual([
      "P0",
      "P1",
      "P2",
      "P3",
    ]);
  });

  test("ignores finished blockers and closes finished issues", () => {
    const done = {
      ...linearIssues[3],
      inverseRelations: [
        {
          issue: { identifier: "REP-1", state: { type: "completed" } },
          type: "blocks",
        },
        {
          issue: { identifier: "REP-2", state: { type: "started" } },
          type: "related",
        },
      ],
      state: { type: "canceled" },
    };
    expect(normalizeLinear([done], REPO)?.items[0]).toMatchObject({
      blocked_by: [],
      state: "closed",
    });
  });

  test("reports an unknown workflow type as unknown", () => {
    const odd = { ...linearIssues[0], state: { type: "paused" } };
    expect(normalizeLinear([odd], REPO)?.items[0]?.state).toBe("unknown");
  });

  test("counts malformed items as rejected instead of dropping them silently", () => {
    const broken = { ...linearIssues[0], url: "http://insecure" };
    expect(normalizeLinear([broken, linearIssues[1]], REPO)).toMatchObject({
      rejected: 1,
    });
  });

  test("accepts an empty list and refuses a non-array payload", () => {
    expect(normalizeLinear(linearEmpty, REPO)).toEqual({
      items: [],
      rejected: 0,
    });
    expect(normalizeLinear({ issues: [] }, REPO)).toBeNull();
  });
});

describe("normalizeGithub", () => {
  test("maps the assigned issues with their open blockers", () => {
    expect(summary(githubIssues, normalizeGithub)).toEqual([
      {
        blocked_by: [
          "github:acme/webapp/issues/41",
          "github:acme/webapp/issues/17",
        ],
        key: "#42",
        priority: null,
        state: "blocked",
      },
      { blocked_by: [], key: "#18", priority: null, state: "ready" },
      { blocked_by: [], key: "#17", priority: null, state: "ready" },
    ]);
    expect(String(normalizeGithub(githubIssues, REPO)?.items[1]?.work_id)).toBe(
      "github:acme/webapp/issues/18",
    );
  });

  test("keeps cross-repository blockers and skips closed ones", () => {
    const issue = {
      ...githubIssues[1],
      blockedBy: {
        nodes: [
          { state: "OPEN", url: "https://github.com/acme/api/issues/7" },
          { state: "CLOSED", url: "https://github.com/acme/webapp/issues/3" },
        ],
      },
    };
    expect(summary([issue], normalizeGithub)?.[0]?.blocked_by).toEqual([
      "github:acme/api/issues/7",
    ]);
  });

  test("reads P0 to P3 priority labels", () => {
    const issues = ["P0", "priority: p2", "Priority/P3", "P9"].map((name) =>
      withField(githubIssues[1], "labels", [{ name: "bug" }, { name }]),
    );
    expect(priorities(issues, normalizeGithub)).toEqual([
      "P0",
      "P2",
      "P3",
      null,
    ]);
  });

  test("blocks an open parent issue with open sub-issues and deduplicates blockers", () => {
    const parent = {
      ...githubIssues[1],
      blockedBy: {
        nodes: [
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1044" },
          { state: "OPEN", url: "https://github.com/acme/api/issues/7" },
        ],
        totalCount: 2,
      },
      number: 1038,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1039",
          },
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1044" },
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1045" },
          null,
          { state: "OPEN", url: "https://github.com/acme/api/issues/9" },
        ],
        totalCount: 5,
      },
      subIssuesSummary: { completed: 1, percentCompleted: 20, total: 5 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    expect(summary([parent], normalizeGithub)).toEqual([
      {
        blocked_by: [
          "github:acme/webapp/issues/1044",
          "github:acme/api/issues/7",
          "github:acme/webapp/issues/1045",
          "github:acme/api/issues/9",
        ],
        key: "#1038",
        priority: null,
        state: "blocked",
      },
    ]);
  });

  test("marks a parent issue ready when all sub-issues are closed and no blockedBy is open", () => {
    const parent = {
      ...githubIssues[1],
      number: 1038,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1044",
          },
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1045",
          },
        ],
        totalCount: 2,
      },
      subIssuesSummary: { completed: 2, percentCompleted: 100, total: 2 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    expect(summary([parent], normalizeGithub)).toEqual([
      { blocked_by: [], key: "#1038", priority: null, state: "ready" },
    ]);
  });

  test("keeps a parent issue blocked when subIssues is truncated with remaining open children", () => {
    const truncated = {
      ...githubIssues[1],
      number: 1038,
      subIssues: {
        nodes: [
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1039",
          },
          {
            state: "CLOSED",
            url: "https://github.com/acme/webapp/issues/1040",
          },
        ],
        totalCount: 11,
      },
      subIssuesSummary: { completed: 8, percentCompleted: 72, total: 11 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    expect(summary([truncated], normalizeGithub)).toEqual([
      { blocked_by: [], key: "#1038", priority: null, state: "blocked" },
    ]);
  });

  test("keeps a parent issue blocked if an open sub-issue node is present despite matching summary counts", () => {
    const staleSummary = {
      ...githubIssues[1],
      number: 1038,
      subIssues: {
        nodes: [
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1046" },
        ],
        totalCount: 1,
      },
      subIssuesSummary: { completed: 1, percentCompleted: 100, total: 1 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    expect(summary([staleSummary], normalizeGithub)).toEqual([
      {
        blocked_by: ["github:acme/webapp/issues/1046"],
        key: "#1038",
        priority: null,
        state: "blocked",
      },
    ]);
  });

  test("keeps closed parent issues closed and rejects issues missing sub-issue fields", () => {
    const closedParent = {
      ...githubIssues[1],
      number: 1038,
      state: "CLOSED",
      subIssues: {
        nodes: [
          { state: "OPEN", url: "https://github.com/acme/webapp/issues/1046" },
        ],
        totalCount: 1,
      },
      subIssuesSummary: { completed: 0, percentCompleted: 0, total: 1 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    const withoutSubIssues = {
      blockedBy: { nodes: [] },
      labels: [],
      number: 99,
      state: "OPEN",
      title: "Missing sub-issue fields",
      updatedAt: "2026-12-31T18:54:09Z",
      url: "https://github.com/acme/webapp/issues/99",
    };
    const result = normalizeGithub([closedParent, withoutSubIssues], REPO);
    expect(result?.rejected).toBe(1);
    expect(result?.items).toHaveLength(1);
    expect(result?.items[0]?.state).toBe("closed");
  });

  test("caps combined blockedBy and open sub-issues at 20 entries", () => {
    const manySubIssues = Array.from({ length: 25 }, (_unused, index) => ({
      state: "OPEN",
      url: `https://github.com/acme/webapp/issues/${String(index + 100)}`,
    }));
    const parent = {
      ...githubIssues[1],
      number: 1038,
      subIssues: { nodes: manySubIssues, totalCount: 25 },
      subIssuesSummary: { completed: 0, percentCompleted: 0, total: 25 },
      url: "https://github.com/acme/webapp/issues/1038",
    };
    const item = normalizeGithub([parent], REPO)?.items[0];
    expect(item?.state).toBe("blocked");
    expect(item?.blocked_by).toHaveLength(20);
  });
});

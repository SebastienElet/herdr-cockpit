import { describe, expect, test } from "bun:test";
import { failed, fakeTool, fixture, ok, repoOf, when } from "./support.ts";
import {
  getGithub,
  listGithub,
  listMineGithub,
  normalizeMergeable,
  rollupCi,
} from "../../src/reviews/github.ts";
import type { ToolResult } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import listedPullRequests from "../../fixtures/gh/pr-list-review-requested.json" with { type: "json" };

const REPO = repoOf("acme/webapp");
const HEAD = "66e61dccf9dde509ac81c7d2280b5a7f3d4d1ef3";
const REVIEWED = "4a1dfd320b8994044baa09deea0b153f899ef142";
const LIST_CAP = 500;

const listed = await fixture("gh/pr-list-review-requested.json");
const [captured] = listedPullRequests;
const viewer = (login: string): ReturnType<typeof when> =>
  when(["gh", "api", "user"], ok(JSON.stringify({ login })));
const prList = (stdout: string): ReturnType<typeof when> =>
  when(["gh", "pr", "list"], ok(stdout));
const threadsGraphql = (
  byPr: Readonly<
    Record<
      number,
      Readonly<{
        nodes: readonly Readonly<{ isResolved: boolean }>[];
        hasNextPage?: boolean;
        endCursor?: string | null;
      }>
    >
  >,
): ReturnType<typeof when> =>
  when(
    ["gh", "api", "graphql"],
    ok(
      JSON.stringify({
        data: {
          repository: Object.fromEntries(
            Object.entries(byPr).map(([num, data]) => [
              `pr_${num}`,
              {
                reviewThreads: {
                  nodes: data.nodes,
                  pageInfo: {
                    endCursor: data.endCursor ?? null,
                    hasNextPage: data.hasNextPage ?? false,
                  },
                },
              },
            ]),
          ),
        },
      }),
    ),
  );
const noThreads = (numbers: readonly number[]): ReturnType<typeof when> =>
  threadsGraphql(
    Object.fromEntries(numbers.map((number) => [number, { nodes: [] }])),
  );

describe("GitHub review-requested pull requests", () => {
  test("normalise the captured gh pr list output", async () => {
    const tool = fakeTool([
      viewer("fixture-me"),
      prList(listed),
      noThreads([101]),
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result).toMatchObject({
      complete: true,
      errors: [],
      source: "forge:acme/webapp",
      v: 1,
    });
    expect(result.items).toMatchObject([
      {
        author: "fixture-alice",
        base_ref: "main",
        ci: "pass",
        forge: "github",
        head_sha: HEAD,
        is_draft: false,
        mergeable: "unknown",
        my_review: null,
        number: 101,
        repo: REPO,
        review_decision: "pending",
        state: "open",
        title: "Export the audit log as CSV",
        unresolved_threads: 0,
        updated_at: "2026-12-31T11:11:12.000Z",
        url: "https://github.com/acme/webapp/pull/101",
        work_id: "github:acme/webapp/pull/101",
      },
    ]);
    expect(tool.calls[1]).toContain("review-requested:@me");
  });

  test("read the reviewed SHA from reviews, not latestReviews", async () => {
    const tool = fakeTool([
      viewer("fixture-bob"),
      prList(listed),
      noThreads([101]),
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result.items[0]?.my_review).toMatchObject({
      observed_at: "2026-12-29T11:08:09.000Z",
      sha: REVIEWED,
      value: "commented",
    });
  });

  test("report an authentication failure instead of an empty list", async () => {
    const tool = fakeTool([
      viewer("fixture-me"),
      when(
        ["gh", "pr", "list"],
        failed(
          1,
          "To get started with GitHub CLI, please run:  gh auth login\n",
        ),
      ),
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result).toMatchObject({ complete: false, items: [] });
    expect(result.errors).toMatchObject([
      { code: "auth", source: "forge:acme/webapp" },
    ]);
    expect(result.errors[0]?.message).toContain("gh pr exited 1");
  });

  test("ask gh for the viewer once and blame each repository for its own failure", async () => {
    const tool = fakeTool([
      when(["gh", "api", "user"], failed(4, "gh auth login\n")),
      prList(listed),
    ]);
    const io = captureIo({ runTool: tool.runTool });
    const other = repoOf("acme/mobile");
    const results = await Promise.all([
      listGithub(REPO, io),
      listGithub(other, io),
    ]);
    expect(results.map((result) => result.errors[0]?.source)).toEqual([
      "forge:acme/webapp",
      "forge:acme/mobile",
    ]);
    expect(tool.calls.filter((call) => call[1] === "api")).toHaveLength(1);
  });

  test("report a timeout", async () => {
    const tool = fakeTool([
      viewer("fixture-me"),
      when(["gh", "pr", "list"], { kind: "timeout" }),
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result.errors.map((error) => error.code)).toEqual(["timeout"]);
  });

  test("drop an item with an abbreviated head SHA and say so", async () => {
    const broken = JSON.stringify([{ ...captured, headRefOid: "66e61dc" }]);
    const tool = fakeTool([viewer("fixture-me"), prList(broken)]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result).toMatchObject({ complete: false, items: [] });
    expect(result.errors[0]?.code).toBe("schema");
  });

  test("mark a list beyond 500 pull requests as truncated", async () => {
    const many = Array.from({ length: LIST_CAP + 1 }, (_value, index) => ({
      ...captured,
      number: index + 1,
    }));
    const tool = fakeTool([
      viewer("fixture-me"),
      prList(JSON.stringify(many)),
      (argv): ToolResult | undefined => {
        const isGraphql =
          argv[0] === "gh" && argv[1] === "api" && argv[2] === "graphql";
        if (!isGraphql) {
          return undefined;
        }
        const query = argv.at(-1) ?? "";
        const numbers = [...query.matchAll(/pr_(?<num>\d+):/gu)].map((match) =>
          Number(match.groups?.num),
        );
        return ok(
          JSON.stringify({
            data: {
              repository: Object.fromEntries(
                numbers.map((number) => [
                  `pr_${number}`,
                  {
                    reviewThreads: {
                      nodes: [],
                      pageInfo: { endCursor: null, hasNextPage: false },
                    },
                  },
                ]),
              ),
            },
          }),
        );
      },
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result.items).toHaveLength(LIST_CAP);
    expect(result).toMatchObject({
      complete: false,
      errors: [{ code: "partial" }],
    });
  });

  test("look up a tracked pull request with gh pr view without GraphQL when merged", async () => {
    const merged = JSON.stringify({
      ...captured,
      closedAt: "2026-12-31T21:15:00Z",
      mergedAt: "2026-12-31T21:15:00Z",
      state: "MERGED",
    });
    const tool = fakeTool([
      viewer("fixture-me"),
      when(["gh", "pr", "view", "101"], ok(merged)),
    ]);
    const result = await getGithub(
      REPO,
      101,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result.items).toMatchObject([
      {
        closed_at: "2026-12-31T21:15:00.000Z",
        mergeable: "unknown",
        merged_at: "2026-12-31T21:15:00.000Z",
        state: "merged",
        unresolved_threads: 0,
      },
    ]);
    expect(tool.calls.some((call) => call[2] === "graphql")).toBe(false);
  });

  test("lists author:@me open PRs with conflicting mergeable and unresolved Codex COMMENTED threads", async () => {
    const conflictingWithCodex = JSON.stringify([
      {
        ...captured,
        author: { login: "fixture-me" },
        baseRefName: "main",
        mergeStateStatus: "DIRTY",
        mergeable: "CONFLICTING",
        number: 205,
        reviewDecision: "",
        reviews: [
          {
            author: { login: "chatgpt-codex-connector" },
            commit: { oid: HEAD },
            state: "COMMENTED",
            submittedAt: "2026-12-31T12:00:00Z",
          },
        ],
      },
    ]);
    const tool = fakeTool([
      viewer("fixture-me"),
      prList(conflictingWithCodex),
      threadsGraphql({
        205: {
          nodes: [
            { isResolved: false },
            { isResolved: true },
            { isResolved: false },
          ],
        },
      }),
    ]);
    const result = await listMineGithub(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result.complete).toBe(true);
    expect(tool.calls[1]).toContain("--author");
    expect(tool.calls[1]).toContain("@me");
    expect(result.items).toMatchObject([
      {
        base_ref: "main",
        ci: "pass",
        mergeable: "conflicting",
        number: 205,
        review_decision: "none",
        unresolved_threads: 2,
      },
    ]);

    const resolvedTool = fakeTool([
      viewer("fixture-me"),
      prList(conflictingWithCodex),
      threadsGraphql({
        205: {
          nodes: [
            { isResolved: true },
            { isResolved: true },
            { isResolved: true },
          ],
        },
      }),
    ]);
    const afterResolve = await listMineGithub(
      REPO,
      captureIo({ runTool: resolvedTool.runTool }),
    );
    expect(afterResolve.complete).toBe(true);
    expect(afterResolve.items[0]?.unresolved_threads).toBe(0);
  });

  test("keeps PR items and marks incomplete when GraphQL reviewThreads fails", async () => {
    const tool = fakeTool([
      viewer("fixture-me"),
      prList(
        JSON.stringify([
          {
            ...captured,
            mergeStateStatus: "CLEAN",
            mergeable: "MERGEABLE",
          },
        ]),
      ),
      when(["gh", "api", "graphql"], failed(1, "API rate limit exceeded")),
    ]);
    const result = await listMineGithub(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result.complete).toBe(false);
    expect(result.items).toMatchObject([
      { mergeable: "mergeable", number: 101, unresolved_threads: 0 },
    ]);
    expect(result.errors).toMatchObject([
      { code: "source", source: "forge:acme/webapp" },
    ]);
  });

  test("paginates reviewThreads across pages when hasNextPage is true", async () => {
    let pageCalls = 0;
    const tool = fakeTool([
      viewer("fixture-me"),
      prList(listed),
      (argv): ToolResult | undefined =>
        argv[0] === "gh" && argv[1] === "api" && argv[2] === "graphql"
          ? (
              (pageCalls += 1),
              pageCalls === 1
                ? ok(
                    JSON.stringify({
                      data: {
                        repository: {
                          pr_101: {
                            reviewThreads: {
                              nodes: [
                                { isResolved: false },
                                { isResolved: true },
                              ],
                              pageInfo: {
                                endCursor: "cursor-1",
                                hasNextPage: true,
                              },
                            },
                          },
                        },
                      },
                    }),
                  )
                : ok(
                    JSON.stringify({
                      data: {
                        repository: {
                          pullRequest: {
                            reviewThreads: {
                              nodes: [
                                { isResolved: false },
                                { isResolved: false },
                              ],
                              pageInfo: { endCursor: null, hasNextPage: false },
                            },
                          },
                        },
                      },
                    }),
                  )
            )
          : undefined,
    ]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result.complete).toBe(true);
    expect(result.items[0]?.unresolved_threads).toBe(3);
    expect(pageCalls).toBe(2);
  });
});

describe("GitHub mergeable normalization", () => {
  test("maps conflicting, dirty, mergeable, clean and unknown states", () => {
    expect(normalizeMergeable("CONFLICTING", "DIRTY")).toBe("conflicting");
    expect(normalizeMergeable("CONFLICTING", "BLOCKED")).toBe("conflicting");
    expect(normalizeMergeable("UNKNOWN", "DIRTY")).toBe("conflicting");
    expect(normalizeMergeable("MERGEABLE", "CLEAN")).toBe("mergeable");
    expect(normalizeMergeable("MERGEABLE", "BLOCKED")).toBe("mergeable");
    expect(normalizeMergeable("UNKNOWN", "CLEAN")).toBe("mergeable");
    expect(normalizeMergeable("UNKNOWN", "HAS_HOOKS")).toBe("mergeable");
    expect(normalizeMergeable("UNKNOWN", "UNSTABLE")).toBe("mergeable");
    expect(normalizeMergeable("UNKNOWN", "UNKNOWN")).toBe("unknown");
    expect(normalizeMergeable("UNKNOWN", "BEHIND")).toBe("unknown");
    expect(normalizeMergeable(null, null)).toBe("unknown");
  });
});

describe("GitHub CI rollup", () => {
  const run = (status: string, conclusion: string): Record<string, string> => ({
    conclusion,
    status,
  });

  test("is none without checks", () => {
    expect(rollupCi([])).toBe("none");
    expect(rollupCi(null)).toBe("none");
  });

  test("fails on any failed check, waits on running checks, passes on skipped ones", () => {
    expect(
      rollupCi([run("COMPLETED", "SUCCESS"), run("COMPLETED", "FAILURE")]),
    ).toBe("fail");
    expect(
      rollupCi([run("COMPLETED", "SUCCESS"), run("IN_PROGRESS", "")]),
    ).toBe("pending");
    expect(
      rollupCi([run("COMPLETED", "SUCCESS"), run("COMPLETED", "SKIPPED")]),
    ).toBe("pass");
    expect(rollupCi([{ state: "ERROR" }, { state: "SUCCESS" }])).toBe("fail");
    expect(rollupCi([{ state: "PENDING" }])).toBe("pending");
    expect(rollupCi([run("COMPLETED", "STALE")])).toBe("unknown");
  });
});

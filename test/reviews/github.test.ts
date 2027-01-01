import { describe, expect, test } from "bun:test";
import { failed, fakeTool, fixture, ok, repoOf, when } from "./support.ts";
import { getGithub, listGithub, rollupCi } from "../../src/reviews/github.ts";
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

describe("GitHub review-requested pull requests", () => {
  test("normalise the captured gh pr list output", async () => {
    const tool = fakeTool([viewer("fixture-me"), prList(listed)]);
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
        ci: "pass",
        forge: "github",
        head_sha: HEAD,
        is_draft: false,
        my_review: null,
        number: 101,
        repo: REPO,
        review_decision: "pending",
        state: "open",
        title: "Export the audit log as CSV",
        updated_at: "2026-12-31T11:11:12.000Z",
        url: "https://github.com/acme/webapp/pull/101",
        work_id: "github:acme/webapp/pull/101",
      },
    ]);
    expect(tool.calls[1]).toContain("review-requested:@me");
  });

  test("read the reviewed SHA from reviews, not latestReviews", async () => {
    const tool = fakeTool([viewer("fixture-bob"), prList(listed)]);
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
    const tool = fakeTool([viewer("fixture-me"), prList(JSON.stringify(many))]);
    const result = await listGithub(REPO, captureIo({ runTool: tool.runTool }));
    expect(result.items).toHaveLength(LIST_CAP);
    expect(result).toMatchObject({
      complete: false,
      errors: [{ code: "partial" }],
    });
  });

  test("look up a tracked pull request with gh pr view", async () => {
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
        merged_at: "2026-12-31T21:15:00.000Z",
        state: "merged",
      },
    ]);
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

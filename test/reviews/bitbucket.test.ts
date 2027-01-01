import { describe, expect, test } from "bun:test";
import { failed, fakeTool, fixture, ok, repoOf, when } from "./support.ts";
import {
  getBitbucket,
  listBitbucket,
  listMineBitbucket,
} from "../../src/reviews/bitbucket.ts";
import { captureIo } from "../support.ts";
import listedPage from "../../fixtures/bkt/pr-list-reviewer.json" with { type: "json" };

const REPO = repoOf("acme/billing-api");
const FULL = "3f1c2a9d4b7e5a6c8d9e0f1a2b3c4d5e6f7a8b9c";
const COMMIT_PATH = "/repositories/acme/billing-api/commit/3f1c2a9d4b7e";

const listed = await fixture("bkt/pr-list-reviewer.json");
const noContext = await fixture("bkt/pr-list-reviewer-no-context.stderr");
const commit = when(
  ["bkt", "api", COMMIT_PATH],
  ok(JSON.stringify({ hash: FULL })),
);

describe("Bitbucket review-requested pull requests (shape derived from bkt source, not captured)", () => {
  test("normalise bkt pr list and resolve the abbreviated head commit", async () => {
    const tool = fakeTool([when(["bkt", "pr", "list"], ok(listed)), commit]);
    const result = await listBitbucket(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result).toMatchObject({
      complete: true,
      errors: [],
      source: "forge:acme/billing-api",
    });
    expect(result.items).toMatchObject([
      {
        author: "Alice Example",
        base_ref: "main",
        ci: "unknown",
        forge: "bitbucket",
        head_sha: FULL,
        is_draft: false,
        mergeable: "unknown",
        my_review: null,
        number: 7,
        repo: REPO,
        review_decision: "pending",
        state: "open",
        title: "Add the invoice PDF renderer",
        unresolved_threads: 0,
        updated_at: "2026-12-31T08:03:10.004Z",
        url: "https://bitbucket.org/acme/billing-api/pull-requests/7",
        work_id: "bitbucket:acme/billing-api/pull-requests/7",
      },
    ]);
    expect(tool.calls[0]).toEqual([
      "bkt",
      "pr",
      "list",
      "--reviewer",
      "--limit",
      "501",
      "--workspace",
      "acme",
      "--repo",
      "billing-api",
      "--json",
    ]);
  });

  test("drop an item whose head commit cannot be resolved to a full SHA", async () => {
    const tool = fakeTool([
      when(["bkt", "pr", "list"], ok(listed)),
      when(["bkt", "api", COMMIT_PATH], failed(1, "404 Not Found")),
    ]);
    const result = await listBitbucket(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result).toMatchObject({
      complete: false,
      items: [],
      errors: [{ code: "schema" }],
    });
  });

  test("report the captured missing-context failure as an authentication error", async () => {
    const tool = fakeTool([when(["bkt", "pr", "list"], failed(1, noContext))]);
    const result = await listBitbucket(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result).toMatchObject({
      complete: false,
      items: [],
      errors: [{ code: "auth" }],
    });
  });

  test("look up a tracked pull request with bkt pr view", async () => {
    const declined = JSON.stringify({
      pull_request: {
        ...listedPage.pull_requests[0],
        closed_on: "2026-12-31T21:10:00.000000+00:00",
        state: "DECLINED",
      },
      repo: "billing-api",
      workspace: "acme",
    });
    const tool = fakeTool([
      when(["bkt", "pr", "view", "7"], ok(declined)),
      commit,
    ]);
    const result = await getBitbucket(
      REPO,
      7,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result.items).toMatchObject([
      {
        ci: "unknown",
        closed_at: "2026-12-31T21:10:00.000Z",
        mergeable: "unknown",
        state: "closed",
        unresolved_threads: 0,
      },
    ]);
  });

  test("lists authored Bitbucket PRs via bkt pr list --mine with safe fallbacks", async () => {
    const tool = fakeTool([when(["bkt", "pr", "list"], ok(listed)), commit]);
    const result = await listMineBitbucket(
      REPO,
      captureIo({ runTool: tool.runTool }),
    );
    expect(result.complete).toBe(true);
    expect(result.items).toMatchObject([
      {
        base_ref: "main",
        mergeable: "unknown",
        number: 7,
        unresolved_threads: 0,
      },
    ]);
    expect(tool.calls[0]).toEqual([
      "bkt",
      "pr",
      "list",
      "--mine",
      "--limit",
      "501",
      "--workspace",
      "acme",
      "--repo",
      "billing-api",
      "--json",
    ]);
  });
});

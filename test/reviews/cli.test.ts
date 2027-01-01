import { describe, expect, test } from "bun:test";
import { failed, fakeTool, fixture, ok, when } from "./support.ts";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import { join } from "node:path";
import { main } from "../../src/reviews/main.ts";
import { tmpdir } from "node:os";

const CONFIG = `
[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true

[repos."acme/billing-api"]
checkout = "~/Code/billing-api"
forge = "bitbucket"
tracker = "github"
public = false
trusted = true
`;

const listed = await fixture("gh/pr-list-review-requested.json");

function configHome(text = CONFIG): string {
  const home = mkdtempSync(join(tmpdir(), "reviews-cli-"));
  mkdirSync(join(home, "herdr-cockpit"));
  writeFileSync(join(home, "herdr-cockpit", "config.toml"), text);
  return home;
}

async function cli(
  argv: readonly string[],
  runTool: RunTool,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const io = captureIo({ env: { XDG_CONFIG_HOME: configHome() }, runTool });
  const code = await main(argv, io);
  return { code, stderr: io.stderr(), stdout: io.stdout() };
}

async function exitOf(
  argv: readonly string[],
  runTool: RunTool,
): Promise<number> {
  const result = await cli(argv, runTool);
  return result.code;
}

const githubThreads = when(
  ["gh", "api", "graphql"],
  ok(
    JSON.stringify({
      data: {
        repository: {
          pr_101: {
            reviewThreads: {
              nodes: [{ isResolved: false }],
              pageInfo: { endCursor: null, hasNextPage: false },
            },
          },
        },
      },
    }),
  ),
);
const github = [
  when(["gh", "api", "user"], ok(JSON.stringify({ login: "fixture-me" }))),
  when(["gh", "pr", "list"], ok(listed)),
  githubThreads,
];
const bitbucketDown = when(
  ["bkt", "pr", "list"],
  failed(1, "Error: no active context; run `bkt context use <name>`\n"),
);

describe("reviews-cli", () => {
  test("lists one repository as a single JSON envelope", async () => {
    const result = await cli(
      ["list", "--repo", "acme/webapp", "--json"],
      fakeTool(github).runTool,
    );
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      complete: true,
      items: [{ mergeable: "unknown", number: 101, unresolved_threads: 1 }],
      source: "forge:acme/webapp",
    });
  });

  test("lists authored PRs with --mine separately from review-requested", async () => {
    const tool = fakeTool(github);
    const result = await cli(
      ["list", "--repo", "acme/webapp", "--mine", "--json"],
      tool.runTool,
    );
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      complete: true,
      items: [{ mergeable: "unknown", number: 101, unresolved_threads: 1 }],
      source: "forge:acme/webapp",
    });
    const listCall = tool.calls.find(
      (call) => call[0] === "gh" && call[1] === "pr" && call[2] === "list",
    );
    expect(listCall).toContain("--author");
    expect(listCall).toContain("@me");
    expect(listCall).not.toContain("review-requested:@me");
  });

  test("keeps the other forges when one is down and exits 4", async () => {
    const result = await cli(
      ["list", "--all", "--json"],
      fakeTool([...github, bitbucketDown]).runTool,
    );
    expect(result.code).toBe(4);
    expect(JSON.parse(result.stdout)).toMatchObject({
      complete: false,
      errors: [{ code: "auth", source: "forge:acme/billing-api" }],
      items: [{ number: 101 }],
      source: "forge:*",
    });
  });

  test("exits 3 when the only source is unreachable", async () => {
    const result = await cli(
      ["list", "--repo", "acme/billing-api", "--json"],
      fakeTool([bitbucketDown]).runTool,
    );
    expect(result.code).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({
      complete: false,
      items: [],
    });
  });

  test("rejects invalid arguments and unknown repositories with exit 2", async () => {
    const tool = fakeTool([]).runTool;
    expect(await exitOf(["list", "--json"], tool)).toBe(2);
    expect(await exitOf(["list", "--all", "--repo", "acme/webapp"], tool)).toBe(
      2,
    );
    expect(
      await exitOf(["get", "--repo", "acme/webapp", "--number", "0"], tool),
    ).toBe(2);
    expect(
      await exitOf(
        ["get", "--repo", "acme/webapp", "--number", "101", "--mine", "--json"],
        tool,
      ),
    ).toBe(2);
    const unknown = await cli(["list", "--repo", "acme/other", "--json"], tool);
    expect(unknown).toMatchObject({ code: 2, stdout: "" });
    expect(unknown.stderr).toContain("acme/other is not configured");
  });

  test("exits 2 when config.toml is invalid", async () => {
    const io = captureIo({
      env: { XDG_CONFIG_HOME: configHome("paused = 'yes'") },
    });
    expect(await main(["list", "--all", "--json"], io)).toBe(2);
    expect(io.stderr()).toContain("config.toml");
  });
});

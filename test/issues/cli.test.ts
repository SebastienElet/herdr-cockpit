import { answering, failed, manyIssues, noTeam, ok } from "./support.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { RunTool } from "../../src/process.ts";
import { captureIo } from "../support.ts";
import githubIssues from "../../fixtures/gh/issue-list-assigned.json" with { type: "json" };
import { join } from "node:path";
import linearIssues from "../../fixtures/linear/issue-mine.json" with { type: "json" };
import { main } from "../../src/issues/main.ts";
import { tmpdir } from "node:os";

interface Run {
  readonly code: number;
  readonly err: string;
  readonly out: string;
}

const CONFIG = `
[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "linear"
linear = { workspace = "acme", team = "REP" }
public = false
trusted = true

[repos."acme/api"]
checkout = "~/Code/api"
forge = "github"
tracker = "github"
public = true
trusted = false
`;

const configHome = mkdtempSync(join(tmpdir(), "issues-cli-"));
mkdirSync(join(configHome, "herdr-cockpit"));
writeFileSync(join(configHome, "herdr-cockpit", "config.toml"), CONFIG);

const run = async (argv: readonly string[], runTool: RunTool): Promise<Run> => {
  const io = captureIo({ env: { XDG_CONFIG_HOME: configHome }, runTool });
  const code = await main(argv, io);
  return { code, err: io.stderr(), out: io.stdout() };
};

const envelopeOf = (result: Run): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(result.out);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`not an envelope: ${result.out}`);
  }
  return { ...parsed };
};

describe("issues-cli", () => {
  test("prints one envelope for one repository", async () => {
    const result = await run(
      ["list", "--repo", "acme/webapp", "--json"],
      answering({ "linear:acme": ok(linearIssues) }),
    );
    const envelope = envelopeOf(result);
    expect(result.code).toBe(0);
    expect(Object.keys(envelope).toSorted()).toEqual([
      "complete",
      "errors",
      "items",
      "observed_at",
      "source",
      "v",
    ]);
    expect(envelope).toMatchObject({
      complete: true,
      source: "tracker:acme/webapp",
    });
    expect(envelope.items).toHaveLength(5);
  });

  test("keeps the other repository published and exits 4 when one source fails", async () => {
    const result = await run(
      ["list", "--all", "--json"],
      answering({
        "gh:acme/api": ok(githubIssues),
        "linear:acme": failed(1, "upstream 502"),
      }),
    );
    const envelope = envelopeOf(result);
    expect(result.code).toBe(4);
    expect(envelope).toMatchObject({ complete: false, source: "tracker:all" });
    expect(envelope.items).toHaveLength(3);
    expect(envelope.errors).toEqual([
      {
        code: "source",
        message: "upstream 502",
        source: "tracker:acme/webapp",
      },
    ]);
  });

  test("exits 3 when every source is down", async () => {
    const result = await run(["list", "--all", "--json"], answering({}));
    expect(result.code).toBe(3);
  });

  test("exits 4 for a partial list alone", async () => {
    const result = await run(
      ["list", "--repo", "acme/api", "--json"],
      answering({ "gh:acme/api": ok(manyIssues(githubIssues[1] ?? {}, 501)) }),
    );
    expect(result.code).toBe(4);
  });

  test("exits 2 when every failure is a configuration error", async () => {
    const result = await run(
      ["list", "--repo", "acme/webapp", "--json"],
      answering({ "linear:acme": failed(2, noTeam) }),
    );
    expect(result.code).toBe(2);
  });

  test("rejects bad usage with exit 2", async () => {
    const usages: readonly (readonly string[])[] = [
      [],
      ["list"],
      ["list", "--all"],
      ["get", "--json"],
      ["list", "--repo", "--json"],
      ["list", "--all", "extra", "--json"],
    ];
    const results = await Promise.all(
      usages.map((argv) => run(argv, answering({}))),
    );
    expect(results.map((result) => result.code)).toEqual(usages.map(() => 2));
  });

  test("rejects an unconfigured repository with exit 2", async () => {
    const result = await run(
      ["list", "--repo", "acme/none", "--json"],
      answering({}),
    );
    expect(result).toEqual({
      code: 2,
      err: "issues-cli: acme/none is not configured\n",
      out: "",
    });
  });

  test("exits 2 with the loader message when config.toml is missing", async () => {
    const io = captureIo({
      env: { XDG_CONFIG_HOME: join(configHome, "absent") },
    });
    const code = await main(["list", "--all", "--json"], io);
    expect(code).toBe(2);
    expect(io.stderr()).toStartWith("config.toml unreadable");
  });
});

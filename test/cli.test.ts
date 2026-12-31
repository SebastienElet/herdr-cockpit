import { describe, expect, test } from "bun:test";
import { captureIo } from "./support.ts";
import packageJson from "../package.json" with { type: "json" };
import { run } from "../src/cli.ts";

describe("herdr-cockpit entry point", () => {
  test("prints the package version", async () => {
    const io = captureIo();
    expect(await run("herdr-cockpit", ["--version"], io)).toBe(0);
    expect(io.stdout()).toBe(`${packageJson.version}\n`);
  });

  test("rejects an unknown tool with exit code 2", async () => {
    const io = captureIo();
    expect(await run("herdr-cockpit", ["nope"], io)).toBe(2);
    expect(io.stderr()).toContain("Usage: herdr-cockpit");
  });

  test("dispatches on the invoked name and on the first argument", async () => {
    const byName = captureIo();
    await run("/opt/homebrew/bin/reviews-cli", ["list"], byName);
    expect(byName.stderr()).toContain("reviews");
    const bySubcommand = captureIo();
    await run("bun", ["issues-cli", "list"], bySubcommand);
    expect(bySubcommand.stderr()).toContain("issues");
  });
});

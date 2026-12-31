import { expect, test } from "bun:test";
import packageJson from "../package.json" with { type: "json" };
import { run } from "../src/cli.ts";

test("prints the package version", () => {
  expect(run(["--version"])).toEqual({ code: 0, out: packageJson.version });
});

test("rejects unknown arguments with exit code 2", () => {
  expect(run(["nope"]).code).toBe(2);
});

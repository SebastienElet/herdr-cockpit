import { describe, expect, test } from "bun:test";
import { parseConfig } from "../src/config.ts";
import { parseRepo } from "../src/contracts.ts";

const fail = (): never => {
  throw new Error("invalid repo");
};

const REPO = `
[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true
`;

describe("config.toml", () => {
  test("applies safe defaults", () => {
    const result = parseConfig(REPO);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.config.paused).toBe(true);
    expect(result.config.max_active).toBe(3);
    const repo = result.config.repos.get(parseRepo("acme/webapp") ?? fail());
    expect(repo).toMatchObject({
      auto_merge: false,
      auto_rebase: false,
      auto_review: false,
      auto_tickets: false,
      max_active: 1,
    });
  });

  test("requires explicit public and trusted per repo", () => {
    const result = parseConfig(REPO.replace("public = false\n", ""));
    expect(result.ok).toBe(false);
  });

  test("requires linear routing exactly for linear trackers", () => {
    const linear = REPO.replace('tracker = "github"', 'tracker = "linear"');
    expect(parseConfig(linear).ok).toBe(false);
    expect(
      parseConfig(`${linear}linear = { workspace = "acme", team = "WEB" }\n`)
        .ok,
    ).toBe(true);
  });

  test("routes a Linear team to a single repo", () => {
    const linear = `${REPO.replace('tracker = "github"', 'tracker = "linear"')}linear = { workspace = "acme", team = "WEB" }\n`;
    expect(parseConfig(linear).ok).toBe(true);
    expect(
      parseConfig(`${linear}${linear.replace("acme/webapp", "acme/other")}`).ok,
    ).toBe(false);
  });

  test("rejects unknown keys and invalid TOML", () => {
    expect(parseConfig("pasued = true").ok).toBe(false);
    expect(parseConfig("paused = ").ok).toBe(false);
  });
});

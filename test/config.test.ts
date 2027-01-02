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

  test("applies safe defaults for optional feedback target settings and validates strictly", () => {
    const defaults = parseConfig(REPO);
    if (!defaults.ok) {
      throw new Error(defaults.error);
    }
    expect(defaults.config.feedback).toEqual({
      cockpit_repo: parseRepo("SebastienElet/herdr-cockpit") ?? fail(),
      harness_repo: null,
      mode: "manual",
    });

    const configured = parseConfig(
      `${REPO}
[feedback]
cockpit_repo = "acme/cockpit"
harness_repo = "acme/dotfiles"
mode = "auto"
`,
    );
    if (!configured.ok) {
      throw new Error(configured.error);
    }
    expect(configured.config.feedback).toEqual({
      cockpit_repo: parseRepo("acme/cockpit") ?? fail(),
      harness_repo: parseRepo("acme/dotfiles") ?? fail(),
      mode: "auto",
    });

    expect(
      parseConfig(`${REPO}\n[feedback]\ncockpit_repo = "not-a-repo"\n`).ok,
    ).toBe(false);
    expect(
      parseConfig(`${REPO}\n[feedback]\nharness_repo = "bad/repo/extra"\n`).ok,
    ).toBe(false);
    expect(parseConfig(`${REPO}\n[feedback]\nmode = "always"\n`).ok).toBe(
      false,
    );
    expect(parseConfig(`${REPO}\n[feedback]\nunknown = "acme/x"\n`).ok).toBe(
      false,
    );
  });
});

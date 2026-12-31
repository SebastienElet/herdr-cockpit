import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { renderPrompt, substitute } from "../../src/prompts/render.ts";
import { join } from "node:path";
import { parseConfig } from "../../src/config.ts";
import { tmpdir } from "node:os";

describe("prompt rendering", () => {
  test("substitutes known variables and refuses unresolved or malformed braces", () => {
    expect(
      substitute("Repo {{repo}} / {{ticket.key}}", {
        repo: "acme/webapp",
        "ticket.key": "#42",
      }),
    ).toEqual({ ok: true, text: "Repo acme/webapp / #42" });

    expect(substitute("Missing {{unknown}} and {{also.missing}}", {})).toEqual({
      error: "unresolved prompt variables: also.missing, unknown",
      ok: false,
    });

    expect(substitute("Broken {{ unclosed", {})).toEqual({
      error: "malformed template braces remain in prompt",
      ok: false,
    });

    const ghExpr = ["$", "{{ github.sha }}"].join("");
    expect(
      substitute("PR: {{pr.title}}", {
        "pr.title": `Fix ${ghExpr} in workflow`,
      }),
    ).toEqual({ ok: true, text: `PR: Fix ${ghExpr} in workflow` });
  });

  test("resolves default file, repo override, inline/file append, and separate entry_skill", () => {
    const base = mkdtempSync(join(tmpdir(), "prompts-"));
    const defaultDir = join(base, "herdr-cockpit", "prompts", "default");
    mkdirSync(defaultDir, { recursive: true });
    writeFileSync(
      join(defaultDir, "ticket.md"),
      "Default ticket {{ticket.key}} for {{repo}}.",
    );
    const overridePath = join(base, "custom-review.md");
    writeFileSync(overridePath, "Custom review #{{pr.number}}.");
    const appendPath = join(base, "extra.md");
    writeFileSync(appendPath, "Run {{check}}.");
    const env = { HOME: base, XDG_CONFIG_HOME: base };

    const withInlineAppend = renderPrompt({
      environment: env,
      kind: "ticket",
      prompts: {
        entry_skill: "/implement",
        ticket_append: "Extra rule for {{repo}}.",
      },
      variables: { repo: "acme/webapp", "ticket.key": "#7" },
    });
    expect(withInlineAppend).toEqual({
      entrySkill: "/implement",
      ok: true,
      prompt:
        "Default ticket #7 for acme/webapp.\n\nExtra rule for acme/webapp.",
      sourcePath: join(defaultDir, "ticket.md"),
    });

    const withOverrideAndFileAppend = renderPrompt({
      environment: env,
      kind: "review",
      prompts: {
        review: overridePath,
        review_append: appendPath,
      },
      variables: { check: "bun test", "pr.number": "12" },
    });
    expect(withOverrideAndFileAppend).toEqual({
      entrySkill: null,
      ok: true,
      prompt: "Custom review #12.\n\nRun bun test.",
      sourcePath: overridePath,
    });

    const missingOverride = renderPrompt({
      environment: env,
      kind: "fix",
      prompts: { fix: join(base, "missing.md") },
      variables: {},
    });
    expect(missingOverride.ok).toBe(false);
  });

  test("config.toml accepts prompts.* and entry_skill while rejecting unknown keys", () => {
    const valid = parseConfig(`
[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true
[repos."acme/webapp".prompts]
entry_skill = "/implement"
ticket_append = "Keep commits atomic."
`);
    expect(valid.ok).toBe(true);

    const invalid = parseConfig(`
[repos."acme/webapp"]
checkout = "~/Code/webapp"
forge = "github"
tracker = "github"
public = false
trusted = true
[repos."acme/webapp".prompts]
unknown_key = "nope"
`);
    expect(invalid.ok).toBe(false);
  });
});

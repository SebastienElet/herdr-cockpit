import {
  BUILTIN_DEFAULTS,
  renderPrompt,
  substitute,
} from "../../src/prompts/render.ts";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

  test("centralized English templates in prompts/default match BUILTIN_DEFAULTS", () => {
    const root = join(import.meta.dir, "..", "..", "prompts", "default");
    for (const kind of ["ticket", "review", "fix"] as const) {
      const disk = readFileSync(join(root, `${kind}.md`), "utf8").trimEnd();
      expect(BUILTIN_DEFAULTS[kind]).toBe(disk);
    }
  });

  test("renders centralized English defaults when user overrides are absent", () => {
    const emptyConfigHome = mkdtempSync(join(tmpdir(), "prompts-empty-"));
    const env = { HOME: emptyConfigHome, XDG_CONFIG_HOME: emptyConfigHome };

    const ticket = renderPrompt({
      environment: env,
      kind: "ticket",
      variables: {
        branch: "issue-70",
        repo: "acme/webapp",
        result_path: "/tmp/run.json",
        "ticket.key": "#70",
        "ticket.title": "Centralize assets",
        "ticket.url": "https://github.com/acme/webapp/issues/70",
      },
    });
    expect(ticket.ok && ticket.prompt).toContain(
      "Implement ticket #70 in acme/webapp",
    );

    const review = renderPrompt({
      environment: env,
      kind: "review",
      variables: {
        "pr.head_sha": "a".repeat(40),
        "pr.number": "12",
        "pr.title": "Add sync",
        "pr.url": "https://github.com/acme/webapp/pull/12",
        repo: "acme/webapp",
        verdict_path: "/tmp/verdict.json",
      },
    });
    expect(review.ok && review.prompt).toContain(
      "Review pull request #12 in acme/webapp",
    );

    const fix = renderPrompt({
      environment: env,
      kind: "fix",
      variables: {
        branch: "feat-x",
        "ci.failing_checks": "fail",
        "fix.reasons": "merge conflict with main",
        "pr.base_ref": "main",
        "pr.head_sha": "b".repeat(40),
        "pr.mergeable": "conflicting",
        "pr.number": "15",
        "pr.review_decision": "changes-needed",
        "pr.title": "Fix thing",
        "pr.unresolved_threads": "2",
        "pr.url": "https://github.com/acme/webapp/pull/15",
        repo: "acme/webapp",
        result_path: "/tmp/fix.json",
      },
    });
    expect(fix.ok && fix.prompt).toContain("CI: fail");
    expect(fix.ok && fix.prompt).toContain("Unresolved threads: 2");
  });
});

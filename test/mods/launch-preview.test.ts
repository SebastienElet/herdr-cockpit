import {
  applyPromptPreviewFallback,
  applyPromptPreviewResult,
  createLaunchDrawer,
  launchConfirmLabel,
  parsePromptPreviewOutput,
  promptPreviewArgs,
  promptPreviewFallbackLabel,
  templateDisplayName,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";

describe("cockpit launch preview drawer model", () => {
  test("creates launch drawer collapsed by default in loading state", () => {
    const drawer = createLaunchDrawer(
      {
        actionKey: "launch:github:acme/webapp/issues/55",
        kind: "ticket",
        repo: "acme/webapp",
        target: { key: "#55", repo: "acme/webapp", title: "Preview prompt" },
        title: "Preview prompt",
        workId: "github:acme/webapp/issues/55",
      },
      "/Users/tester/.config/herdr-cockpit/prompts/default/ticket.md",
    );

    expect(drawer.promptExpanded).toBe(false);
    expect(drawer.previewStatus).toBe("loading");
    expect(drawer.template).toBe("agy");
    expect(drawer.promptPath).toBe(
      "/Users/tester/.config/herdr-cockpit/prompts/default/ticket.md",
    );
    expect(drawer.preview).toBeNull();
  });

  test("formats agent template display names and localized Launch button labels", () => {
    expect(templateDisplayName("agy")).toBe("Agy");
    expect(templateDisplayName("codex")).toBe("Codex");
    expect(templateDisplayName("claude")).toBe("Claude");
    expect(templateDisplayName("custom")).toBe("Custom");

    expect(launchConfirmLabel("agy", false, "en")).toBe("Launch Agy");
    expect(launchConfirmLabel("codex", false, "en")).toBe("Launch Codex");
    expect(launchConfirmLabel("claude", false, "en")).toBe("Launch Claude");
    expect(launchConfirmLabel("codex", true, "en")).toBe("Launching…");
    expect(launchConfirmLabel("", false, "en")).toBe("Launch");

    expect(launchConfirmLabel("agy", false, "fr")).toBe("Lancer Agy");
    expect(launchConfirmLabel("codex", false, "fr")).toBe("Lancer Codex");
    expect(launchConfirmLabel("claude", false, "fr")).toBe("Lancer Claude");
    expect(launchConfirmLabel("codex", true, "fr")).toBe("Lancement…");
    expect(launchConfirmLabel("", false, "fr")).toBe("Lancer");
  });

  test("builds cockpit-tick preview-prompt args and parses engine output", () => {
    expect(
      promptPreviewArgs({
        kind: "ticket",
        workId: "github:acme/webapp/issues/55",
      }),
    ).toEqual([
      "preview-prompt",
      "--kind",
      "ticket",
      "--id",
      "github:acme/webapp/issues/55",
    ]);

    expect(
      promptPreviewArgs({
        branch: "issue-55-2",
        kind: "fix",
        workId: "github:acme/webapp/pull/91",
      }),
    ).toEqual([
      "preview-prompt",
      "--kind",
      "fix",
      "--id",
      "github:acme/webapp/pull/91",
      "--branch",
      "issue-55-2",
    ]);

    const parsed = parsePromptPreviewOutput(
      JSON.stringify({
        branch: "issue-55-2",
        entry_skill: "/implement",
        kind: "ticket",
        previous_merged_pr: {
          number: 80,
          url: "https://github.com/acme/webapp/pull/80",
        },
        prompt: "Final repo prompt with append and merged PR #80.",
        repo: "acme/webapp",
        source_path: "/Users/tester/.config/herdr-cockpit/prompts/webapp.md",
        v: 1,
        work_id: "github:acme/webapp/issues/55",
      }),
    );
    expect(parsed).toEqual({
      branch: "issue-55-2",
      entrySkill: "/implement",
      prompt: "Final repo prompt with append and merged PR #80.",
      sourcePath: "/Users/tester/.config/herdr-cockpit/prompts/webapp.md",
    });

    expect(parsePromptPreviewOutput("")).toBeNull();
    expect(parsePromptPreviewOutput("{broken")).toBeNull();
    expect(
      parsePromptPreviewOutput(JSON.stringify({ prompt: "x", v: 2 })),
    ).toBeNull();
    expect(
      parsePromptPreviewOutput(JSON.stringify({ prompt: "", v: 1 })),
    ).toBeNull();
  });

  test("applies engine preview result or explicit fallback with localized label", () => {
    const initial = createLaunchDrawer(
      {
        actionKey: "launch:github:acme/webapp/issues/55",
        kind: "ticket",
        repo: "acme/webapp",
        target: {
          branch: "issue-55",
          key: "#55",
          repo: "acme/webapp",
          title: "Preview prompt",
          url: "https://github.com/acme/webapp/issues/55",
        },
        title: "Preview prompt",
        workId: "github:acme/webapp/issues/55",
      },
      "/default/ticket.md",
    );

    const ready = applyPromptPreviewResult(initial, {
      branch: "issue-55",
      entrySkill: null,
      prompt: "Repo-specific prompt body",
      sourcePath: "/custom/repo-ticket.md",
    });
    expect(ready.previewStatus).toBe("ready");
    expect(ready.promptPath).toBe("/custom/repo-ticket.md");
    expect(ready.preview).toBe("Repo-specific prompt body");
    expect(ready.promptExpanded).toBe(false);

    const fallback = applyPromptPreviewFallback(
      initial,
      "Default {{ticket.key}} in {{repo}}",
      "gh unavailable",
    );
    expect(fallback.previewStatus).toBe("fallback");
    expect(fallback.preview).toBe("Default #55 in acme/webapp");
    expect(fallback.previewError).toBe("gh unavailable");
    expect(promptPreviewFallbackLabel("en")).toBe(
      "Default prompt, without repository additions",
    );
    expect(promptPreviewFallbackLabel("fr")).toBe(
      "Prompt par défaut, sans les ajouts du dépôt",
    );
  });
});

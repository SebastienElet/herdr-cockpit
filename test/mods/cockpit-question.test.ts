import {
  agentInterventionOptions,
  agentOptionAnswer,
  agentQuestionText,
  buildViewModel,
  interventionBadgeLabel,
  parseState,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { formatInterventionSummary } from "../../mods/cockpit/i18n.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

describe("cockpit agent question display, option buttons, and key-first titles (#56)", () => {
  test("formats key-first titles with reason in en and fr, preserves full multi-line question body, and excludes terminal ID", () => {
    const fullQuestion = [
      "The ticket does not specify whether notification retries keep a fixed delay or back off exponentially.",
      "Please pick the strategy to implement before I write the scheduler:",
      "",
      "1. Keep fixed 30 s delay",
      "2. Use exponential backoff capped at 5 min",
    ].join("\n");

    const item = {
      body: fullQuestion,
      options: [
        {
          key: "1",
          label: "Keep fixed 30 s delay",
          value: "1. Keep fixed 30 s delay",
        },
        {
          key: "2",
          label: "Use exponential backoff capped at 5 min",
          value: "2. Use exponential backoff capped at 5 min",
        },
      ],
      reason: {
        code: "terminal_question",
        terminal_status: "blocked",
        work_key: "PROJ-123",
        work_title: "Fix retry delay",
      },
      terminal_id: "t42",
      title: "PROJ-123 · Agent question — Fix retry delay",
    };

    const en = formatInterventionSummary(item, "en");
    expect(en.title).toBe("PROJ-123 · Agent question — Fix retry delay");
    expect(en.title).not.toContain("t42");
    expect(en.body).toBe(fullQuestion);

    const fr = formatInterventionSummary(item, "fr");
    expect(fr.title).toBe("PROJ-123 · Question de l'agent — Fix retry delay");
    expect(fr.title).not.toContain("t42");
    expect(fr.body).toBe(fullQuestion);

    const noKey = formatInterventionSummary(
      {
        body: "Waiting for input",
        reason: { code: "terminal_blocked", terminal_status: "blocked" },
        terminal_id: "t99",
        title: "Blocked",
      },
      "en",
    );
    expect(noKey.title).toBe("Blocked");
    expect(noKey.title).not.toContain("t99");
  });

  test("projects agent question options, full question text, and key-first title without terminal ID badge in view model", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const fullQuestion = [
      "The ticket does not say whether the retry delay stays fixed.",
      "Should I keep 30 s or switch to exponential backoff capped at 5 min?",
    ].join("\n");
    const withQuestion = {
      ...parsed.state,
      interventions: [
        {
          body: fullQuestion,
          category: "decision",
          delivery: "none",
          fingerprint: "9f2c4e7a1b3d5f60",
          observed_at: "2026-12-31T22:24:30Z",
          options: [
            { key: "A", label: "Keep 30 s", value: "Option A: Keep 30 s" },
            {
              key: "B",
              label: "Use exponential backoff capped at 5 min",
              value: "Option B: Use exponential backoff capped at 5 min",
            },
          ],
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t1n",
          title: "Retry delay: keep 30 s or use exponential backoff?",
        },
      ],
    };

    const vm = buildViewModel(
      withQuestion,
      [{ address: "t1n", state: "live", status: "done" }],
      FIXTURE_NOW_MS,
      {},
      "en",
    );
    const interventions = (vm?.interventions ?? []) as readonly Record<
      string,
      unknown
    >[];
    const [item] = interventions;
    expect(item).toBeDefined();
    expect(item?.canInlineReply).toBe(true);
    expect(item?.title).toBe(
      "#17 · Retry delay: keep 30 s or use exponential backoff?",
    );
    expect(String(item?.title)).not.toContain("t1n");
    expect(interventionBadgeLabel(item)).toBeNull();
    expect(agentQuestionText(item)).toBe(fullQuestion);

    const options = agentInterventionOptions(item);
    expect(options).toEqual([
      { key: "A", label: "Keep 30 s", value: "Option A: Keep 30 s" },
      {
        key: "B",
        label: "Use exponential backoff capped at 5 min",
        value: "Option B: Use exponential backoff capped at 5 min",
      },
    ]);
    expect(agentOptionAnswer(options[0])).toBe("Option A: Keep 30 s");
    expect(agentOptionAnswer(options[1])).toBe(
      "Option B: Use exponential backoff capped at 5 min",
    );
  });
});

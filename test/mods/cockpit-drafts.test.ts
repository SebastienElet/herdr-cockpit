import {
  clearInterventionDraft,
  defaultProductConfirmNote,
  hasInterventionDraft,
  isActiveInterventionFingerprint,
  parseState,
  pruneInterventionDrafts,
  resolveInterventionDraft,
  setInterventionDraft,
  syncInterventionDraft,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);

describe("cockpit UI mod per-request response drafts (#54)", () => {
  test("preserves unsent text for request A when switching to request B and returning to A", () => {
    const openA = resolveInterventionDraft({}, "fp-a", "");
    expect(openA).toEqual({ fromDraft: false, value: "" });

    const editA = syncInterventionDraft({
      baseline: { fp: "fp-a", value: openA.value },
      drafts: {},
      fp: "fp-a",
      value: "Use option 2 and keep the migration additive.",
    });
    expect(editA.baseline).toBeNull();
    expect(hasInterventionDraft(editA.drafts, "fp-a")).toBe(true);

    const openB = resolveInterventionDraft(editA.drafts, "fp-b", "");
    expect(openB).toEqual({ fromDraft: false, value: "" });

    const editB = syncInterventionDraft({
      baseline: { fp: "fp-b", value: openB.value },
      drafts: editA.drafts,
      fp: "fp-b",
      value: "Rebase onto main first.",
    });
    expect(hasInterventionDraft(editB.drafts, "fp-b")).toBe(true);

    expect(resolveInterventionDraft(editB.drafts, "fp-a", "")).toEqual({
      fromDraft: true,
      value: "Use option 2 and keep the migration additive.",
    });
    expect(resolveInterventionDraft(editB.drafts, "fp-b", "")).toEqual({
      fromDraft: true,
      value: "Rebase onto main first.",
    });
  });

  test("preserves exact multiline and trailing whitespace while typing and removes draft when cleared", () => {
    const first = setInterventionDraft({}, "fp-a", "Line 1\nLine 2 ");
    expect(first["fp-a"]).toBe("Line 1\nLine 2 ");
    expect(hasInterventionDraft(first, "fp-a")).toBe(true);

    expect(setInterventionDraft(first, "fp-a", "Line 1\nLine 2 ")).toBe(first);

    const withB = setInterventionDraft(first, "fp-b", "Draft B");
    const clearedA = setInterventionDraft(withB, "fp-a", "   ");
    expect(hasInterventionDraft(clearedA, "fp-a")).toBe(false);
    expect(clearedA).toEqual({ "fp-b": "Draft B" });

    expect(hasInterventionDraft({}, "toString")).toBe(false);
    expect(hasInterventionDraft({}, "constructor")).toBe(false);
  });

  test("does not treat untouched prefill or default product note as a custom draft, but keeps edited notes", () => {
    const productItem = {
      fingerprint: "fp-prod-a",
      origin: "product",
      proposal: null,
    };
    const optionADefault = defaultProductConfirmNote(
      productItem,
      "decide",
      "A",
      "en",
    );
    expect(optionADefault).toBe("Option A selected.");
    expect(resolveInterventionDraft({}, "fp-prod-a", optionADefault)).toEqual({
      fromDraft: false,
      value: optionADefault,
    });

    const untouched = syncInterventionDraft({
      baseline: { fp: "fp-prod-a", value: optionADefault },
      drafts: {},
      fp: "fp-prod-a",
      value: optionADefault,
    });
    expect(untouched.drafts).toEqual({});
    expect(untouched.baseline).toEqual({
      fp: "fp-prod-a",
      value: optionADefault,
    });

    expect(
      resolveInterventionDraft(
        untouched.drafts,
        "fp-prod-a",
        defaultProductConfirmNote(productItem, "defer", null, "en"),
      ),
    ).toEqual({ fromDraft: false, value: "" });

    const edited = syncInterventionDraft({
      baseline: { fp: "fp-prod-a", value: "" },
      drafts: untouched.drafts,
      fp: "fp-prod-a",
      value: "Defer until Q2 milestone",
    });
    expect(edited.baseline).toBeNull();
    expect(
      resolveInterventionDraft(edited.drafts, "fp-prod-a", optionADefault),
    ).toEqual({
      fromDraft: true,
      value: "Defer until Q2 milestone",
    });

    const agentEdited = syncInterventionDraft({
      baseline: { fp: "fp-agent-p", value: "Approve PR" },
      drafts: edited.drafts,
      fp: "fp-agent-p",
      value: "Approve after fixing the typo",
    });
    expect(
      resolveInterventionDraft(agentEdited.drafts, "fp-agent-p", "Approve PR"),
    ).toEqual({
      fromDraft: true,
      value: "Approve after fixing the typo",
    });
  });

  test("clears only the sent item draft on successful send while keeping other items intact", () => {
    const drafts = {
      "fp-a": "Reply A",
      "fp-b": "Reply B",
    };

    const afterSendA = clearInterventionDraft(drafts, "fp-a");
    expect(afterSendA).toEqual({ "fp-b": "Reply B" });
    expect(hasInterventionDraft(afterSendA, "fp-a")).toBe(false);
    expect(hasInterventionDraft(afterSendA, "fp-b")).toBe(true);
    expect(drafts).toEqual({ "fp-a": "Reply A", "fp-b": "Reply B" });

    expect(clearInterventionDraft(afterSendA, "fp-missing")).toBe(afterSendA);
  });

  test("preserves drafts across refreshes while items remain active and prunes them once items disappear or are applied", () => {
    const baseState = parseState(STATE_FIXTURE_TEXT).state;
    const state = {
      ...baseState,
      interventions: [
        {
          body: "Question A",
          category: "human_action",
          delivery: "none",
          fingerprint: "fp-a",
          observed_at: "2026-12-31T22:29:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t1",
          title: "Need input on A",
        },
        {
          body: "Question B",
          category: "human_action",
          delivery: "uncertain",
          fingerprint: "fp-b",
          observed_at: "2026-12-31T22:29:10Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t2",
          title: "Need retry on B",
        },
        {
          body: "Product decision C",
          category: "decision",
          delivery: "none",
          fingerprint: "fp-c",
          observed_at: "2026-12-31T22:29:20Z",
          origin: "product",
          product: { id: "P-1", revision: "rev-1" },
          repo: "acme/webapp",
          terminal_id: null,
          title: "Pick strategy",
        },
        {
          body: "Already applied D",
          category: "human_action",
          delivery: "applied",
          fingerprint: "fp-d",
          observed_at: "2026-12-31T22:29:30Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t4",
          title: "Applied reply",
        },
      ],
    };

    const drafts = {
      "fp-a": "Draft A",
      "fp-b": "Retry draft B",
      "fp-c": "Product note C",
      "fp-d": "Stale applied draft D",
      "fp-gone": "Disappeared item draft",
    };

    expect(pruneInterventionDrafts(null, drafts)).toEqual(drafts);

    const pruned = pruneInterventionDrafts(state, drafts);
    expect(pruned).toEqual({
      "fp-a": "Draft A",
      "fp-b": "Retry draft B",
      "fp-c": "Product note C",
    });

    expect(isActiveInterventionFingerprint(state, "fp-a")).toBe(true);
    expect(isActiveInterventionFingerprint(state, "fp-b")).toBe(true);
    expect(isActiveInterventionFingerprint(state, "fp-c")).toBe(true);
    expect(isActiveInterventionFingerprint(state, "fp-d")).toBe(false);
    expect(isActiveInterventionFingerprint(state, "fp-gone")).toBe(false);
    expect(isActiveInterventionFingerprint(null, "fp-a")).toBe(false);
  });
});

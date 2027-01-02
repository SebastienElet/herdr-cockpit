import {
  UNDO_WINDOW_MS,
  applyPendingStops,
  buildPendingStopEntry,
  buildViewModel,
  formatUndoBannerMessage,
  parseState,
  shouldRestoreOnUndo,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

describe("cockpit UI mod undo window for Stop and Clore (#52)", () => {
  test("creates a 5-second pending stop entry and formats abandoned banner copy", () => {
    const baseState = parseState(STATE_FIXTURE_TEXT).state;
    const state = {
      ...baseState,
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-42",
          sha: null,
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t42",
          updated_at: "2026-12-31T22:10:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/42",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#42",
          priority: "P1",
          repo: "acme/webapp",
          run_id: "run-42",
          state: "ready",
          title: "Undo stop",
          tracker: "github",
          updated_at: "2026-12-31T22:00:00Z",
          url: "https://github.com/acme/webapp/issues/42",
          work_id: "github:acme/webapp/issues/42",
        },
      ],
    };

    expect(UNDO_WINDOW_MS).toBe(5000);

    const stopEntry = buildPendingStopEntry({
      fingerprint: "fp-42",
      id: 1,
      kind: "interrupt",
      nowMs: FIXTURE_NOW_MS,
      state,
      terminalId: "t42",
    });
    expect(stopEntry).toMatchObject({
      expiresAt: FIXTURE_NOW_MS + 5000,
      fingerprint: "fp-42",
      id: 1,
      kind: "interrupt",
      runId: "run-42",
      status: "staging",
      targetLabel: "#42",
      terminalId: "t42",
      workId: "github:acme/webapp/issues/42",
    });
    expect(formatUndoBannerMessage(stopEntry)).toContain("#42");
    expect(formatUndoBannerMessage(stopEntry)).toContain(
      "marqué comme abandonné",
    );
    expect(formatUndoBannerMessage(stopEntry, "en")).toContain(
      "marked as abandoned",
    );

    const untrackedClose = buildPendingStopEntry({
      fingerprint: "fp-unknown",
      id: 2,
      kind: "close",
      nowMs: FIXTURE_NOW_MS,
      state,
      terminalId: "t-untracked",
    });
    expect(untrackedClose.targetLabel).toBeNull();
    expect(formatUndoBannerMessage(untrackedClose)).toContain(
      "marqué comme abandonné",
    );
    expect(formatUndoBannerMessage(untrackedClose, "en")).toContain(
      "marked as abandoned",
    );
  });

  test("optimistically hides stopped/closed interventions, lost runs, and queue items, and restores when cleared or undoing", () => {
    const state = {
      ...parseState(STATE_FIXTURE_TEXT).state,
      interventions: [
        {
          body: "Waiting for decision",
          category: "human_action",
          delivery: "none",
          fingerprint: "fp-42",
          observed_at: "2026-12-31T22:29:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t42",
          title: "Question on #42",
        },
      ],
      queue: [
        {
          kind: "ticket",
          launchable: true,
          pinned: false,
          rank: 1,
          repo: "acme/webapp",
          title: "Undo stop",
          wait_reason: null,
          work_id: "github:acme/webapp/issues/42",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-42",
          sha: null,
          started_at: "2026-12-31T22:00:00Z",
          state: "lost",
          terminal_id: "t42",
          updated_at: "2026-12-31T22:10:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/42",
        },
      ],
    };

    const pending = {
      ...buildPendingStopEntry({
        fingerprint: "fp-42",
        id: 1,
        kind: "close",
        nowMs: FIXTURE_NOW_MS,
        state,
        terminalId: "t42",
      }),
      status: "pending" as const,
    };

    const projected = applyPendingStops(state, [pending]);
    const vmPending = buildViewModel(projected, [], FIXTURE_NOW_MS);
    expect(vmPending).toMatchObject({
      interventions: [],
      lostRuns: [],
      state: { queue: [], runs: [{ run_id: "run-42", state: "abandoned" }] },
    });

    expect(applyPendingStops(state, [{ ...pending, status: "undoing" }])).toBe(
      state,
    );

    const finalizingProjected = applyPendingStops(state, [
      { ...pending, status: "finalizing" },
    ]);
    expect(
      buildViewModel(finalizingProjected, [], FIXTURE_NOW_MS)?.interventions,
    ).toEqual([]);

    const restoredProjected = applyPendingStops(state, []);
    expect(restoredProjected).toBe(state);
    expect(buildViewModel(restoredProjected, [], FIXTURE_NOW_MS)).toMatchObject(
      {
        interventions: [{ fingerprint: "fp-42" }],
        state: { queue: [{ work_id: "github:acme/webapp/issues/42" }] },
      },
    );
  });

  test("only requests engine restore when staging actually changed a tracked run state", () => {
    expect(
      shouldRestoreOnUndo({
        previous_state: "active",
        run_id: "run-1",
        state: "abandoned",
      }),
    ).toBe(true);
    expect(
      shouldRestoreOnUndo({
        previous_state: "lost",
        run_id: "run-1",
        state: "abandoned",
      }),
    ).toBe(true);
    expect(
      shouldRestoreOnUndo({
        previous_state: "abandoned",
        run_id: "run-1",
        state: "abandoned",
      }),
    ).toBe(false);
    expect(
      shouldRestoreOnUndo({
        previous_state: "closed",
        run_id: "run-1",
        state: "closed",
      }),
    ).toBe(false);
    expect(
      shouldRestoreOnUndo({
        previous_state: null,
        run_id: null,
        state: null,
      }),
    ).toBe(false);
    expect(shouldRestoreOnUndo(null)).toBe(false);
  });
});

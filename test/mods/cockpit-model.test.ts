import {
  SOURCE_ICONS,
  STALE_MS,
  applyOptimisticConfig,
  arbitrateBlockReason,
  buildPromptPreview,
  buildViewModel,
  interventionBadgeLabel,
  mergeDeliveryState,
  parseState,
  pickNextFocusTarget,
  pruneFailureInfo,
  resolveQueueLaunch,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "../../src/process.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

describe("cockpit UI mod model and assets", () => {
  test("parses state.json versions and rejects missing or malformed inputs", () => {
    expect(parseState(null)).toEqual({
      error: null,
      kind: "missing",
      state: null,
    });
    expect(parseState("{broken").kind).toBe("invalid");
    expect(parseState(JSON.stringify({ v: 99 })).kind).toBe("invalid");

    const ready = parseState(STATE_FIXTURE_TEXT);
    expect(ready.kind).toBe("ready");
    expect(ready.state?.v).toBe(1);
  });

  test("builds view model with freshness, interventions, queue resolution, and urgency focus", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const live = [
      { address: "t1m", state: "running" },
      { address: "t1n", state: "running" },
    ];
    const freshVm = buildViewModel(parsed.state, live, FIXTURE_NOW_MS);
    expect(freshVm).not.toBeNull();
    expect(freshVm?.stale).toBe(false);
    expect(freshVm?.hcDown).toBe(false);
    expect(pickNextFocusTarget(freshVm)?.tab).toBe("arbitrer");
    expect(arbitrateBlockReason(freshVm, "acme/webapp")).toBeNull();

    const queue = parsed.state?.queue as readonly Record<string, unknown>[];
    const firstEntry = queue[0] ?? {};
    const resolved = resolveQueueLaunch(freshVm, firstEntry);
    expect(resolved.kind).toBe("ticket");
    expect(resolved.blockReason).toBeNull();

    const staleVm = buildViewModel(
      parsed.state,
      live,
      FIXTURE_NOW_MS + STALE_MS + 60_000,
    );
    expect(staleVm?.stale).toBe(true);
    expect(arbitrateBlockReason(staleVm, "acme/webapp")).toContain("obsolète");
  });

  test("applies optimistic config immutably and guards public auto_review", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const base = parsed.state;
    const paused = applyOptimisticConfig(base, { key: "paused", value: true });
    expect(paused?.paused).toBe(true);
    expect(base?.paused).toBe(false);

    const toggled = applyOptimisticConfig(base, {
      key: "repo.acme/webapp.auto_tickets",
      value: true,
    });
    const capacity = (toggled?.capacity ?? {}) as {
      readonly repos?: Readonly<
        Record<string, Readonly<Record<string, unknown>>>
      >;
    };
    expect(capacity.repos?.["acme/webapp"]?.auto_tickets).toBe(true);

    const publicState = structuredClone(base) as {
      capacity: { repos: Record<string, Record<string, unknown>> };
    };
    const webapp = publicState.capacity.repos["acme/webapp"];
    if (webapp !== undefined) {
      webapp.public = true;
    }
    const blocked = applyOptimisticConfig(publicState, {
      key: "repo.acme/webapp.auto_review",
      value: true,
    });
    expect(blocked).toBe(publicState);
  });

  test("preserves monotonic delivery rank and renders prompt previews", () => {
    expect(mergeDeliveryState("none", { state: "sending" })).toBe("sending");
    expect(mergeDeliveryState("applied", { state: "sending" })).toBe("applied");
    expect(mergeDeliveryState("sent", { state: "applied" })).toBe("applied");

    const preview = buildPromptPreview(
      "Implement {{ticket.key}} in {{repo}} on {{branch}}",
      "ticket",
      { branch: "issue-70", key: "#70", repo: "acme/webapp" },
    );
    expect(preview).toBe("Implement #70 in acme/webapp on issue-70");
  });

  test("projects prune failure interventions without hc badge, with full cause and openable folder, and updates arbitrer counter", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const longReason = `fatal: cannot remove worktree due to a locked directory with a detailed explanation ${"extra ".repeat(25)}end`;
    const wtPath = "/Users/tester/.herdr/worktrees/webapp/issue-47";
    const pruneItem = {
      body: `${longReason}\nWorktree : ${wtPath}`,
      category: "human_action",
      delivery: "none",
      fingerprint: "abcdef0123456789abcdef01",
      observed_at: "2026-12-31T22:29:00Z",
      origin: "agent",
      prune_failure: {
        path: wtPath,
        reason: longReason,
      },
      repo: "acme/webapp",
      terminal_id: null,
      title: "Worktree issue-47 — Échec wt prune",
    };
    const withPrune = {
      ...parsed.state,
      interventions: [pruneItem],
      runs: [],
    };
    const vmWith = buildViewModel(withPrune, [], FIXTURE_NOW_MS);
    expect(vmWith).not.toBeNull();
    const interventions = (vmWith?.interventions ?? []) as readonly Record<
      string,
      unknown
    >[];
    expect(interventions).toHaveLength(1);
    expect(pruneFailureInfo(interventions[0])).toEqual({
      path: wtPath,
      reason: longReason,
    });
    expect(interventions[0]?.canOpenFolder).toBe(true);
    expect(interventions[0]?.canInlineReply).toBe(false);
    expect(interventionBadgeLabel(interventions[0])).toBeNull();
    expect(
      interventionBadgeLabel({
        pruneFailure: null,
        terminal_id: "t1n",
      }),
    ).toBe("t1n");
    const countsWith = vmWith?.counts as
      | { readonly arbitrer: number }
      | undefined;
    expect(countsWith?.arbitrer).toBe(1);

    const withoutPrune = {
      ...parsed.state,
      interventions: [],
      runs: [],
    };
    const vmWithout = buildViewModel(withoutPrune, [], FIXTURE_NOW_MS);
    const countsWithout = vmWithout?.counts as
      | { readonly arbitrer: number }
      | undefined;
    expect(countsWithout?.arbitrer).toBe(0);
  });

  test("mod.json, icons, and macOS LaunchAgent plist are present and valid", async () => {
    const manifestPath = join(REPO_ROOT, "mods", "cockpit", "mod.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      readonly title: string;
      readonly palette: readonly unknown[];
    };
    expect(manifest.title).toBe("Cockpit");
    expect(manifest.palette.length).toBeGreaterThan(0);

    for (const relIcon of Object.values(SOURCE_ICONS)) {
      expect(existsSync(join(REPO_ROOT, relIcon))).toBe(true);
    }
    expect(
      existsSync(join(REPO_ROOT, "mods", "cockpit", "icons", "foot-left.svg")),
    ).toBe(true);
    expect(
      existsSync(join(REPO_ROOT, "mods", "cockpit", "icons", "foot-right.svg")),
    ).toBe(true);

    const plistPath = join(
      REPO_ROOT,
      "launchagent",
      "com.sebastienelet.herdr-cockpit.plist",
    );
    const lint = await runTool(["plutil", "-lint", plistPath], {
      timeoutMs: 5000,
    });
    expect(lint.kind).toBe("ok");
  });
});

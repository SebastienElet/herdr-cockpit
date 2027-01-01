import {
  SOURCE_ICONS,
  STALE_MS,
  applyOptimisticConfig,
  arbitrateBlockReason,
  buildPromptPreview,
  buildViewModel,
  describeQueueEntry,
  interventionBadgeLabel,
  isCodexOnlyFix,
  isQueueEntryAutoAllowed,
  mergeDeliveryState,
  parseState,
  pickNextFocusTarget,
  pruneFailureInfo,
  queueEntryKindLabel,
  queueFixHasCodexFindings,
  queueManualReason,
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

function repoCapOf(
  state: Readonly<Record<string, unknown>> | null,
  repo: string,
): Readonly<Record<string, unknown>> | undefined {
  const capacity = state?.capacity as
    | Readonly<{
        repos?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
      }>
    | undefined;
  return capacity?.repos?.[repo];
}

function makeQueueStatusState(): Readonly<Record<string, unknown>> {
  return {
    capacity: {
      active: 0,
      max_active: 5,
      repos: {
        "acme/bb-repo": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: true,
          auto_tickets: false,
          forge: "bitbucket",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "acme/gh-auto": {
          active: 0,
          auto_merge: true,
          auto_rebase: false,
          auto_review: true,
          auto_tickets: true,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "acme/gh-manual": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "acme/gh-rebase": {
          active: 0,
          auto_merge: false,
          auto_rebase: true,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "acme/public-repo": {
          active: 0,
          auto_merge: false,
          auto_rebase: true,
          auto_review: true,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: true,
          trusted: true,
        },
        "acme/untrusted-repo": {
          active: 0,
          auto_merge: false,
          auto_rebase: true,
          auto_review: true,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: false,
        },
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [
      {
        codex_review: "clear",
        forge: "github",
        head_sha: "1111111",
        mergeable: "conflicting",
        number: 10,
        repo: "acme/gh-manual",
        title: "Rebase conflict",
        work_id: "github:acme/gh-manual/pull/10",
      },
      {
        codex_review: "clear",
        forge: "github",
        head_sha: "2222222",
        mergeable: "conflicting",
        number: 11,
        repo: "acme/gh-rebase",
        title: "Auto rebase conflict",
        work_id: "github:acme/gh-rebase/pull/11",
      },
      {
        codex_review: "clear",
        forge: "github",
        head_sha: "3333333",
        mergeable: "conflicting",
        number: 12,
        repo: "acme/untrusted-repo",
        title: "Untrusted conflict",
        work_id: "github:acme/untrusted-repo/pull/12",
      },
      {
        codex_review: "findings",
        forge: "github",
        head_sha: "4444444",
        mergeable: "mergeable",
        number: 13,
        repo: "acme/gh-auto",
        title: "Codex fix auto",
        work_id: "github:acme/gh-auto/pull/13",
      },
      {
        codex_review: "findings",
        forge: "github",
        head_sha: "5555555",
        mergeable: "mergeable",
        number: 14,
        repo: "acme/gh-manual",
        title: "Codex fix manual",
        work_id: "github:acme/gh-manual/pull/14",
      },
      {
        codex_review: "findings",
        forge: "bitbucket",
        head_sha: "6666666",
        mergeable: "mergeable",
        number: 15,
        repo: "acme/bb-repo",
        title: "Codex fix bitbucket",
        work_id: "bitbucket:acme/bb-repo/pull-requests/15",
      },
      {
        codex_review: "findings",
        forge: "github",
        head_sha: "7777777",
        mergeable: "conflicting",
        number: 16,
        repo: "acme/gh-auto",
        title: "Conflict and Codex findings",
        work_id: "github:acme/gh-auto/pull/16",
      },
    ],
    paused: false,
    queue: [],
    reviews: [],
    runs: [],
    sources: { hc: { ok: true }, inbox: { ok: true }, repos: {} },
    tickets: [],
    v: 1,
  };
}

function makeQueueEntry(
  overrides: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    kind: "fix",
    launchable: true,
    rank: 1,
    repo: "acme/gh-manual",
    title: "Queue item",
    wait: null,
    wait_reason: null,
    work_id: "github:acme/gh-manual/pull/10",
    ...overrides,
  };
}

function cloneStateWithRepo(
  base: Readonly<Record<string, unknown>> | null,
  patch: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const next = structuredClone(base) as {
    capacity: { repos: Record<string, Record<string, unknown>> };
  };
  const repo = next.capacity.repos["acme/webapp"];
  if (repo !== undefined) {
    Object.assign(repo, patch);
  }
  return next;
}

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
    expect(arbitrateBlockReason(staleVm, "acme/webapp")).toContain("Stale");
  });

  test("applies optimistic config immutably for paused, auto_tickets, auto_rebase, and auto_merge", () => {
    const base = parseState(STATE_FIXTURE_TEXT).state;
    const paused = applyOptimisticConfig(base, { key: "paused", value: true });
    expect(paused?.paused).toBe(true);
    expect(base?.paused).toBe(false);

    const toggled = applyOptimisticConfig(base, {
      key: "repo.acme/webapp.auto_tickets",
      value: true,
    });
    expect(repoCapOf(toggled, "acme/webapp")?.auto_tickets).toBe(true);

    const rebased = applyOptimisticConfig(base, {
      key: "repo.acme/webapp.auto_rebase",
      value: true,
    });
    expect(repoCapOf(rebased, "acme/webapp")?.auto_rebase).toBe(true);

    const merged = applyOptimisticConfig(base, {
      key: "repo.acme/webapp.auto_merge",
      value: true,
    });
    expect(repoCapOf(merged, "acme/webapp")?.auto_merge).toBe(true);
  });

  test("ignores optimistic config updates on locked auto_review, auto_rebase, and auto_merge toggles", () => {
    const base = parseState(STATE_FIXTURE_TEXT).state;
    const publicState = cloneStateWithRepo(base, { public: true });
    expect(
      applyOptimisticConfig(publicState, {
        key: "repo.acme/webapp.auto_review",
        value: true,
      }),
    ).toBe(publicState);

    const untrustedState = cloneStateWithRepo(base, {
      public: false,
      trusted: false,
    });
    expect(
      applyOptimisticConfig(untrustedState, {
        key: "repo.acme/webapp.auto_review",
        value: true,
      }),
    ).toBe(untrustedState);
    expect(
      applyOptimisticConfig(untrustedState, {
        key: "repo.acme/webapp.auto_rebase",
        value: true,
      }),
    ).toBe(untrustedState);

    const bitbucketState = cloneStateWithRepo(base, { forge: "bitbucket" });
    expect(
      applyOptimisticConfig(bitbucketState, {
        key: "repo.acme/webapp.auto_merge",
        value: true,
      }),
    ).toBe(bitbucketState);
  });

  test("distinguishes conflict fixes from Codex-only fixes in kind labels, auto allowance, and manual reasons", () => {
    const state = makeQueueStatusState();
    const conflictManual = makeQueueEntry({
      repo: "acme/gh-manual",
      work_id: "github:acme/gh-manual/pull/10",
    });
    const conflictAuto = makeQueueEntry({
      repo: "acme/gh-rebase",
      work_id: "github:acme/gh-rebase/pull/11",
    });
    const conflictUntrusted = makeQueueEntry({
      repo: "acme/untrusted-repo",
      work_id: "github:acme/untrusted-repo/pull/12",
    });
    const codexAuto = makeQueueEntry({
      repo: "acme/gh-auto",
      work_id: "github:acme/gh-auto/pull/13",
    });
    const codexManual = makeQueueEntry({
      repo: "acme/gh-manual",
      work_id: "github:acme/gh-manual/pull/14",
    });
    const codexBitbucket = makeQueueEntry({
      repo: "acme/bb-repo",
      work_id: "bitbucket:acme/bb-repo/pull-requests/15",
    });
    const conflictAndCodex = makeQueueEntry({
      repo: "acme/gh-auto",
      work_id: "github:acme/gh-auto/pull/16",
    });

    expect([
      queueFixHasCodexFindings(state, conflictManual),
      queueFixHasCodexFindings(state, codexAuto),
      queueFixHasCodexFindings(state, conflictAndCodex),
      isCodexOnlyFix(state, conflictManual),
      isCodexOnlyFix(state, codexAuto),
      isCodexOnlyFix(state, conflictAndCodex),
    ]).toEqual([false, true, true, false, true, false]);

    expect([
      queueEntryKindLabel(state, conflictManual, "en"),
      queueEntryKindLabel(state, conflictManual, "fr"),
      queueEntryKindLabel(state, codexAuto, "en"),
      queueEntryKindLabel(state, codexAuto, "fr"),
      queueEntryKindLabel(state, conflictAndCodex, "en"),
      queueEntryKindLabel(state, null, "en"),
      queueEntryKindLabel(state, null, "fr"),
    ]).toEqual([
      "Conflict fix",
      "Correction de conflit",
      "Codex fix",
      "Correction Codex",
      "Conflict fix",
      "Item",
      "Élément",
    ]);

    expect([
      isQueueEntryAutoAllowed(state, conflictManual),
      isQueueEntryAutoAllowed(state, conflictAuto),
      isQueueEntryAutoAllowed(state, conflictUntrusted),
      isQueueEntryAutoAllowed(state, codexAuto),
      isQueueEntryAutoAllowed(state, codexManual),
      isQueueEntryAutoAllowed(state, codexBitbucket),
      isQueueEntryAutoAllowed(state, conflictAndCodex),
    ]).toEqual([false, true, false, true, false, false, true]);

    expect([
      queueManualReason(state, conflictManual, "en"),
      queueManualReason(state, conflictUntrusted, "en"),
      queueManualReason(state, conflictUntrusted, "fr"),
      queueManualReason(state, codexManual, "en"),
      queueManualReason(state, codexBitbucket, "en"),
      queueManualReason(state, codexBitbucket, "fr"),
    ]).toEqual([
      "auto-rebase OFF",
      "auto-rebase locked",
      "auto-rebase verrouillé",
      "auto-merge OFF",
      "auto-merge unavailable",
      "auto-merge indisponible",
    ]);
  });

  test("describes queue entries for manual, ready-auto, paused, confirming, waiting, and blocked states in en and fr", () => {
    const state = makeQueueStatusState();
    const vmEn = buildViewModel(state, [], FIXTURE_NOW_MS, {}, "en");
    const vmFr = buildViewModel(state, [], FIXTURE_NOW_MS, {}, "fr");
    const pausedVmEn = buildViewModel(
      { ...state, paused: true },
      [],
      FIXTURE_NOW_MS,
      {},
      "en",
    );

    expect(
      describeQueueEntry(
        vmEn,
        makeQueueEntry({
          repo: "acme/gh-manual",
          work_id: "github:acme/gh-manual/pull/10",
        }),
        { blockReason: null },
        null,
        "en",
      ),
    ).toMatchObject({
      autoReady: false,
      blocked: false,
      blockedAttention: false,
      manualReason: "auto-rebase OFF",
      subtitle: "gh-manual · Conflict fix · Manual",
      tooltip: "Conflict fix · Manual (auto-rebase OFF)",
    });

    expect(
      describeQueueEntry(
        vmFr,
        makeQueueEntry({
          repo: "acme/untrusted-repo",
          work_id: "github:acme/untrusted-repo/pull/12",
        }),
        { blockReason: null },
        null,
        "fr",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "untrusted-repo · Correction de conflit · Manuel",
      tooltip: "Correction de conflit · Manuel (auto-rebase verrouillé)",
    });

    expect(
      describeQueueEntry(
        vmEn,
        makeQueueEntry({
          repo: "acme/gh-auto",
          work_id: "github:acme/gh-auto/pull/13",
        }),
        { blockReason: null },
        null,
        "en",
      ),
    ).toMatchObject({
      autoReady: true,
      subtitle: "gh-auto · Codex fix · Ready (auto)",
      tooltip: "Codex fix · Ready (auto)",
    });

    expect(
      describeQueueEntry(
        vmFr,
        makeQueueEntry({
          repo: "acme/bb-repo",
          work_id: "bitbucket:acme/bb-repo/pull-requests/15",
        }),
        { blockReason: null },
        null,
        "fr",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "bb-repo · Correction Codex · Manuel",
      tooltip: "Correction Codex · Manuel (auto-merge indisponible)",
    });

    expect(
      describeQueueEntry(
        vmEn,
        makeQueueEntry({
          kind: "review",
          repo: "acme/public-repo",
          work_id: "github:acme/public-repo/pull/99",
        }),
        { blockReason: null },
        null,
        "en",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "public-repo · Review · Manual",
      tooltip: "Review · Manual (auto-review locked)",
    });

    const autoTicket = makeQueueEntry({
      kind: "ticket",
      launchable: false,
      repo: "acme/gh-auto",
      wait: { code: "paused" },
      wait_reason: "Paused",
      work_id: "github:acme/gh-auto/issues/1",
    });
    const manualTicket = makeQueueEntry({
      kind: "ticket",
      launchable: false,
      repo: "acme/gh-manual",
      wait: { code: "paused" },
      wait_reason: "Paused",
      work_id: "github:acme/gh-manual/issues/2",
    });

    expect(
      describeQueueEntry(
        pausedVmEn,
        autoTicket,
        { blockReason: null },
        null,
        "en",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "gh-auto · Ticket · Auto paused",
    });
    expect(
      describeQueueEntry(
        pausedVmEn,
        manualTicket,
        { blockReason: null },
        null,
        "en",
      ),
    ).toMatchObject({
      autoReady: false,
      modeLabel: "Manual",
      tooltip: "Ticket · Manual (auto-tickets OFF)",
    });
    expect(
      describeQueueEntry(
        vmEn,
        autoTicket,
        { blockReason: null },
        "cfg:paused",
        "en",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "gh-auto · Ticket · Confirming…",
    });
    expect(
      describeQueueEntry(
        vmFr,
        makeQueueEntry({
          kind: "ticket",
          launchable: false,
          repo: "acme/gh-auto",
          wait: { active: 2, code: "repo_cap_reached", max_active: 2 },
          wait_reason: "Repo cap reached (2/2)",
          work_id: "github:acme/gh-auto/issues/3",
        }),
        { blockReason: null },
        null,
        "fr",
      ),
    ).toMatchObject({
      autoReady: false,
      subtitle: "gh-auto · Ticket · Plafond dépôt atteint (2/2)",
    });
    expect(
      describeQueueEntry(
        vmEn,
        autoTicket,
        { blockAttention: false, blockReason: "Machine cap reached (5/5)" },
        null,
        "en",
      ),
    ).toMatchObject({
      blocked: true,
      blockedAttention: false,
      modeLabel: "Launch disabled: Machine cap reached (5/5)",
    });
    expect(
      describeQueueEntry(
        vmEn,
        autoTicket,
        { blockAttention: true, blockReason: "Open dependency (1)" },
        null,
        "en",
      ),
    ).toMatchObject({
      blocked: true,
      blockedAttention: true,
      modeLabel: "Launch disabled: Open dependency (1)",
    });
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
    ).toBeNull();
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

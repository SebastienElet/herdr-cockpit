import {
  DEFAULT_COCKPIT_FEEDBACK_REPO,
  availableFeedbackTargetRepos,
  buildDirectFeedbackCreateArgs,
  buildFeedbackCreateArgs,
  buildFeedbackDismissArgs,
  buildFeedbackPreview,
  buildFeedbackViewModel,
  createFeedbackDraftFromCandidate,
  createFeedbackDraftFromIntervention,
  feedbackTargetsForDraft,
  formatFeedbackCandidateSentence,
  parseFeedbackCreateOutput,
  resolveConfiguredFeedbackTarget,
  shortHarnessFingerprint,
} from "../../mods/cockpit/feedback-model.js";
import { type Repo, parseRepo, parseSha, workId } from "../../src/contracts.ts";
import { describe, expect, test } from "bun:test";
import { buildViewModel } from "../../mods/cockpit/model.js";
import { formatPublishedFeedback } from "../../src/tick/feedback-sanitize.ts";

const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

function makeState(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    capacity: {
      active: 0,
      max_active: 3,
      repos: {
        "acme/legacy": {
          active: 0,
          auto_review: false,
          auto_tickets: false,
          forge: "bitbucket",
          max_active: 1,
          public: false,
        },
        "acme/webapp": {
          active: 0,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 1,
          public: false,
        },
      },
    },
    errors: [],
    feedback: {
      candidates: [
        {
          cockpit_version: "0.3.2",
          count: 3,
          fingerprint: "111111111111111111111111",
          harness_fingerprint:
            "sha256:a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef",
          last_observed_at: "2026-12-31T22:25:00Z",
          motif: "review_no_verdict",
          reason: "Review run ended without verdict",
          repo: "acme/webapp",
          run_id: "revrun0001",
          suggested_target: "harness",
          title: "Review without verdict (webapp)",
          work_id: "github:acme/webapp/pull/12",
        },
        {
          cockpit_version: "0.3.2",
          count: 1,
          fingerprint: "222222222222222222222222",
          harness_fingerprint:
            "sha256:a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef",
          last_observed_at: "2026-12-31T22:28:00Z",
          motif: "prune_failed",
          reason: "fatal: locked worktree",
          repo: "acme/webapp",
          run_id: null,
          suggested_target: "cockpit",
          title: "prune_failed on #38 (v0.3.2)",
          work_id: "github:acme/webapp/issues/38",
        },
      ],
      cockpit_version: "0.3.2",
      harness_fingerprint:
        "sha256:a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef",
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: "SebastienElet/dotfiles",
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [
      {
        attempt: 1,
        kind: "ticket",
        repo: "acme/webapp",
        run_id: "run420001",
        sha: null,
        started_at: "2026-12-31T22:00:00Z",
        state: "active",
        terminal_id: "t42",
        updated_at: "2026-12-31T22:20:00Z",
        verdict: null,
        work_id: "github:acme/webapp/issues/42",
      },
    ],
    sources: {
      hc: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
    ...overrides,
  };
}

describe("cockpit UI feedback model", () => {
  test("extracts feedback view model with safe defaults and formats short harness fingerprint", () => {
    expect(buildFeedbackViewModel(null)).toEqual({
      candidates: [],
      cockpit_version: null,
      harness_fingerprint: null,
      mode: "manual",
      targets: {
        cockpit_repo: DEFAULT_COCKPIT_FEEDBACK_REPO,
        harness_repo: null,
      },
    });
    expect(shortHarnessFingerprint("sha256:a1b2c3d4e5")).toBe("a1b2c3");
    expect(shortHarnessFingerprint(null)).toBeNull();

    const vm = buildViewModel(makeState(), [], FIXTURE_NOW_MS);
    const feedback = vm?.feedback as {
      readonly candidates: readonly unknown[];
      readonly targets: Readonly<Record<string, unknown>>;
    };
    expect(feedback.candidates).toHaveLength(2);
    expect(feedback.targets).toEqual({
      cockpit_repo: "SebastienElet/herdr-cockpit",
      harness_repo: "SebastienElet/dotfiles",
    });
  });

  test("exposes only Cockpit and Harness targets and never falls back to another target when harness_repo is unconfigured", () => {
    const state = makeState({
      feedback: {
        candidates: [
          {
            cockpit_version: "0.3.2",
            count: 2,
            fingerprint: "333333333333333333333333",
            harness_fingerprint: null,
            last_observed_at: "2026-12-31T22:25:00Z",
            motif: "review_no_verdict",
            reason: "Review without verdict",
            repo: "acme/webapp",
            run_id: "revrun0002",
            suggested_target: "harness",
            title: "Review without verdict (webapp)",
            work_id: "github:acme/webapp/pull/15",
          },
          {
            cockpit_version: "0.3.2",
            count: 1,
            fingerprint: "444444444444444444444444",
            harness_fingerprint: null,
            last_observed_at: "2026-12-31T22:26:00Z",
            motif: "post_pr_fix_cycle",
            reason: "Fix cycle",
            repo: "acme/legacy",
            run_id: "fixrun0003",
            suggested_target: "harness",
            title: "Post-PR fix cycle (legacy)",
            work_id: "bitbucket:acme/legacy/pull-requests/9",
          },
        ],
        cockpit_version: "0.3.2",
        harness_fingerprint: null,
        targets: {
          cockpit_repo: "SebastienElet/herdr-cockpit",
          harness_repo: null,
        },
      },
    });
    const vm = buildViewModel(state, [], FIXTURE_NOW_MS);
    const feedback = buildFeedbackViewModel(state);
    const [ghCandidate, bbCandidate] = feedback.candidates;
    if (ghCandidate === undefined || bbCandidate === undefined) {
      throw new Error("expected two candidates");
    }
    const ghDraft = createFeedbackDraftFromCandidate(ghCandidate, vm);
    expect(ghDraft.target).toBeNull();
    expect(buildFeedbackCreateArgs(ghDraft, "Title", "")).toBeNull();
    expect(
      buildFeedbackPreview(ghDraft, "Title", "", feedback, state),
    ).toBeNull();
    expect(feedbackTargetsForDraft(ghDraft, feedback, state)).toEqual([
      {
        available: true,
        id: "cockpit",
        isPublic: true,
        repo: "SebastienElet/herdr-cockpit",
      },
      { available: false, id: "harness", isPublic: false, repo: null },
    ]);

    const bbDraft = createFeedbackDraftFromCandidate(bbCandidate, vm);
    expect(bbDraft.target).toBeNull();
    expect(feedbackTargetsForDraft(bbDraft, feedback, state)).toEqual([
      {
        available: true,
        id: "cockpit",
        isPublic: true,
        repo: "SebastienElet/herdr-cockpit",
      },
      { available: false, id: "harness", isPublic: false, repo: null },
    ]);
  });

  test("builds intervention feedback draft without leaking ticket title or local paths and matches engine preview exactly", () => {
    const state = makeState();
    const vm = buildViewModel(state, [], FIXTURE_NOW_MS);
    const feedback = buildFeedbackViewModel(state);

    const blockedDraft = createFeedbackDraftFromIntervention(
      {
        body: "Should closed sub-issues count for /Users/me/acme/webapp?",
        category: "human_action",
        fingerprint: "999999999999999999999999",
        origin: "agent",
        reason: { code: "terminal_blocked" },
        repo: "acme/webapp",
        terminal_id: "t42",
        title: "#42 · Secret billing feature — Blocked",
      },
      vm,
    );
    expect(blockedDraft).toMatchObject({
      fingerprint: "999999999999999999999999",
      initialTitle: "Blocked terminal (private repository)",
      key: "int:999999999999999999999999",
      motif: "terminal_blocked",
      repo: "acme/webapp",
      runId: "run420001",
      suggestedTarget: "harness",
      target: "harness",
      workId: "github:acme/webapp/issues/42",
    });
    expect(blockedDraft.initialTitle).not.toContain("Secret billing");
    const preview = buildFeedbackPreview(
      blockedDraft,
      blockedDraft.initialTitle,
      "",
      feedback,
      state,
    );
    expect({
      hasPrivateOrigin: preview?.body.includes("private repository"),
      hasVersion: preview?.body.includes("0.3.2"),
      leaksAcme: preview?.body.includes("acme"),
      leaksWebapp: preview?.body.includes("webapp"),
      targetPublic: preview?.targetPublic,
    }).toEqual({
      hasPrivateOrigin: true,
      hasVersion: true,
      leaksAcme: false,
      leaksWebapp: false,
      targetPublic: true,
    });

    const pruneDraft = createFeedbackDraftFromIntervention(
      {
        body: "fatal: locked worktree\nWorktree: /tmp/wt-38",
        category: "human_action",
        fingerprint: "888888888888888888888888",
        origin: "agent",
        pruneFailure: { path: "/tmp/wt-38", reason: "fatal: locked worktree" },
        reason: { code: "worktree_prune_failed" },
        repo: "acme/webapp",
        terminal_id: null,
        title: "Worktree wt-38 — wt prune failed",
      },
      vm,
    );
    const prunePreview = buildFeedbackPreview(
      pruneDraft,
      pruneDraft.initialTitle,
      "",
      feedback,
      state,
    );
    expect({
      bodyHasFatal: prunePreview?.body.includes("fatal:"),
      bodyHasPath: prunePreview?.body.includes("/tmp/"),
      fingerprint: pruneDraft.fingerprint,
      suggestedTarget: pruneDraft.suggestedTarget,
      target: pruneDraft.target,
      titleHasPath: prunePreview?.title.includes("/tmp/"),
    }).toEqual({
      bodyHasFatal: false,
      bodyHasPath: false,
      fingerprint: "222222222222222222222222",
      suggestedTarget: "cockpit",
      target: "cockpit",
      titleHasPath: false,
    });
  });

  test("UI preview matches engine formatPublishedFeedback bit-for-bit across public, private, and redacted cases", () => {
    const mustRepo = (value: string): Repo => {
      const parsed = parseRepo(value);
      if (parsed === null) {
        throw new Error(`invalid repo: ${value}`);
      }
      return parsed;
    };
    const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const state = makeState({
      capacity: {
        active: 0,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: true,
          },
          "SebastienElet/herdr-cockpit": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: true,
          },
          "acme/private-app": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: false,
          },
        },
      },
      feedback: {
        candidates: [],
        cockpit_version: "0.4.0",
        harness_fingerprint: "sha256:abc123",
        targets: {
          cockpit_repo: "SebastienElet/herdr-cockpit",
          harness_repo: "SebastienElet/dotfiles",
        },
      },
    });
    const feedbackVm = buildFeedbackViewModel(state);

    const privateOriginDraft = {
      cockpitVersion: "0.4.0",
      count: 3,
      fingerprint: "aaaa1111aaaa1111aaaa1111",
      harnessFingerprint: "sha256:abc123",
      initialTitle: "Post-PR fix cycle on ABC-12 (private-app)",
      key: "cand:aaaa1111aaaa1111aaaa1111",
      motif: "post_pr_fix_cycle",
      reason: null,
      repo: "acme/private-app",
      runId: "fixrun0001",
      sha,
      suggestedTarget: "harness" as const,
      target: "harness" as const,
      url: "https://linear.app/acme/issue/ABC-12",
      workId: "linear:ABC-12",
    };
    const uiPrivate = buildFeedbackPreview(
      privateOriginDraft,
      "Post-PR fix cycle on ABC-12 (private-app)",
      "Note without leaks",
      feedbackVm,
      state,
    );
    const enginePrivate = formatPublishedFeedback({
      cockpitVersion: "0.4.0",
      count: 3,
      harnessFingerprint: "sha256:abc123",
      motif: "post_pr_fix_cycle",
      note: "Note without leaks",
      originPublic: false,
      repo: parseRepo("acme/private-app"),
      runId: "fixrun0001",
      sha: parseSha(sha),
      target: "harness",
      targetPublic: true,
      targetRepo: mustRepo("SebastienElet/dotfiles"),
      title: "Post-PR fix cycle on ABC-12 (private-app)",
      url: "https://linear.app/acme/issue/ABC-12",
      workId: workId.linear("ABC-12"),
    });
    expect(uiPrivate).toEqual(enginePrivate);
    const privateCombined =
      `${uiPrivate?.title ?? ""}\n${uiPrivate?.body ?? ""}`.toLowerCase();
    expect([
      privateCombined.includes("acme"),
      privateCombined.includes("private-app"),
      privateCombined.includes("abc-12"),
    ]).toEqual([false, false, false]);

    const sameOwnerDraft = {
      ...privateOriginDraft,
      initialTitle: "Post-PR fix cycle on #1131 (dotfiles)",
      repo: "SebastienElet/dotfiles",
      target: "cockpit" as const,
      url: "https://github.com/SebastienElet/dotfiles/pull/1131",
      workId: "github:SebastienElet/dotfiles/pull/1131",
    };
    const uiPublic = buildFeedbackPreview(
      sameOwnerDraft,
      "Post-PR fix cycle on #1131 (dotfiles)",
      "",
      feedbackVm,
      state,
    );
    const enginePublic = formatPublishedFeedback({
      cockpitVersion: "0.4.0",
      count: 3,
      harnessFingerprint: "sha256:abc123",
      motif: "post_pr_fix_cycle",
      note: "",
      originPublic: true,
      repo: parseRepo("SebastienElet/dotfiles"),
      runId: "fixrun0001",
      sha: parseSha(sha),
      target: "cockpit",
      targetPublic: true,
      targetRepo: mustRepo("SebastienElet/herdr-cockpit"),
      title: "Post-PR fix cycle on #1131 (dotfiles)",
      url: "https://github.com/SebastienElet/dotfiles/pull/1131",
      workId: workId.githubPullRequest(
        mustRepo("SebastienElet/dotfiles"),
        1131,
      ),
    });
    expect(uiPublic).toEqual(enginePublic);
  });

  test("builds CLI args and parses created issue receipt safely", () => {
    const state = makeState();
    const vm = buildViewModel(state, [], FIXTURE_NOW_MS);
    const feedback = buildFeedbackViewModel(state);
    const [candidate] = feedback.candidates;
    if (candidate === undefined) {
      throw new Error("expected candidate");
    }
    const draft = createFeedbackDraftFromCandidate(candidate, vm);

    expect(buildFeedbackCreateArgs(draft, "   ", "")).toBeNull();
    const createArgs = buildFeedbackCreateArgs(
      draft,
      "Edited title",
      "Short note",
    );
    expect(createArgs).toEqual([
      "feedback",
      "create",
      "--target",
      "harness",
      "--title",
      "Edited title",
      "--yes",
      "--note",
      "Short note",
      "--fingerprint",
      "111111111111111111111111",
      "--repo",
      "acme/webapp",
      "--motif",
      "review_no_verdict",
      "--run-id",
      "revrun0001",
      "--work-id",
      "github:acme/webapp/pull/12",
      "--count",
      "3",
    ]);

    expect(buildFeedbackDismissArgs(candidate)).toEqual([
      "feedback",
      "dismiss",
      "--fingerprint",
      "111111111111111111111111",
      "--motif",
      "review_no_verdict",
      "--repo",
      "acme/webapp",
      "--run-id",
      "revrun0001",
      "--work-id",
      "github:acme/webapp/pull/12",
    ]);

    expect(
      parseFeedbackCreateOutput(
        JSON.stringify({
          created: true,
          fingerprint: "111111111111111111111111",
          issue_url: "https://github.com/SebastienElet/dotfiles/issues/99",
          target_repo: "SebastienElet/dotfiles",
          title: "Edited title",
          v: 1,
        }),
      ),
    ).toEqual({
      fingerprint: "111111111111111111111111",
      issueUrl: "https://github.com/SebastienElet/dotfiles/issues/99",
      targetRepo: "SebastienElet/dotfiles",
      title: "Edited title",
    });
    expect(parseFeedbackCreateOutput("not json")).toBeNull();
    expect(
      parseFeedbackCreateOutput(
        JSON.stringify({
          created: true,
          fingerprint: "111111111111111111111111",
          issue_url: "http://example.com/issues/1",
          target_repo: "SebastienElet/dotfiles",
          title: "Bad",
          v: 1,
        }),
      ),
    ).toBeNull();
  });

  test("deduplicates same-cause candidates, formats plain sentences with clickable link and zero technical IDs, and resolves configured vs unconfigured target", () => {
    const sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const state = makeState({
      capacity: {
        active: 0,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: false,
          },
          "acme/legacy": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "bitbucket",
            max_active: 1,
            public: false,
          },
          "acme/webapp": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: false,
          },
        },
      },
      feedback: {
        candidates: [
          {
            cockpit_version: "0.4.0",
            count: 1,
            fingerprint: "aaaa1111aaaa1111aaaa1111",
            harness_fingerprint: "sha256:fcf3950011223344",
            last_observed_at: "2026-12-31T22:10:00Z",
            motif: "post_pr_fix_cycle",
            reason: "1 post-PR fix cycle(s) on #1131",
            repo: "SebastienElet/dotfiles",
            run_id: "run113101",
            sha,
            suggested_target: "harness",
            title: "Post-PR fix cycle on #1131 (dotfiles)",
            url: "https://github.com/SebastienElet/dotfiles/pull/1131",
            work_id: "github:SebastienElet/dotfiles/pull/1131",
          },
          {
            cockpit_version: "0.4.0",
            count: 1,
            fingerprint: "aaaa1111aaaa1111aaaa1112",
            harness_fingerprint: "sha256:fcf3950011223344",
            last_observed_at: "2026-12-31T22:20:00Z",
            motif: "post_pr_fix_cycle",
            reason: "1 post-PR fix cycle(s) on #1131",
            repo: "SebastienElet/dotfiles",
            run_id: "run113102",
            sha,
            suggested_target: "harness",
            title: "Post-PR fix cycle on #1131 (dotfiles)",
            url: "https://github.com/SebastienElet/dotfiles/pull/1131",
            work_id: "github:SebastienElet/dotfiles/pull/1131",
          },
          {
            cockpit_version: "0.4.0",
            count: 1,
            fingerprint: "aaaa1111aaaa1111aaaa1113",
            harness_fingerprint: "sha256:fcf3950011223344",
            last_observed_at: "2026-12-31T22:25:00Z",
            motif: "post_pr_fix_cycle",
            reason: "1 post-PR fix cycle(s) on #1131",
            repo: "SebastienElet/dotfiles",
            run_id: "run113103",
            sha,
            suggested_target: "harness",
            title: "Post-PR fix cycle on #1131 (dotfiles)",
            url: "https://github.com/SebastienElet/dotfiles/pull/1131",
            work_id: "github:SebastienElet/dotfiles/pull/1131",
          },
        ],
        cockpit_version: "0.4.0",
        harness_fingerprint: "sha256:fcf3950011223344",
        mode: "manual",
        targets: {
          cockpit_repo: "SebastienElet/herdr-cockpit",
          harness_repo: null,
        },
      },
    });

    const feedback = buildFeedbackViewModel(state);
    const [deduped] = feedback.candidates;
    const frSentence = formatFeedbackCandidateSentence(deduped, state, "fr");
    const enSentence = formatFeedbackCandidateSentence(deduped, state, "en");
    expect({
      candidatesCount: feedback.candidates.length,
      count: deduped?.count,
      enFull: enSentence.fullText,
      frFull: frSentence.fullText,
      linkLabel: frSentence.linkLabel,
      linkUrl: frSentence.linkUrl,
      mode: feedback.mode,
    }).toEqual({
      candidatesCount: 1,
      count: 3,
      enFull:
        "After PR dotfiles#1131, the agent had to rerun CI fixes 3 times.",
      frFull:
        "Après la PR dotfiles#1131, l’agent a dû relancer des corrections de CI 3 fois.",
      linkLabel: "dotfiles#1131",
      linkUrl: "https://github.com/SebastienElet/dotfiles/pull/1131",
      mode: "manual",
    });
    expect([
      frSentence.fullText.includes("fcf395"),
      frSentence.fullText.includes("run113103"),
      frSentence.fullText.includes(sha),
    ]).toEqual([false, false, false]);

    expect(resolveConfiguredFeedbackTarget(deduped, feedback)).toBeNull();
    expect(availableFeedbackTargetRepos(deduped, feedback, state)).toEqual([
      "SebastienElet/dotfiles",
      "acme/webapp",
      "SebastienElet/herdr-cockpit",
    ]);

    const configuredFeedback = {
      ...feedback,
      targets: { ...feedback.targets, harness_repo: "SebastienElet/dotfiles" },
    };
    expect(
      resolveConfiguredFeedbackTarget(deduped, configuredFeedback),
    ).toEqual({
      repo: "SebastienElet/dotfiles",
      target: "harness",
    });

    const args = buildDirectFeedbackCreateArgs(deduped, "harness") ?? [];
    expect([
      args.includes("--sha"),
      args.includes(sha),
      args.includes("--url"),
      args.includes("https://github.com/SebastienElet/dotfiles/pull/1131"),
      args.includes("--count"),
      args.includes("3"),
    ]).toEqual([true, true, true, true, true, true]);
  });
});

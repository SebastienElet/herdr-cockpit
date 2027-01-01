export const DEFAULT_COCKPIT_FEEDBACK_REPO = "SebastienElet/herdr-cockpit";

const COCKPIT_MOTIFS = new Set([
  "prune_failed",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
  "source_error",
]);

const REASON_TO_MOTIF = {
  fix_no_push: "fix_no_push",
  launch_uncertain: "launch_uncertain",
  product_decision: "intervention_recurring",
  review_no_verdict: "review_no_verdict",
  run_blocked: "run_blocked",
  run_no_change: "run_no_change",
  run_no_pr: "run_no_pr",
  terminal_auth: "terminal_auth",
  terminal_blocked: "terminal_blocked",
  terminal_close_failed: "terminal_close_failed",
  terminal_error: "terminal_error",
  terminal_not_found: "terminal_not_found",
  terminal_status: "terminal_status",
  terminal_trust: "terminal_trust",
  worktree_prune_failed: "prune_failed",
};

function cleanOneLine(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function shortHarnessFingerprint(fingerprint) {
  if (typeof fingerprint !== "string" || fingerprint.length === 0) return null;
  const hex = fingerprint.startsWith("sha256:")
    ? fingerprint.slice("sha256:".length)
    : fingerprint;
  const trimmed = hex.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 6) : null;
}

export function buildFeedbackViewModel(state) {
  const raw = state?.feedback;
  const targets = {
    cockpit_repo:
      typeof raw?.targets?.cockpit_repo === "string" &&
      raw.targets.cockpit_repo.length > 0
        ? raw.targets.cockpit_repo
        : DEFAULT_COCKPIT_FEEDBACK_REPO,
    harness_repo:
      typeof raw?.targets?.harness_repo === "string" &&
      raw.targets.harness_repo.length > 0
        ? raw.targets.harness_repo
        : null,
  };
  const candidates = Array.isArray(raw?.candidates)
    ? raw.candidates.filter(
        (item) =>
          item &&
          typeof item === "object" &&
          typeof item.fingerprint === "string" &&
          typeof item.title === "string",
      )
    : [];
  return {
    candidates,
    cockpit_version:
      typeof raw?.cockpit_version === "string" && raw.cockpit_version.length > 0
        ? raw.cockpit_version
        : null,
    harness_fingerprint:
      typeof raw?.harness_fingerprint === "string" &&
      raw.harness_fingerprint.length > 0
        ? raw.harness_fingerprint
        : null,
    targets,
  };
}

function repoForgeFor(state, repo) {
  if (!repo || !state) return null;
  const cap = state.capacity?.repos?.[repo];
  if (typeof cap?.forge === "string") return cap.forge;
  const pr =
    (state.reviews ?? []).find((item) => item.repo === repo) ??
    (state.my_pull_requests ?? []).find((item) => item.repo === repo);
  return typeof pr?.forge === "string" ? pr.forge : null;
}

export function feedbackTargetsForDraft(draft, feedbackVm, state) {
  const targets = feedbackVm?.targets ?? {
    cockpit_repo: DEFAULT_COCKPIT_FEEDBACK_REPO,
    harness_repo: null,
  };
  const repo =
    typeof draft?.repo === "string" && draft.repo.length > 0
      ? draft.repo
      : null;
  const forge = repoForgeFor(state, repo);
  return [
    {
      available: true,
      id: "cockpit",
      repo: targets.cockpit_repo,
    },
    {
      available: Boolean(targets.harness_repo),
      id: "harness",
      repo: targets.harness_repo,
    },
    {
      available: Boolean(repo) && forge !== "bitbucket",
      id: "current_repo",
      repo,
    },
  ];
}

export function resolveInitialFeedbackTarget(
  suggestedTarget,
  draft,
  feedbackVm,
  state,
) {
  const options = feedbackTargetsForDraft(draft, feedbackVm, state);
  const preferred = options.find(
    (option) => option.id === suggestedTarget && option.available,
  );
  if (preferred) return preferred.id;
  if (suggestedTarget === "harness") {
    const currentRepo = options.find(
      (option) => option.id === "current_repo" && option.available,
    );
    if (currentRepo) return currentRepo.id;
  }
  return "cockpit";
}

export function createFeedbackDraftFromCandidate(candidate, vm) {
  const feedbackVm = vm?.feedback ?? buildFeedbackViewModel(vm?.state);
  const suggestedTarget =
    candidate?.suggested_target === "cockpit" ? "cockpit" : "harness";
  const repo = candidate?.repo ?? null;
  const target = resolveInitialFeedbackTarget(
    suggestedTarget,
    { repo },
    feedbackVm,
    vm?.state,
  );
  return {
    cockpitVersion:
      candidate?.cockpit_version ?? feedbackVm.cockpit_version ?? null,
    count:
      typeof candidate?.count === "number" && candidate.count >= 1
        ? candidate.count
        : 1,
    fingerprint: candidate.fingerprint,
    harnessFingerprint:
      candidate?.harness_fingerprint ?? feedbackVm.harness_fingerprint ?? null,
    initialTitle: cleanOneLine(candidate.title),
    key: `cand:${candidate.fingerprint}`,
    motif: candidate?.motif ?? "intervention_recurring",
    reason: cleanOneLine(candidate?.reason) || null,
    repo,
    runId: candidate?.run_id ?? null,
    suggestedTarget,
    target,
    workId: candidate?.work_id ?? null,
  };
}

function findMatchingCandidate(candidates, criteria) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  if (criteria.motif === "prune_failed") {
    const cleanReason = cleanOneLine(criteria.reason);
    const pruneMatch = candidates.find(
      (cand) =>
        cand.motif === "prune_failed" &&
        cand.repo === criteria.repo &&
        (cleanReason.length === 0 || cleanOneLine(cand.reason) === cleanReason),
    );
    if (pruneMatch) return pruneMatch;
  }
  if (criteria.runId) {
    const runMatch = candidates.find(
      (cand) => cand.motif === criteria.motif && cand.run_id === criteria.runId,
    );
    if (runMatch) return runMatch;
  }
  return (
    candidates.find(
      (cand) => cand.motif === criteria.motif && cand.repo === criteria.repo,
    ) ?? null
  );
}

export function createFeedbackDraftFromIntervention(item, vm) {
  const feedbackVm = vm?.feedback ?? buildFeedbackViewModel(vm?.state);
  const reasonCode = item?.pruneFailure
    ? "worktree_prune_failed"
    : item?.reason?.code;
  const motif = REASON_TO_MOTIF[reasonCode] ?? "intervention_recurring";
  const suggestedTarget = COCKPIT_MOTIFS.has(motif) ? "cockpit" : "harness";
  const runs = Array.isArray(vm?.state?.runs) ? vm.state.runs : [];
  const matchedRun = item?.terminal_id
    ? (runs.find((run) => run.terminal_id === item.terminal_id) ?? null)
    : null;
  const repo = item?.repo ?? matchedRun?.repo ?? null;
  const reason = cleanOneLine(
    item?.pruneFailure?.reason ?? item?.body ?? item?.title ?? "",
  );
  const matchedCandidate = findMatchingCandidate(feedbackVm.candidates, {
    motif,
    reason,
    repo,
    runId: matchedRun?.run_id ?? null,
  });
  const target = resolveInitialFeedbackTarget(
    suggestedTarget,
    { repo },
    feedbackVm,
    vm?.state,
  );
  const version = feedbackVm.cockpit_version;
  const baseTitle = cleanOneLine(matchedCandidate?.title ?? item?.title ?? "");
  const initialTitle = matchedCandidate?.title
    ? baseTitle
    : suggestedTarget === "cockpit" && version && !baseTitle.includes(version)
      ? `${baseTitle} (v${version})`
      : baseTitle;
  return {
    cockpitVersion: version,
    count: matchedCandidate?.count ?? 1,
    fingerprint: matchedCandidate?.fingerprint ?? item.fingerprint,
    harnessFingerprint:
      matchedCandidate?.harness_fingerprint ??
      feedbackVm.harness_fingerprint ??
      null,
    initialTitle,
    key: `int:${item.fingerprint}`,
    motif,
    reason: reason || null,
    repo,
    runId: matchedRun?.run_id ?? matchedCandidate?.run_id ?? null,
    suggestedTarget,
    target,
    workId: matchedRun?.work_id ?? matchedCandidate?.work_id ?? null,
  };
}

export function buildFeedbackCreateArgs(draft, title, note = "") {
  const cleanTitle = cleanOneLine(title);
  if (!draft || !draft.target || cleanTitle.length === 0) return null;
  const args = [
    "feedback",
    "create",
    "--target",
    draft.target,
    "--title",
    cleanTitle,
  ];
  const trimmedNote = String(note ?? "").trim();
  if (trimmedNote.length > 0) {
    args.push("--note", trimmedNote);
  }
  if (draft.fingerprint) {
    args.push("--fingerprint", draft.fingerprint);
  }
  if (draft.repo) {
    args.push("--repo", draft.repo);
  }
  if (draft.motif) {
    args.push("--motif", draft.motif);
  }
  if (draft.reason) {
    args.push("--reason", draft.reason);
  }
  if (draft.runId) {
    args.push("--run-id", draft.runId);
  }
  if (draft.workId) {
    args.push("--work-id", draft.workId);
  }
  if (typeof draft.count === "number" && draft.count > 1) {
    args.push("--count", String(draft.count));
  }
  return args;
}

export function buildFeedbackDismissArgs(candidate) {
  if (!candidate?.fingerprint) return null;
  const args = ["feedback", "dismiss", "--fingerprint", candidate.fingerprint];
  if (candidate.motif) {
    args.push("--motif", candidate.motif);
  }
  if (candidate.repo) {
    args.push("--repo", candidate.repo);
  }
  if (candidate.run_id) {
    args.push("--run-id", candidate.run_id);
  }
  if (candidate.work_id) {
    args.push("--work-id", candidate.work_id);
  }
  return args;
}

export function parseFeedbackCreateOutput(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) return null;
  try {
    const data = JSON.parse(stdout);
    if (
      !data ||
      typeof data !== "object" ||
      data.v !== 1 ||
      data.created !== true ||
      typeof data.issue_url !== "string" ||
      !data.issue_url.startsWith("https://") ||
      typeof data.target_repo !== "string" ||
      data.target_repo.length === 0
    ) {
      return null;
    }
    return {
      fingerprint: typeof data.fingerprint === "string" ? data.fingerprint : "",
      issueUrl: data.issue_url,
      targetRepo: data.target_repo,
      title: typeof data.title === "string" ? data.title : "",
    };
  } catch {
    return null;
  }
}

export function formatFeedbackAutoAttachedSummary(draft) {
  if (!draft) return "";
  const shortHarness = shortHarnessFingerprint(draft.harnessFingerprint);
  const parts = [
    draft.cockpitVersion ? `v${draft.cockpitVersion}` : null,
    shortHarness ? `harness ${shortHarness}` : null,
    draft.runId ? `run ${draft.runId}` : null,
    draft.workId ?? null,
    draft.motif ?? null,
  ].filter(Boolean);
  return parts.join(" · ");
}

import { DEFAULT_LOCALE, formatFeedbackSentenceParts } from "./i18n.js";

export const DEFAULT_COCKPIT_FEEDBACK_REPO = "SebastienElet/herdr-cockpit";

const GITHUB_WORK_RE = /^github:([^/]+\/[^/]+)\/(issues|pull)\/([1-9][0-9]*)$/;
const BITBUCKET_WORK_RE =
  /^bitbucket:([^/]+\/[^/]+)\/pull-requests\/([1-9][0-9]*)$/;
const PREVIEW_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const UNIQUE_FINGERPRINT_MOTIFS = new Set(["prune_failed", "source_error"]);

const COCKPIT_MOTIFS = new Set([
  "prune_failed",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
  "source_error",
]);

const MOTIF_LABELS = {
  fix_no_push: "Fix run without push",
  intervention_recurring: "Recurring intervention",
  launch_uncertain: "Uncertain launch",
  post_pr_fix_cycle: "Post-PR fix cycle",
  prune_failed: "Worktree prune failed",
  review_no_verdict: "Review without verdict",
  run_blocked: "Blocked run",
  run_no_change: "Run without changes",
  run_no_pr: "Run without PR",
  source_error: "Repeated source error",
  terminal_auth: "Terminal auth required",
  terminal_blocked: "Blocked terminal",
  terminal_close_failed: "Terminal close failed",
  terminal_error: "Terminal error",
  terminal_not_found: "Lost terminal",
  terminal_status: "Terminal attention required",
  terminal_trust: "Terminal trust prompt",
};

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

function isTargetRepoPublic(repo, state) {
  if (typeof repo !== "string" || repo.length === 0) return true;
  const cap = state?.capacity?.repos?.[repo];
  return typeof cap?.public === "boolean" ? cap.public : true;
}

export function shortHarnessFingerprint(fingerprint) {
  if (typeof fingerprint !== "string" || fingerprint.length === 0) return null;
  const hex = fingerprint.startsWith("sha256:")
    ? fingerprint.slice("sha256:".length)
    : fingerprint;
  const trimmed = hex.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 6) : null;
}

function shortRepoLabel(repo) {
  if (typeof repo !== "string" || repo.length === 0) return "";
  const slash = repo.indexOf("/");
  return slash === -1 ? repo : repo.slice(slash + 1);
}

function feedbackCauseKey(candidate) {
  if (UNIQUE_FINGERPRINT_MOTIFS.has(candidate.motif)) {
    return `fp:${candidate.fingerprint}`;
  }
  return `${candidate.motif ?? "intervention_recurring"}|${candidate.repo ?? ""}|${candidate.work_id ?? ""}`;
}

function deduplicateFeedbackCandidates(rawCandidates) {
  const byCause = new Map();
  for (const item of rawCandidates) {
    const key = feedbackCauseKey(item);
    const count =
      typeof item.count === "number" && item.count >= 1 ? item.count : 1;
    const prev = byCause.get(key);
    if (!prev) {
      byCause.set(key, {
        ...item,
        count,
        mergedFingerprints: [item.fingerprint],
      });
      continue;
    }
    const isNewer =
      String(item.last_observed_at ?? "") > String(prev.last_observed_at ?? "");
    const base = isNewer ? item : prev;
    const fingerprints = prev.mergedFingerprints.includes(item.fingerprint)
      ? prev.mergedFingerprints
      : [...prev.mergedFingerprints, item.fingerprint];
    byCause.set(key, {
      ...base,
      count: prev.count + count,
      mergedFingerprints: fingerprints,
    });
  }
  return [...byCause.values()];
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
  const validCandidates = Array.isArray(raw?.candidates)
    ? raw.candidates.filter(
        (item) =>
          item &&
          typeof item === "object" &&
          typeof item.fingerprint === "string" &&
          typeof item.title === "string",
      )
    : [];
  const candidates = deduplicateFeedbackCandidates(validCandidates);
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
    mode: raw?.mode === "auto" ? "auto" : "manual",
    targets,
  };
}

function lookupStateWorkUrl(state, workId) {
  if (!state || typeof workId !== "string" || workId.length === 0) return null;
  for (const list of [state.tickets, state.reviews, state.my_pull_requests]) {
    if (!Array.isArray(list)) continue;
    const match = list.find(
      (entry) =>
        entry &&
        entry.work_id === workId &&
        typeof entry.url === "string" &&
        entry.url.startsWith("https://"),
    );
    if (match) return match.url;
  }
  return null;
}

export function candidateLinkInfo(candidate, state) {
  const workId =
    typeof candidate?.work_id === "string" ? candidate.work_id : "";
  const repo = typeof candidate?.repo === "string" ? candidate.repo : "";
  const explicitUrl =
    typeof candidate?.url === "string" && candidate.url.startsWith("https://")
      ? candidate.url
      : null;

  const gh = GITHUB_WORK_RE.exec(workId);
  if (gh) {
    const [, workRepo, kind, num] = gh;
    return {
      isPr: kind === "pull",
      label: `${shortRepoLabel(workRepo)}#${num}`,
      url: explicitUrl ?? `https://github.com/${workRepo}/${kind}/${num}`,
    };
  }
  const bb = BITBUCKET_WORK_RE.exec(workId);
  if (bb) {
    const [, workRepo, num] = bb;
    return {
      isPr: true,
      label: `${shortRepoLabel(workRepo)}#${num}`,
      url:
        explicitUrl ?? `https://bitbucket.org/${workRepo}/pull-requests/${num}`,
    };
  }
  if (workId.startsWith("linear:")) {
    const key = workId.slice("linear:".length);
    return {
      isPr: false,
      label: key,
      url: explicitUrl ?? lookupStateWorkUrl(state, workId),
    };
  }
  if (repo.length > 0) {
    const forge = repoForgeFor(state, repo);
    const host = forge === "bitbucket" ? "bitbucket.org" : "github.com";
    return {
      isPr: false,
      label: shortRepoLabel(repo),
      url: explicitUrl ?? `https://${host}/${repo}`,
    };
  }
  return {
    isPr: false,
    label: "",
    url: explicitUrl,
  };
}

export function formatFeedbackCandidateSentence(
  candidate,
  state,
  locale = DEFAULT_LOCALE,
) {
  const link = candidateLinkInfo(candidate, state);
  const count =
    typeof candidate?.count === "number" && candidate.count >= 1
      ? candidate.count
      : 1;
  const parts = formatFeedbackSentenceParts(
    candidate?.motif,
    { count, isPr: link.isPr, ref: link.label },
    locale,
  );
  return {
    ...parts,
    linkUrl: link.url,
  };
}

export function resolveConfiguredFeedbackTarget(candidate, feedbackVm) {
  const targets = feedbackVm?.targets ?? {
    cockpit_repo: DEFAULT_COCKPIT_FEEDBACK_REPO,
    harness_repo: null,
  };
  const suggested =
    candidate?.suggested_target === "cockpit" ? "cockpit" : "harness";
  if (suggested === "cockpit") {
    if (
      typeof targets.cockpit_repo === "string" &&
      targets.cockpit_repo.length > 0
    ) {
      return { repo: targets.cockpit_repo, target: "cockpit" };
    }
    return null;
  }
  if (
    typeof targets.harness_repo === "string" &&
    targets.harness_repo.length > 0
  ) {
    return { repo: targets.harness_repo, target: "harness" };
  }
  return null;
}

export function availableFeedbackTargetRepos(candidate, feedbackVm, state) {
  const repos = [];
  const addIfGithub = (repo, forge = null) => {
    if (typeof repo !== "string" || repo.length === 0) return;
    if (forge === "bitbucket") return;
    if (!repos.includes(repo)) repos.push(repo);
  };
  if (candidate?.repo) {
    addIfGithub(candidate.repo, repoForgeFor(state, candidate.repo));
  }
  for (const [repo, cap] of Object.entries(state?.capacity?.repos ?? {})) {
    addIfGithub(repo, typeof cap?.forge === "string" ? cap.forge : null);
  }
  const cockpitRepo =
    feedbackVm?.targets?.cockpit_repo ?? DEFAULT_COCKPIT_FEEDBACK_REPO;
  addIfGithub(cockpitRepo, "github");
  return repos;
}

export function buildDirectFeedbackCreateArgs(candidate, target) {
  if (!candidate || (target !== "cockpit" && target !== "harness")) return null;
  const title = cleanOneLine(candidate.title);
  if (title.length === 0) return null;
  const draft = {
    count:
      typeof candidate.count === "number" && candidate.count >= 1
        ? candidate.count
        : 1,
    fingerprint: candidate.fingerprint,
    motif: candidate.motif ?? null,
    repo: candidate.repo ?? null,
    runId: candidate.run_id ?? null,
    sha: candidate.sha ?? null,
    target,
    url: candidate.url ?? null,
    workId: candidate.work_id ?? null,
  };
  return buildFeedbackCreateArgs(draft, title, "");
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

export function feedbackTargetsForDraft(_draft, feedbackVm, state) {
  const targets = feedbackVm?.targets ?? {
    cockpit_repo: DEFAULT_COCKPIT_FEEDBACK_REPO,
    harness_repo: null,
  };
  const harnessRepo =
    typeof targets.harness_repo === "string" && targets.harness_repo.length > 0
      ? targets.harness_repo
      : null;
  return [
    {
      available: true,
      id: "cockpit",
      isPublic: isTargetRepoPublic(targets.cockpit_repo, state),
      repo: targets.cockpit_repo,
    },
    {
      available: Boolean(harnessRepo),
      id: "harness",
      isPublic: harnessRepo ? isTargetRepoPublic(harnessRepo, state) : false,
      repo: harnessRepo,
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
  return preferred ? preferred.id : null;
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
    reason: null,
    repo,
    runId: candidate?.run_id ?? null,
    sha: candidate?.sha ?? null,
    suggestedTarget,
    target,
    url: candidate?.url ?? null,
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
  const localMatchReason = cleanOneLine(
    item?.pruneFailure?.reason ?? item?.body ?? item?.title ?? "",
  );
  const matchedCandidate = findMatchingCandidate(feedbackVm.candidates, {
    motif,
    reason: localMatchReason,
    repo,
    runId: matchedRun?.run_id ?? null,
  });
  const target = resolveInitialFeedbackTarget(
    suggestedTarget,
    { repo },
    feedbackVm,
    vm?.state,
  );
  const motifTitle = MOTIF_LABELS[motif] ?? "Feedback";
  const initialTitle = matchedCandidate?.title
    ? cleanOneLine(matchedCandidate.title)
    : motifTitle;
  return {
    cockpitVersion: feedbackVm.cockpit_version,
    count: matchedCandidate?.count ?? 1,
    fingerprint: matchedCandidate?.fingerprint ?? item.fingerprint,
    harnessFingerprint:
      matchedCandidate?.harness_fingerprint ??
      feedbackVm.harness_fingerprint ??
      null,
    initialTitle,
    key: `int:${item.fingerprint}`,
    motif,
    reason: null,
    repo,
    runId: matchedRun?.run_id ?? matchedCandidate?.run_id ?? null,
    sha: matchedRun?.sha ?? matchedCandidate?.sha ?? null,
    suggestedTarget,
    target,
    url: matchedCandidate?.url ?? null,
    workId: matchedRun?.work_id ?? matchedCandidate?.work_id ?? null,
  };
}

export function feedbackPreviewInputKey(draft, title, note = "") {
  if (!draft) return "";
  return JSON.stringify([
    draft.key ?? draft.fingerprint ?? "",
    draft.target ?? null,
    cleanOneLine(title),
    String(note ?? "").trim(),
  ]);
}

function buildFeedbackCommandArgs(subverb, draft, title, note, extraFlags) {
  const cleanTitle = cleanOneLine(title);
  if (
    !draft ||
    (draft.target !== "cockpit" && draft.target !== "harness") ||
    cleanTitle.length === 0
  ) {
    return null;
  }
  const args = [
    "feedback",
    subverb,
    "--target",
    draft.target,
    "--title",
    cleanTitle,
    ...extraFlags,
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
  if (draft.runId) {
    args.push("--run-id", draft.runId);
  }
  if (draft.workId) {
    args.push("--work-id", draft.workId);
  }
  if (draft.sha) {
    args.push("--sha", draft.sha);
  }
  if (draft.url) {
    args.push("--url", draft.url);
  }
  if (typeof draft.count === "number" && draft.count > 1) {
    args.push("--count", String(draft.count));
  }
  return args;
}

export function buildFeedbackPreviewArgs(draft, title, note = "") {
  return buildFeedbackCommandArgs("preview", draft, title, note, []);
}

export function buildFeedbackCreateArgs(
  draft,
  title,
  note = "",
  previewHash = null,
) {
  const extraFlags = ["--yes"];
  if (typeof previewHash === "string" && previewHash.length > 0) {
    extraFlags.push("--if-preview-hash", previewHash);
  }
  return buildFeedbackCommandArgs("create", draft, title, note, extraFlags);
}

export function parseFeedbackPreviewOutput(stdout) {
  if (typeof stdout !== "string" || stdout.trim().length === 0) return null;
  try {
    const data = JSON.parse(stdout);
    if (
      !data ||
      typeof data !== "object" ||
      data.v !== 1 ||
      typeof data.target_repo !== "string" ||
      data.target_repo.length === 0 ||
      typeof data.target_public !== "boolean" ||
      typeof data.origin_redacted !== "boolean" ||
      typeof data.title !== "string" ||
      data.title.length === 0 ||
      typeof data.body !== "string" ||
      typeof data.preview_hash !== "string" ||
      !PREVIEW_HASH_RE.test(data.preview_hash)
    ) {
      return null;
    }
    return {
      body: data.body,
      originRedacted: data.origin_redacted,
      previewHash: data.preview_hash,
      targetPublic: data.target_public,
      targetRepo: data.target_repo,
      title: data.title,
    };
  } catch {
    return null;
  }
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

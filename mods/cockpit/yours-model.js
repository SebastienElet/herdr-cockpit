import {
  CATEGORY_META,
  YOURS_FEEDBACK_SECTION_ID,
  YOURS_TRIAGE_SECTION_ID,
  cleanText,
  hasInterventionDraft,
  shortRepo,
} from "./model.js";
import { DEFAULT_LOCALE, msg } from "./i18n.js";

const PRUNE_PREFIX_RE =
  /^(?:unable to remove worktree|cannot remove worktree|impossible de supprimer le worktree)/i;

export { YOURS_FEEDBACK_SECTION_ID, YOURS_TRIAGE_SECTION_ID };

export function isDecisionItem(item) {
  return Boolean(item && item.origin === "product");
}

export function isAgentQuestionItem(item) {
  if (!item || item.origin === "product" || item.pruneFailure) return false;
  if (item.category === "validation") return false;
  if (item.reason?.code === "terminal_question") return true;
  if (Array.isArray(item.agentOptions) && item.agentOptions.length > 0) {
    return true;
  }
  return Boolean(item.canInlineReply);
}

export function getRecommendedDecisionOption(item) {
  const options = Array.isArray(item?.product?.options)
    ? item.product.options
    : [];
  const proposalKey = cleanText(item?.proposal?.option_key ?? "");
  if (proposalKey) {
    const matched = options.find(
      (opt) => cleanText(opt?.key ?? "") === proposalKey,
    );
    return {
      fromProposal: true,
      key: proposalKey,
      label: cleanText(
        matched?.label ?? item?.proposal?.suggested_answer ?? "",
      ).replace(/`/g, ""),
    };
  }
  const recommended = options.find((opt) => Boolean(opt?.recommended));
  if (recommended) {
    return {
      fromProposal: false,
      key: cleanText(recommended.key ?? ""),
      label: cleanText(recommended.label ?? "").replace(/`/g, ""),
    };
  }
  return null;
}

export function formatDecisionSummaryLine(item, locale = DEFAULT_LOCALE) {
  const recommended = getRecommendedDecisionOption(item);
  if (recommended && recommended.key) {
    return recommended.label
      ? msg(locale, "yours.recommendedLine", {
          key: recommended.key,
          label: recommended.label,
        })
      : msg(locale, "yours.recommendedKeyOnly", { key: recommended.key });
  }
  const options = Array.isArray(item?.product?.options)
    ? item.product.options
    : [];
  if (options.length === 1) return msg(locale, "yours.optionCountOne");
  if (options.length > 1) {
    return msg(locale, "yours.optionCount", { count: options.length });
  }
  return msg(locale, "yours.noRecommendation");
}

export function decisionPrimaryAction(item, locale = DEFAULT_LOCALE) {
  const recommended = getRecommendedDecisionOption(item);
  const hasProposal = Boolean(item?.proposal);
  return {
    action: "decide",
    label: hasProposal
      ? msg(locale, "product.approve")
      : msg(locale, "product.decide"),
    optionKey: item?.proposal?.option_key ?? recommended?.key ?? null,
  };
}

export function worktreeNameFromPath(rawPath) {
  const parts = String(rawPath ?? "")
    .split("/")
    .filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

export function formatPruneFailureDisplay(item, locale = DEFAULT_LOCALE) {
  const prune = item?.pruneFailure;
  const rawReason = cleanText(prune?.reason ?? "");
  const headline =
    rawReason.length === 0
      ? msg(locale, "yours.pruneHeadlineDefault")
      : PRUNE_PREFIX_RE.test(rawReason)
        ? rawReason
        : msg(locale, "yours.pruneHeadline", { reason: rawReason });
  const repoLabel = item?.repo ? shortRepo(item.repo) : "";
  const wtName = worktreeNameFromPath(prune?.path);
  const subtitleParts = [];
  if (repoLabel) subtitleParts.push(repoLabel);
  if (wtName && wtName !== repoLabel) subtitleParts.push(wtName);
  return {
    headline,
    path: prune?.path ?? "",
    subtitle: subtitleParts.join(" · "),
  };
}

export function resolveQuestionDraftState(item, ui) {
  const fp = item?.fingerprint ?? "";
  const isReplying = Boolean(fp) && ui?.replyingFp === fp;
  const hasStoredDraft = hasInterventionDraft(ui?.lastDraftByFp, fp);
  const storedDraft = hasStoredDraft ? ui.lastDraftByFp[fp] : "";
  const liveDraft =
    isReplying && typeof ui?.replyDraft === "string" ? ui.replyDraft : "";
  const draftText = isReplying ? liveDraft : storedDraft;
  const hasDraft =
    hasStoredDraft || (isReplying && liveDraft.trim().length > 0);
  const canSend =
    Boolean(item?.canInlineReply) &&
    item?.delivery !== "sending" &&
    draftText.trim().length > 0;
  return {
    canSend,
    draftText,
    hasDraft,
    isReplying,
    storedDraft,
  };
}

export function buildYoursViewModel(vm) {
  const actionable = (vm?.interventions ?? []).filter(
    (item) =>
      Boolean(CATEGORY_META[item?.category]?.actionable) &&
      item.delivery !== "applied",
  );
  const decisions = [];
  const questions = [];
  const toHandleInterventions = [];
  for (const item of actionable) {
    if (isDecisionItem(item)) decisions.push(item);
    else if (isAgentQuestionItem(item)) questions.push(item);
    else toHandleInterventions.push(item);
  }
  const lostRuns = Array.isArray(vm?.lostRuns) ? vm.lostRuns : [];
  const toHandleCount = toHandleInterventions.length + lostRuns.length;
  const totalCount = decisions.length + questions.length + toHandleCount;
  const triage = Array.isArray(vm?.triage) ? vm.triage : [];
  const feedbackCandidates = Array.isArray(vm?.feedback?.candidates)
    ? vm.feedback.candidates
    : [];
  return {
    decisions,
    feedbackCandidates,
    lostRuns,
    questions,
    toHandleCount,
    toHandleInterventions,
    totalCount,
    triage,
  };
}

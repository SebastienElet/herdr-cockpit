import {
  DEFAULT_LOCALE,
  formatQueueWait,
  msg,
  normalizeLocale,
} from "./i18n.js";
import {
  LAUNCH_TRIAGE_SECTION_ID,
  cleanText,
  effectiveTicketPr,
  findActiveRun,
  findLinkedMyPrForTicket,
  findLinkedTicketForPr,
  fixLaunchBlockDetail,
  isCodexOnlyFix,
  isPrFixable,
  isQueueEntryAutoAllowed,
  isReviewActionable,
  launchManualReason,
  myPrFixLaunchBlockDetail,
  prFixReasons,
  prWorkIdForTicket,
  resolveQueueLaunch,
  reviewLaunchBlockDetail,
  shortKeyFromWorkId,
  shortRepo,
  ticketLaunchBlockDetail,
} from "./model.js";

export { LAUNCH_TRIAGE_SECTION_ID };

const CAPACITY_BLOCK_CODES = new Set([
  "machine_cap_reached",
  "repo_cap_reached",
]);

const GLOBAL_BANNER_BLOCK_CODES = new Set(["state_stale", "hc_unavailable"]);

export function isCapacityBlockCode(code) {
  return typeof code === "string" && CAPACITY_BLOCK_CODES.has(code);
}

function rowErrorFromBlock(blockDetail) {
  if (!blockDetail?.reason) return null;
  if (
    isCapacityBlockCode(blockDetail.code) ||
    GLOBAL_BANNER_BLOCK_CODES.has(blockDetail.code)
  ) {
    return null;
  }
  return blockDetail.reason;
}

export function launchItemMeta(
  state,
  { kind, repo, pr = null },
  locale = DEFAULT_LOCALE,
) {
  const lang = normalizeLocale(locale);
  const repoCap = state?.capacity?.repos?.[repo];
  const trusted = repoCap?.trusted !== false;

  let typeCode = "ticket";
  let typeLabel = msg(lang, "launch.type.ticket");
  let autoEligible = false;

  if (kind === "review") {
    typeCode = "review";
    typeLabel = msg(lang, "launch.type.review");
    autoEligible = Boolean(!repoCap?.public && trusted && repoCap?.auto_review);
  } else if (kind === "fix") {
    const isConflicting = pr?.mergeable === "conflicting";
    const hasCodexFindings = pr?.codex_review === "findings";
    if (isConflicting) {
      typeCode = "conflict_fix";
      typeLabel = msg(lang, "launch.type.conflictFix");
    } else if (hasCodexFindings) {
      typeCode = "codex_fix";
      typeLabel = msg(lang, "launch.type.codexFix");
    } else {
      typeCode = "fix";
      typeLabel = msg(lang, "launch.type.fix");
    }
    const forge = repoCap?.forge ?? pr?.forge ?? "github";
    const autoRebase =
      isConflicting && Boolean(repoCap?.auto_rebase) && trusted;
    const autoCodex =
      hasCodexFindings && Boolean(repoCap?.auto_merge) && forge === "github";
    autoEligible = autoRebase || autoCodex;
  } else {
    typeCode = "ticket";
    typeLabel = msg(lang, "launch.type.ticket");
    autoEligible = Boolean(repoCap?.auto_tickets);
  }

  let mode = "manual";
  let modeLabel = msg(lang, "launch.mode.manual");
  let manualReason = null;
  let statusTooltip;
  if (autoEligible) {
    if (state?.paused) {
      mode = "paused";
      modeLabel = msg(lang, "launch.mode.paused");
      statusTooltip = `${typeLabel} · ${modeLabel}`;
    } else {
      mode = "auto";
      modeLabel = msg(lang, "launch.mode.auto");
      statusTooltip = `${typeLabel} · ${msg(lang, "queue.readyAuto")}`;
    }
  } else {
    manualReason = launchManualReason(state, { kind, repo, typeCode }, lang);
    statusTooltip = manualReason
      ? `${typeLabel} · ${modeLabel} (${manualReason})`
      : `${typeLabel} · ${modeLabel}`;
  }

  return {
    autoEligible,
    manualReason,
    mode,
    modeLabel,
    statusTooltip,
    typeCode,
    typeLabel,
  };
}

function buildLaunchStatusInfo(
  state,
  meta,
  blockDetail,
  queueEntry,
  busyConfig,
  locale,
) {
  const lang = normalizeLocale(locale);
  if (blockDetail?.reason) {
    return {
      autoReady: false,
      statusTooltip: `${meta.typeLabel} · ${msg(lang, "queue.launchDisabled", { reason: blockDetail.reason })}`,
    };
  }
  if (!meta.autoEligible) {
    return {
      autoReady: false,
      statusTooltip: meta.statusTooltip,
    };
  }
  if (state?.paused) {
    return {
      autoReady: false,
      statusTooltip: `${meta.typeLabel} · ${meta.modeLabel}`,
    };
  }
  if (queueEntry && !queueEntry.launchable) {
    const isPausedWait =
      queueEntry.wait?.code === "paused" ||
      queueEntry.wait_reason === "Paused" ||
      queueEntry.wait_reason === "Pause active";
    const waitLabel =
      isPausedWait && busyConfig === "cfg:paused"
        ? msg(lang, "header.confirming")
        : formatQueueWait(queueEntry, lang);
    return {
      autoReady: false,
      statusTooltip: `${meta.typeLabel} · ${waitLabel}`,
    };
  }
  return {
    autoReady: true,
    statusTooltip: `${meta.typeLabel} · ${msg(lang, "queue.readyAuto")}`,
  };
}

function extraFixDetails(pr, typeCode, locale) {
  const reasons = prFixReasons(pr, locale);
  if (reasons.length === 0) return [];
  const conflictLabel = msg(locale, "fix.conflict");
  return reasons.filter((reason) => {
    if (typeCode === "conflict_fix" && reason === conflictLabel) return false;
    if (typeCode === "codex_fix" && reason === "Codex") return false;
    return true;
  });
}

function compareByTimestampThenId(left, right) {
  const leftTs = String(left?.updated_at ?? "");
  const rightTs = String(right?.updated_at ?? "");
  return (
    leftTs.localeCompare(rightTs) ||
    String(left?.repo ?? "").localeCompare(String(right?.repo ?? "")) ||
    String(left?.work_id ?? "").localeCompare(String(right?.work_id ?? ""))
  );
}

function buildTicketItem(
  vm,
  ticket,
  locale,
  pinned,
  queueEntry = null,
  busyConfig = null,
) {
  if (findActiveRun(vm, [ticket.work_id], ticket.run_id)) return null;
  const blockDetail = ticketLaunchBlockDetail(vm, ticket, locale);
  const meta = launchItemMeta(
    vm.state,
    { kind: "ticket", repo: ticket.repo },
    locale,
  );
  const statusInfo = buildLaunchStatusInfo(
    vm.state,
    meta,
    blockDetail,
    queueEntry,
    busyConfig,
    locale,
  );
  const shortRepoName = shortRepo(ticket.repo);
  const subtitleParts = [shortRepoName, meta.typeLabel, meta.modeLabel];
  return {
    actionKey: `launch:${ticket.work_id}`,
    autoEligible: meta.autoEligible,
    autoReady: statusInfo.autoReady,
    blockAttention: Boolean(blockDetail?.attention),
    blockCode: blockDetail?.code ?? null,
    blockReason: blockDetail?.reason ?? null,
    blockedByCapacity: isCapacityBlockCode(blockDetail?.code),
    branch: null,
    id: `launch-ticket-${ticket.work_id}`,
    key: ticket.key || shortKeyFromWorkId(ticket.work_id),
    kind: "ticket",
    manualReason: meta.manualReason,
    mode: meta.mode,
    modeLabel: meta.modeLabel,
    pinned,
    repo: ticket.repo,
    rowError: rowErrorFromBlock(blockDetail),
    shortRepo: shortRepoName,
    statusTooltip: statusInfo.statusTooltip,
    subtitle: subtitleParts.join(" · "),
    subtitleParts,
    target: ticket,
    targetKind: "ticket",
    title: cleanText(ticket.title),
    typeCode: meta.typeCode,
    typeLabel: meta.typeLabel,
    url: ticket.url ?? null,
    workId: ticket.work_id,
  };
}

function buildReviewItem(
  vm,
  review,
  locale,
  pinned,
  queueEntry = null,
  busyConfig = null,
) {
  if (findActiveRun(vm, [review.work_id], review.run_id)) return null;
  const blockDetail = reviewLaunchBlockDetail(vm, review, locale);
  const meta = launchItemMeta(
    vm.state,
    { kind: "review", repo: review.repo },
    locale,
  );
  const statusInfo = buildLaunchStatusInfo(
    vm.state,
    meta,
    blockDetail,
    queueEntry,
    busyConfig,
    locale,
  );
  const shortRepoName = shortRepo(review.repo);
  const subtitleParts = [shortRepoName, meta.typeLabel, meta.modeLabel];
  return {
    actionKey: `launch:${review.work_id}`,
    autoEligible: meta.autoEligible,
    autoReady: statusInfo.autoReady,
    blockAttention: Boolean(blockDetail?.attention),
    blockCode: blockDetail?.code ?? null,
    blockReason: blockDetail?.reason ?? null,
    blockedByCapacity: isCapacityBlockCode(blockDetail?.code),
    branch: null,
    id: `launch-review-${review.work_id}`,
    key:
      review.number != null
        ? `#${review.number}`
        : shortKeyFromWorkId(review.work_id),
    kind: "review",
    manualReason: meta.manualReason,
    mode: meta.mode,
    modeLabel: meta.modeLabel,
    pinned,
    repo: review.repo,
    rowError: rowErrorFromBlock(blockDetail),
    shortRepo: shortRepoName,
    statusTooltip: statusInfo.statusTooltip,
    subtitle: subtitleParts.join(" · "),
    subtitleParts,
    target: review,
    targetKind: "review",
    title: cleanText(review.title),
    typeCode: meta.typeCode,
    typeLabel: meta.typeLabel,
    url: review.url ?? null,
    workId: review.work_id,
  };
}

function buildMyPrFixItem(
  vm,
  pr,
  locale,
  pinned,
  queueEntry = null,
  busyConfig = null,
) {
  const linkedTicket = findLinkedTicketForPr(vm.state, pr.work_id);
  if (
    findActiveRun(
      vm,
      [pr.work_id, linkedTicket?.work_id],
      pr.run_id ?? linkedTicket?.run_id ?? null,
    )
  ) {
    return null;
  }
  const blockDetail = myPrFixLaunchBlockDetail(vm, pr, locale);
  const meta = launchItemMeta(
    vm.state,
    { kind: "fix", pr, repo: pr.repo },
    locale,
  );
  const statusInfo = buildLaunchStatusInfo(
    vm.state,
    meta,
    blockDetail,
    queueEntry,
    busyConfig,
    locale,
  );
  const shortRepoName = shortRepo(pr.repo);
  const subtitleParts = [
    shortRepoName,
    meta.typeLabel,
    meta.modeLabel,
    ...extraFixDetails(pr, meta.typeCode, locale),
  ];
  return {
    actionKey: `fix:${pr.work_id}`,
    autoEligible: meta.autoEligible,
    autoReady: statusInfo.autoReady,
    blockAttention: Boolean(blockDetail?.attention),
    blockCode: blockDetail?.code ?? null,
    blockReason: blockDetail?.reason ?? null,
    blockedByCapacity: isCapacityBlockCode(blockDetail?.code),
    branch: pr.head_ref ?? null,
    id: `launch-fix-${pr.work_id}`,
    key: pr.number != null ? `#${pr.number}` : shortKeyFromWorkId(pr.work_id),
    kind: "fix",
    manualReason: meta.manualReason,
    mode: meta.mode,
    modeLabel: meta.modeLabel,
    pinned,
    repo: pr.repo,
    rowError: rowErrorFromBlock(blockDetail),
    shortRepo: shortRepoName,
    statusTooltip: statusInfo.statusTooltip,
    subtitle: subtitleParts.join(" · "),
    subtitleParts,
    target: pr,
    targetKind: "pr",
    title: cleanText(pr.title),
    typeCode: meta.typeCode,
    typeLabel: meta.typeLabel,
    url: pr.url ?? null,
    workId: pr.work_id,
  };
}

function buildTicketPrFixItem(
  vm,
  ticket,
  locale,
  pinned,
  queueEntry = null,
  busyConfig = null,
) {
  if (!ticket?.pr) return null;
  const prWorkId = prWorkIdForTicket(ticket);
  if (!prWorkId) return null;
  const linkedMyPr = findLinkedMyPrForTicket(vm.state, ticket);
  if (
    findActiveRun(
      vm,
      [prWorkId, ticket.work_id],
      linkedMyPr?.run_id ?? ticket.run_id,
    )
  ) {
    return null;
  }
  const effectivePr = effectiveTicketPr(vm.state, ticket);
  const blockDetail = fixLaunchBlockDetail(vm, ticket, locale);
  const meta = launchItemMeta(
    vm.state,
    { kind: "fix", pr: effectivePr, repo: ticket.repo },
    locale,
  );
  const statusInfo = buildLaunchStatusInfo(
    vm.state,
    meta,
    blockDetail,
    queueEntry,
    busyConfig,
    locale,
  );
  const shortRepoName = shortRepo(ticket.repo);
  const subtitleParts = [
    shortRepoName,
    meta.typeLabel,
    meta.modeLabel,
    ...extraFixDetails(effectivePr, meta.typeCode, locale),
  ];
  return {
    actionKey: `fix:${ticket.work_id}`,
    autoEligible: meta.autoEligible,
    autoReady: statusInfo.autoReady,
    blockAttention: Boolean(blockDetail?.attention),
    blockCode: blockDetail?.code ?? null,
    blockReason: blockDetail?.reason ?? null,
    blockedByCapacity: isCapacityBlockCode(blockDetail?.code),
    branch: effectivePr?.head_ref ?? null,
    id: `launch-fix-${prWorkId}`,
    key:
      ticket.pr.number != null
        ? `#${ticket.pr.number}`
        : ticket.key || shortKeyFromWorkId(prWorkId),
    kind: "fix",
    manualReason: meta.manualReason,
    mode: meta.mode,
    modeLabel: meta.modeLabel,
    pinned,
    repo: ticket.repo,
    rowError: rowErrorFromBlock(blockDetail),
    shortRepo: shortRepoName,
    statusTooltip: statusInfo.statusTooltip,
    subtitle: subtitleParts.join(" · "),
    subtitleParts,
    target: ticket,
    targetKind: "ticket_pr",
    title: cleanText(ticket.title),
    typeCode: meta.typeCode,
    typeLabel: meta.typeLabel,
    url: ticket.pr.url ?? ticket.url ?? null,
    workId: prWorkId,
  };
}

function buildFallbackQueueItem(
  vm,
  entry,
  resolved,
  locale,
  busyConfig = null,
) {
  if (findActiveRun(vm, [entry.work_id])) return null;
  const blockDetail = resolved.blockReason
    ? {
        attention: Boolean(resolved.blockAttention),
        code: resolved.blockCode ?? null,
        reason: resolved.blockReason,
      }
    : null;
  const lang = normalizeLocale(locale);
  let meta;
  if (entry.kind === "fix") {
    const codexOnly = isCodexOnlyFix(vm.state, entry);
    const typeCode = codexOnly ? "codex_fix" : "conflict_fix";
    const typeLabel = msg(
      lang,
      codexOnly ? "launch.type.codexFix" : "launch.type.conflictFix",
    );
    const autoEligible = isQueueEntryAutoAllowed(vm.state, entry);
    const mode = autoEligible
      ? vm.state?.paused
        ? "paused"
        : "auto"
      : "manual";
    const modeLabel =
      mode === "paused"
        ? msg(lang, "launch.mode.paused")
        : mode === "auto"
          ? msg(lang, "launch.mode.auto")
          : msg(lang, "launch.mode.manual");
    const manualReason = autoEligible
      ? null
      : launchManualReason(
          vm.state,
          { kind: "fix", repo: entry.repo, typeCode },
          lang,
        );
    const statusTooltip = autoEligible
      ? mode === "paused"
        ? `${typeLabel} · ${modeLabel}`
        : `${typeLabel} · ${msg(lang, "queue.readyAuto")}`
      : manualReason
        ? `${typeLabel} · ${modeLabel} (${manualReason})`
        : `${typeLabel} · ${modeLabel}`;
    meta = {
      autoEligible,
      manualReason,
      mode,
      modeLabel,
      statusTooltip,
      typeCode,
      typeLabel,
    };
  } else {
    meta = launchItemMeta(
      vm.state,
      { kind: entry.kind, repo: entry.repo },
      lang,
    );
  }
  const statusInfo = buildLaunchStatusInfo(
    vm.state,
    meta,
    blockDetail,
    entry,
    busyConfig,
    lang,
  );
  const shortRepoName = shortRepo(entry.repo);
  const subtitleParts = [shortRepoName, meta.typeLabel, meta.modeLabel];
  return {
    actionKey: `${entry.kind === "fix" ? "fix" : "launch"}:${entry.work_id}`,
    autoEligible: meta.autoEligible,
    autoReady: statusInfo.autoReady,
    blockAttention: Boolean(blockDetail?.attention),
    blockCode: blockDetail?.code ?? null,
    blockReason: blockDetail?.reason ?? null,
    blockedByCapacity: isCapacityBlockCode(blockDetail?.code),
    branch: null,
    id: `launch-${entry.kind}-${entry.work_id}`,
    key: shortKeyFromWorkId(entry.work_id),
    kind: entry.kind,
    manualReason: meta.manualReason,
    mode: meta.mode,
    modeLabel: meta.modeLabel,
    pinned: Boolean(entry.pinned),
    repo: entry.repo,
    rowError: rowErrorFromBlock(blockDetail),
    shortRepo: shortRepoName,
    statusTooltip: statusInfo.statusTooltip,
    subtitle: subtitleParts.join(" · "),
    subtitleParts,
    target: entry,
    targetKind: "queue_entry",
    title: cleanText(entry.title),
    typeCode: meta.typeCode,
    typeLabel: meta.typeLabel,
    url: null,
    workId: entry.work_id,
  };
}

export function buildCapacityBanner(vm, items, locale = DEFAULT_LOCALE) {
  if (!vm?.state || !Array.isArray(items) || items.length === 0) return null;
  const lang = normalizeLocale(locale);
  const cap = vm.state.capacity;
  const hasGlobalBlock = items.some(
    (item) => item.blockCode === "machine_cap_reached",
  );
  if (hasGlobalBlock) {
    const active = cap?.active ?? 0;
    const maxActive = cap?.max_active ?? 0;
    const text = msg(lang, "launch.capacityGlobal", {
      active,
      max: maxActive,
    });
    return {
      kind: "global",
      limits: [{ active, kind: "global", maxActive, text }],
      text,
    };
  }

  const seenRepos = new Set();
  const repoLimits = [];
  for (const item of items) {
    if (item.blockCode !== "repo_cap_reached" || !item.repo) continue;
    if (seenRepos.has(item.repo)) continue;
    seenRepos.add(item.repo);
    const repoCap = cap?.repos?.[item.repo];
    const active = repoCap?.active ?? 0;
    const maxActive = repoCap?.max_active ?? 0;
    const repoName = shortRepo(item.repo);
    repoLimits.push({
      active,
      kind: "repo",
      maxActive,
      repo: item.repo,
      shortRepo: repoName,
      text: msg(lang, "launch.capacityRepo", {
        active,
        max: maxActive,
        repo: repoName,
      }),
    });
  }

  if (repoLimits.length === 0) return null;
  return {
    kind: "repos",
    limits: repoLimits,
    text: repoLimits.map((entry) => entry.text).join(" · "),
  };
}

export function buildLaunchTabModel(
  vm,
  locale = vm?.locale ?? DEFAULT_LOCALE,
  busyConfig = null,
) {
  if (!vm?.state) {
    return {
      capacityBanner: null,
      items: [],
      triage: [],
    };
  }
  const lang = normalizeLocale(locale);
  const state = vm.state;
  const pinnedIds = vm.pinnedIds ?? new Set();
  const seenWorkIds = new Set();
  const items = [];

  const pushUnique = (item) => {
    if (!item || !item.workId || seenWorkIds.has(item.workId)) return;
    seenWorkIds.add(item.workId);
    items.push(item);
  };

  for (const entry of state.queue ?? []) {
    if (!entry?.work_id || seenWorkIds.has(entry.work_id)) continue;
    const resolved = resolveQueueLaunch(vm, entry, lang);
    const pinned = Boolean(entry.pinned || pinnedIds.has(entry.work_id));
    if (resolved.kind === "ticket" && resolved.target) {
      pushUnique(
        buildTicketItem(vm, resolved.target, lang, pinned, entry, busyConfig),
      );
    } else if (resolved.kind === "review" && resolved.target) {
      pushUnique(
        buildReviewItem(vm, resolved.target, lang, pinned, entry, busyConfig),
      );
    } else if (resolved.kind === "fix" && resolved.target) {
      if (resolved.targetKind === "pr") {
        pushUnique(
          buildMyPrFixItem(
            vm,
            resolved.target,
            lang,
            pinned,
            entry,
            busyConfig,
          ),
        );
      } else {
        pushUnique(
          buildTicketPrFixItem(
            vm,
            resolved.target,
            lang,
            pinned,
            entry,
            busyConfig,
          ),
        );
      }
    } else {
      pushUnique(buildFallbackQueueItem(vm, entry, resolved, lang, busyConfig));
    }
  }

  const extraMyPrs = (state.my_pull_requests ?? [])
    .filter(
      (pr) => pr?.work_id && !seenWorkIds.has(pr.work_id) && isPrFixable(pr),
    )
    .toSorted(compareByTimestampThenId);
  for (const pr of extraMyPrs) {
    pushUnique(buildMyPrFixItem(vm, pr, lang, pinnedIds.has(pr.work_id)));
  }

  const extraTicketPrs = (state.tickets ?? [])
    .filter((ticket) => {
      if (
        !ticket?.pr ||
        ticket.pr.state === "merged" ||
        ticket.pr.state === "closed"
      ) {
        return false;
      }
      const prWorkId = prWorkIdForTicket(ticket);
      if (!prWorkId || seenWorkIds.has(prWorkId)) return false;
      return isPrFixable(effectiveTicketPr(state, ticket));
    })
    .toSorted(compareByTimestampThenId);
  for (const ticket of extraTicketPrs) {
    const prWorkId = prWorkIdForTicket(ticket);
    pushUnique(
      buildTicketPrFixItem(
        vm,
        ticket,
        lang,
        Boolean(prWorkId && pinnedIds.has(prWorkId)),
      ),
    );
  }

  const extraReviews = (state.reviews ?? [])
    .filter(
      (review) =>
        review?.work_id &&
        !seenWorkIds.has(review.work_id) &&
        isReviewActionable(review),
    )
    .toSorted(compareByTimestampThenId);
  for (const review of extraReviews) {
    pushUnique(
      buildReviewItem(vm, review, lang, pinnedIds.has(review.work_id)),
    );
  }

  const extraTickets = (state.tickets ?? [])
    .filter(
      (ticket) =>
        ticket?.work_id &&
        !seenWorkIds.has(ticket.work_id) &&
        ticket.state === "ready",
    )
    .toSorted(compareByTimestampThenId);
  for (const ticket of extraTickets) {
    pushUnique(
      buildTicketItem(vm, ticket, lang, pinnedIds.has(ticket.work_id)),
    );
  }

  const capacityBanner = buildCapacityBanner(vm, items, lang);
  const triage = Array.isArray(vm.triage) ? vm.triage : [];

  return {
    capacityBanner,
    items,
    triage,
  };
}

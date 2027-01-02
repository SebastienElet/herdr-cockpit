export const DEFAULT_LOCALE = "fr";
export const SUPPORTED_LOCALES = ["en", "fr"];

const PRIMARY_SUBTAG_RE = /^([a-z]{2,3})(?:[-_@.]|$)/;
const QUOTED_APPLE_LANG_RE = /"([^"]+)"/;
const BARE_APPLE_LANG_RE = /([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*)/;

const MAX_HUMAN_TITLE_LEN = 180;
const MAX_HUMAN_BODY_LEN = 200;
const MAX_KEY_LEN = 48;
const MAX_SUFFIX_LEN = 80;
const MIN_TITLE_BUDGET = 12;
const MIN_DETAIL_BUDGET = 16;
const CONTEXT_WRAPPER_LEN = 4;
const TITLE_KEY_SEP = " · ";
const TITLE_REASON_SEP = " — ";

const MESSAGES = {
  en: {
    "activity.allEvents": "All events",
    "activity.allRepos": "All repos",
    "activity.empty": "No automatic activity recorded yet.",
    "activity.emptyFiltered": "No activity matches the active filters.",
    "activity.event.auto_closed": "Auto-closed",
    "activity.event.auto_launched": "Auto-launched",
    "activity.event.auto_merged": "Auto-merged",
    "activity.event.auto_pruned": "Auto-pruned",
    "activity.event.auto_skipped": "Auto-skipped",
    "activity.event.prune_failed": "Prune failed",
    "activity.filterLabel": "Filter",
    "activity.hintExpand":
      "Click a row to expand technical detail (run_id, branch/SHA, exact rule).",
    "activity.kind.fix": "fix",
    "activity.kind.review": "review",
    "activity.kind.ticket": "ticket",
    "activity.last24h": "Last 24h · {count} events",
    "activity.last24hOne": "Last 24h · 1 event",
    "activity.reason.auto_codex_fix": "Codex findings · auto_merge",
    "activity.reason.auto_merge_ready": "CI + Codex clear",
    "activity.reason.auto_rebase": "merge conflict · auto_rebase",
    "activity.reason.auto_rebase_disabled": "auto_rebase off",
    "activity.reason.auto_review": "auto_review",
    "activity.reason.auto_review_disabled": "auto_review off",
    "activity.reason.auto_tickets": "auto_tickets",
    "activity.reason.auto_tickets_disabled": "auto_tickets off",
    "activity.reason.fix_pushed": "fix pushed",
    "activity.reason.global_cap_reached": "machine cap reached",
    "activity.reason.no_change": "no_change · worktree finished",
    "activity.reason.paused": "paused",
    "activity.reason.pr_opened": "PR opened",
    "activity.reason.public_repo_guard": "public repo guard",
    "activity.reason.repo_cap_reached": "repo cap reached",
    "activity.reason.source_unavailable": "source unavailable",
    "activity.reason.tick_launch_cap_reached": "tick launch cap reached",
    "activity.reason.untrusted_repo_guard": "untrusted repo guard",
    "activity.reason.verdict_observed": "verdict observed",
    "activity.reason.worktree_prune_failed": "worktree prune failed",
    "activity.reason.worktree_removed": "worktree removed",
    "age.days": "{n} d",
    "age.never": "never",
    "arbitrator.button": "Arbitrator",
    "arbitrator.buttonActive": "Arbitrator ({count})",
    "arbitrator.disabledReason": "Prepare proposals disabled: {reason}",
    "arbitrator.drawerTitle": "Arbitrator · per repo",
    "arbitrator.prepareProposals": "Prepare proposals",
    "arbitrator.preparing": "Preparing…",
    "arbitrator.repo": "Repo",
    "arbitrer.empty": "No pending arbitrations.",
    "arbitrer.filterAgents": "Agents",
    "arbitrer.filterAll": "All",
    "arbitrer.filterProduct": "Product",
    "arbitrer.lostSection": "Missing terminals",
    "banner.action": "ACTION",
    "banner.error": "ERROR",
    "banner.hcDownTitle": "Herdr Core unavailable — terminal actions disabled",
    "banner.sourceErrorTitle": "Source error ({count})",
    "banner.staleBody": "State is {age} old (> 15 min). Refresh before acting.",
    "banner.staleTag": "STALE",
    "banner.unavailable": "unavailable",
    "banner.warn": "WARNING",
    "block.actionInProgress": "Action in progress",
    "block.alreadyRunning": "Already running",
    "block.arbitratorActive": "Arbitrator already active on {repo}",
    "block.hcUnavailable": "Herdr Core unavailable",
    "block.launchPrereqsUnverified": "Launch prerequisites not verified",
    "block.machineCapReached": "Machine cap reached ({active}/{max})",
    "block.noArbitrableOpen": "No arbitrable items open for {repo}",
    "block.onlyNonArbitrableOpen":
      "Only non-arbitrable terminal interventions are open for {repo} (use Reply, Resume, or Close)",
    "block.openDependency": "Open dependency ({count})",
    "block.prIncomplete": "Incomplete PR",
    "block.prNotFound": "PR not found",
    "block.prToFixNotFound": "PR to fix not found",
    "block.repoCapReached": "{repo} cap reached ({active}/{max})",
    "block.selectRepo": "Select a repository",
    "block.sourceError": "Source error",
    "block.stateStale": "Stale state (> 15 min)",
    "block.stateUnavailable": "State unavailable",
    "block.targetIncomplete": "Incomplete target",
    "block.targetNotFound": "Target not found",
    "block.targetUnavailable": "Target unavailable",
    "block.ticketNotFound": "Ticket not found",
    "block.unknownTargetKind": "Unknown target type",
    "category.decision": "Ready decisions",
    "category.external_wait": "External waits",
    "category.human_action": "Human actions",
    "category.validation": "Validations",
    "common.cancel": "Cancel",
    "common.close": "Close",
    "common.confirm": "Confirm",
    "common.edit": "Edit",
    "common.open": "Open",
    "common.public": "public",
    "delivery.applied": "Reply applied",
    "delivery.pending": "Reply pending",
    "delivery.sending": "Sending reply…",
    "delivery.sent": "Reply sent",
    "delivery.stale": "Request stale",
    "delivery.uncertain": "Uncertain delivery",
    "delivery.unknown": "Unknown delivery status",
    "empty.jsonError":
      "The local state file could not be read. Click Refresh to regenerate it.",
    "empty.noStateBody":
      "Click Refresh to load your workspaces, or wait for the next automatic sync.",
    "empty.noStateTitle": "Cockpit state not ready yet",
    "empty.refreshReadOnly": "Refresh",
    "empty.refreshing": "Reading…",
    "empty.unreadableTitle": "Unable to read cockpit state",
    "empty.unsupportedVersionBody":
      "This state file was created by an incompatible version. Click Refresh to update it.",
    "feedback.chooseTargetPrompt":
      "Choose a repository for feedback issues (remembered for next time):",
    "feedback.create": "Create",
    "feedback.created": "Issue created in {repo}",
    "feedback.creating": "Creating…",
    "feedback.dismiss": "Dismiss",
    "feedback.dismissTip":
      "Dismiss this feedback candidate without opening an issue",
    "feedback.dismissing": "Dismissing…",
    "feedback.harnessConfigureHint":
      "Configure feedback.harness_repo in ~/.config/herdr-cockpit/config.toml to create Harness issues.",
    "feedback.modeAuto": "Automatic",
    "feedback.modeAutoTip":
      "Automatically create one deduplicated issue per cause",
    "feedback.modeLabel": "Issue creation",
    "feedback.modeManual": "Manual",
    "feedback.modeManualTip": "Only create an issue when clicking Note",
    "feedback.motif.fix_no_push": "Fix run without push",
    "feedback.motif.intervention_recurring": "Recurring intervention",
    "feedback.motif.launch_uncertain": "Uncertain launch",
    "feedback.motif.post_pr_fix_cycle": "Post-PR fix cycle",
    "feedback.motif.prune_failed": "Worktree prune failed",
    "feedback.motif.review_no_verdict": "Review without verdict",
    "feedback.motif.run_blocked": "Blocked run",
    "feedback.motif.run_no_change": "Run without changes",
    "feedback.motif.run_no_pr": "Run without PR",
    "feedback.motif.source_error": "Repeated source error",
    "feedback.motif.terminal_auth": "Terminal auth required",
    "feedback.motif.terminal_blocked": "Blocked terminal",
    "feedback.motif.terminal_close_failed": "Terminal close failed",
    "feedback.motif.terminal_error": "Terminal error",
    "feedback.motif.terminal_not_found": "Lost terminal",
    "feedback.motif.terminal_status": "Terminal attention required",
    "feedback.motif.terminal_trust": "Terminal trust prompt",
    "feedback.noteAction": "Note",
    "feedback.noteLabel": "Note",
    "feedback.notePlaceholder": "Optional short note…",
    "feedback.noting": "Noting…",
    "feedback.openIssue": "Open issue…",
    "feedback.openLink": "Open issue",
    "feedback.previewHeader": "Preview · {repo}",
    "feedback.previewInvalid": "Invalid preview response",
    "feedback.previewLoading": "Loading preview…",
    "feedback.previewPending": "Wait for the preview before creating",
    "feedback.previewUnavailable": "Preview unavailable",
    "feedback.publicBadge": "Public",
    "feedback.reportIssue": "Report issue…",
    "feedback.section": "Feedback to capture",
    "feedback.suggestedCockpit": "Suggested: Cockpit",
    "feedback.suggestedHarness": "Suggested: Harness",
    "feedback.targetCockpit": "Cockpit ({repo})",
    "feedback.targetHarness": "Harness ({repo})",
    "feedback.targetHarnessUnconfigured":
      "Harness (configure feedback.harness_repo)",
    "feedback.targetLabel": "Target",
    "feedback.targetRequired":
      "Configure feedback.harness_repo or select a target",
    "feedback.titleLabel": "Title",
    "feedback.titlePlaceholder": "Issue title…",
    "fix.changesRequested": "Changes requested",
    "fix.comments": "{count} comments",
    "fix.conflict": "Conflict",
    "fix.seeForge": "see forge",
    "footer.agents": "Agents",
    "footer.refreshing": "Refreshing…",
    "header.activeAgentsTip": "Active agents on this Mac ({active}/{max})",
    "header.activity": "Activity",
    "header.activityTip": "Toggle automatic activity timeline",
    "header.auto": "Auto",
    "header.autoActiveTip": "Auto active — click to pause",
    "header.autoPausedTip": "Auto paused — click to enable",
    "header.autoStarting": "Auto…",
    "header.configUpdating": "Configuration update in progress…",
    "header.confirming": "Confirming…",
    "header.history": "History",
    "header.historyTip": "Automatic activity history",
    "header.paused": "Paused",
    "header.pausing": "Pausing…",
    "header.refresh": "Refresh",
    "header.refreshTip": "Refresh · updated {age}",
    "header.settings": "Settings",
    "header.settingsTip": "Cockpit settings",
    "intervention.closeRun": "Close",
    "intervention.closeRunTip":
      "Close terminal and abandon the run (abandoned)",
    "intervention.closing": "Closing…",
    "intervention.confirmRetry": "Confirm retry",
    "intervention.peek": "Peek",
    "intervention.prefill": "Prefill",
    "intervention.reply": "Reply",
    "intervention.resume": "Resume",
    "intervention.resumeTip":
      "Close terminal and requeue the ticket (to_resume)",
    "intervention.resuming": "Resuming…",
    "intervention.retry": "Retry",
    "intervention.send": "Send",
    "intervention.sending": "Sending…",
    "intervention.stop": "Stop",
    "intervention.terminal": "Terminal",
    "intervention.terminalBlocked": "Terminal blocked",
    "intervention.terminalMissing": "Terminal missing",
    "launch.blocked": "Blocked: {reason}",
    "launch.branch": "Branch",
    "launch.capacityGlobal": "Capacity reached ({active}/{max})",
    "launch.capacityRepo": "{repo} capacity reached ({active}/{max})",
    "launch.empty": "Nothing to launch.",
    "launch.launch": "Launch",
    "launch.launchAgent": "Launch {agent}",
    "launch.launching": "Launching…",
    "launch.mode.auto": "Auto",
    "launch.mode.manual": "Manual",
    "launch.mode.paused": "Auto (paused)",
    "launch.moreActions": "More actions",
    "launch.profile": "Profile",
    "launch.prompt": "Prompt",
    "launch.promptFallback": "Default prompt, without repository additions",
    "launch.promptInvalidResponse": "Invalid preview response",
    "launch.promptLoading": "Loading final prompt…",
    "launch.type.codexFix": "Codex fix",
    "launch.type.conflictFix": "Conflict fix",
    "launch.type.fix": "Fix",
    "launch.type.review": "Review",
    "launch.type.ticket": "Ticket",
    "launch.unassigned": "Unassigned",
    "lost.relaunchable": "Relaunchable",
    "lost.tooltip": "Terminal missing · Relaunchable",
    "lost.unknownTerminal": "Unknown terminal",
    "nav.backToCockpit": "‹ Cockpit",
    "notice.checkTerminal": "check the terminal",
    "notice.firstMessageUnconfirmed":
      "Terminal opened — first message not confirmed. Open Terminal to check.",
    "notice.openFolderFailed": "Unable to open {path}",
    "notice.uncertainDelivery":
      "Uncertain delivery — use Confirm retry or open Terminal.",
    "product.affects": "Affects {items}",
    "product.approve": "Approve",
    "product.confirmDecide": "Confirm decision",
    "product.confirmDefer": "Confirm defer",
    "product.datedSourceTip": "Source dated {date}",
    "product.decide": "Decide",
    "product.decideInInbox": "Decide {id}{option} in inbox.md",
    "product.defer": "Defer",
    "product.deferInInbox": "Defer {id} in inbox.md",
    "product.optionSelected": "Option {key} selected.",
    "product.recommended": "Recommended · {date}",
    "product.unlocks": "Unlocks {items}",
    "product.writing": "Writing…",
    "proposal.draft": "Draft: {text}",
    "proposal.option": "Option {key}",
    "proposal.title": "Arbitrator proposal",
    "prs.approved": "Approved",
    "prs.approvedOldSha": "Approved (old SHA)",
    "prs.autoMerged": "Auto-merged",
    "prs.autoMergedSection": "Auto-merged",
    "prs.commented": "Commented",
    "prs.draft": "Draft",
    "prs.emptyToReview": "No PRs to review.",
    "prs.review": "Review",
    "prs.reviewDisabled": "Review disabled: {reason}",
    "prs.staleShaPrefix": "Stale SHA · ",
    "prs.toFix": "To fix",
    "prs.toReview": "To review",
    "prune.dismiss": "Dismiss",
    "prune.dismissTip": "Dismiss this alert without deleting the worktree",
    "prune.dismissing": "Dismissing…",
    "prune.openFolder": "Open folder",
    "prune.openPathTip": "Open {path}",
    "prune.pathUnavailable": "Worktree path unavailable",
    "queue.autoMergeBitbucketTip": "Auto-merge unavailable on Bitbucket",
    "queue.autoMergeTip": "Toggle automatic PR merge",
    "queue.autoPaused": "Auto paused",
    "queue.autoReviewLocked": "Auto-review locked",
    "queue.autoReviewLockedTip": "Auto-review locked on public repositories",
    "queue.autoReviewOff": "Auto-review OFF",
    "queue.autoReviewTip": "Toggle automatic PR review",
    "queue.autoTicketsOff": "Auto-tickets OFF",
    "queue.autoTicketsTip": "Toggle automatic ticket launch",
    "queue.capacity": "Capacity",
    "queue.empty": "Queue is empty.",
    "queue.item": "Item",
    "queue.launch": "Launch",
    "queue.launchDisabled": "Launch disabled: {reason}",
    "queue.manualReason.autoMergeOff": "auto-merge OFF",
    "queue.manualReason.autoMergeUnavailable": "auto-merge unavailable",
    "queue.manualReason.autoRebaseLocked": "auto-rebase locked",
    "queue.manualReason.autoRebaseOff": "auto-rebase OFF",
    "queue.manualReason.autoReviewLocked": "auto-review locked",
    "queue.manualReason.autoReviewOff": "auto-review OFF",
    "queue.manualReason.autoTicketsOff": "auto-tickets OFF",
    "queue.pinTip": "Move to #1",
    "queue.readyAuto": "Ready (auto)",
    "queue.section": "Queue",
    "queue.unpinTip": "Remove from #1 priority",
    "queue.waiting": "Waiting",
    "quickLaunch.agent": "Agent",
    "quickLaunch.branch": "Branch (optional)",
    "quickLaunch.branchPlaceholder": "Auto-generated if empty",
    "quickLaunch.folder": "Folder",
    "quickLaunch.hint": "↵ launch · esc cancel",
    "quickLaunch.modeMain": "main",
    "quickLaunch.modeWorktree": "New worktree",
    "quickLaunch.noProjects": "No matching project.",
    "quickLaunch.openForProject": "Quick launch agent in {project}",
    "quickLaunch.openTip": "Quick launch agent",
    "quickLaunch.project": "Project",
    "quickLaunch.projectSearchPlaceholder": "Filter projects…",
    "quickLaunch.prompt": "Prompt (optional)",
    "quickLaunch.promptPlaceholder":
      "Leave empty to open the agent and wait for your first instruction…",
    "quickLaunch.title": "Quick launch agent",
    "reply.placeholder": "Your reply to the agent…",
    "settings.autoMerge": "Auto-merge",
    "settings.autoMergeBitbucketTip": "Auto-merge unavailable on Bitbucket",
    "settings.autoMergeTip": "Toggle automatic PR merge",
    "settings.autoRebase": "Auto-rebase",
    "settings.autoRebaseTip": "Toggle automatic PR rebase on merge conflicts",
    "settings.autoRebaseUntrustedTip":
      "Auto-rebase locked on untrusted repositories",
    "settings.autoReview": "Reviews",
    "settings.autoReviewPublicTip": "Reviews locked on public repositories",
    "settings.autoReviewPublicUntrustedTip":
      "Reviews locked on public or untrusted repositories",
    "settings.autoReviewTip": "Toggle automatic PR review",
    "settings.autoReviewUntrustedTip":
      "Reviews locked on untrusted repositories",
    "settings.autoTickets": "Tickets",
    "settings.autoTicketsTip": "Toggle automatic ticket launch",
    "settings.automation": "Automation",
    "settings.bitbucket": "Bitbucket",
    "settings.cockpitRepo": "Cockpit repo",
    "settings.feedback": "Feedback",
    "settings.feedbackConfigTip": "Configured under [feedback] in config.toml",
    "settings.general": "General",
    "settings.globalCapacity": "Global capacity",
    "settings.harnessRepo": "Harness repo",
    "settings.noRepos": "No repositories configured.",
    "settings.notConfigured": "Not configured",
    "settings.repos": "Repositories",
    "settings.untrusted": "untrusted",
    "sidebar.clearSearch": "Clear search",
    "sidebar.empty": "No active work items.",
    "sidebar.expandSidebar": "Expand sidebar",
    "sidebar.hcDown": "Herdr Core unavailable",
    "sidebar.noMatches": "No matching work items.",
    "sidebar.noState": "Cockpit state not ready yet",
    "sidebar.noTerminal": "No live terminal",
    "sidebar.otherSpaces": "Other spaces",
    "sidebar.otherSpacesCollapseTip": "Collapse other spaces",
    "sidebar.otherSpacesExpandTip": "Show other spaces",
    "sidebar.previewTitle": "Work list",
    "sidebar.searchPlaceholder": "Search",
    "sidebar.stale": "Stale state (> 15 min)",
    "sidebar.unreadableState": "state.json unreadable",
    "spaces.asleep": "asleep",
    "spaces.connect": "Connect",
    "spaces.connectFailed": "Couldn't connect.",
    "spaces.connected": "connected",
    "spaces.connecting": "Connecting…",
    "spaces.copied": "Copied",
    "spaces.copy": "Copy",
    "spaces.detached": "(detached)",
    "spaces.empty": "No spaces.",
    "spaces.heading": "Spaces",
    "spaces.indicatorWaiting": "Waiting for you",
    "spaces.indicatorWorking": "Working",
    "spaces.loading": "Loading…",
    "spaces.logoutWarning":
      "Agents stop when you disconnect. Click for the fix.",
    "spaces.needsLogin": "needs a login: run",
    "spaces.needsLoginTip":
      "{machine} needs a login: run {command}. Click to copy.",
    "spaces.newSpace": "New space",
    "spaces.newSpaceOn": "New space on {machine}",
    "spaces.newSpaceThere": "New space there",
    "spaces.previewTitle": "Spaces",
    "spaces.rebuilt": "rebuilt ·",
    "spaces.rebuiltTip":
      "This machine was rebuilt or replaced. Click to connect to the new one.",
    "spaces.thisComputer": "This computer",
    "state.hcUnknown": "hc unknown",
    "state.unsupportedVersion": "Unsupported state.json version",
    "tab.launch": "To launch",
    "tab.yours": "For you",
    "tickets.blocked": "Blocked",
    "tickets.blockedCount": "Blocked ({count})",
    "tickets.emptyReady": "No ready tickets.",
    "tickets.fix": "Fix",
    "tickets.fixDisabled": "Fix disabled: {reason}",
    "tickets.hideOthers": "Hide others",
    "tickets.others": "Others",
    "tickets.ready": "Ready",
    "tickets.running": "Running",
    "tickets.runningWithReason": "Running · {reason}",
    "tickets.showAll": "Show all ({count})",
    "tickets.terminal": "Terminal",
    "tickets.triage": "To triage",
    "tickets.triageAssign": "Assign to me",
    "tickets.triageAssignTip": "Assign this issue to me on GitHub",
    "tickets.triageAssigning": "Assigning…",
    "tickets.triageClose": "Close",
    "tickets.triageCloseTip": "Close this issue as not planned on GitHub",
    "tickets.triageClosing": "Closing…",
    "tickets.triageInvalidTarget": "Invalid triage target",
    "tickets.triageSearchEmpty": "No matching issues.",
    "tickets.triageSearchPlaceholder": "Search issues…",
    "tickets.triageUnknownError": "Triage action failed",
    "tickets.triageViewAllOnGitHub": "View all {count} on GitHub ↗",
    "tickets.triageViewOneOnGitHub": "View 1 issue on GitHub ↗",
    "undo.badge": "STOPPED",
    "undo.bannerMessage": "{subject} marked as abandoned (not requeued).",
    "undo.button": "Undo",
    "undo.defaultSubject": "Work item",
    "undo.stopTip":
      "Interrupt agent and mark work as abandoned (undoable for 5 s)",
    "undo.undoing": "Undoing…",
    "yours.decisions": "Decisions",
    "yours.draftPreserved": "Draft preserved",
    "yours.empty": "Nothing waiting for you.",
    "yours.feedbackSection": "Feedback to capture",
    "yours.noRecommendation": "No recommendation",
    "yours.optionCount": "{count} options",
    "yours.optionCountOne": "1 option",
    "yours.pruneHeadline": "Unable to remove worktree: {reason}",
    "yours.pruneHeadlineDefault": "Unable to remove worktree.",
    "yours.question": "Agent question",
    "yours.questions": "Agent questions",
    "yours.recommendedKeyOnly": "Recommended: {key}",
    "yours.recommendedLine": "Recommended: {key} · {label}",
    "yours.scopeLabel": "Scope",
    "yours.toHandle": "To handle",
  },
  fr: {
    "activity.allEvents": "Tous les événements",
    "activity.allRepos": "Tous les dépôts",
    "activity.empty": "Aucune activité automatique enregistrée.",
    "activity.emptyFiltered":
      "Aucune activité ne correspond aux filtres actifs.",
    "activity.event.auto_closed": "Clôture auto",
    "activity.event.auto_launched": "Lancement auto",
    "activity.event.auto_merged": "Fusion auto",
    "activity.event.auto_pruned": "Nettoyage auto",
    "activity.event.auto_skipped": "Ignoré",
    "activity.event.prune_failed": "Échec du nettoyage",
    "activity.filterLabel": "Filtre",
    "activity.hintExpand":
      "Cliquez sur une ligne pour afficher le détail technique (run_id, branche/SHA, règle exacte).",
    "activity.kind.fix": "correctif",
    "activity.kind.review": "revue",
    "activity.kind.ticket": "ticket",
    "activity.last24h": "Dernières 24 h · {count} événements",
    "activity.last24hOne": "Dernières 24 h · 1 événement",
    "activity.reason.auto_codex_fix": "remarques Codex · auto_merge",
    "activity.reason.auto_merge_ready": "CI + Codex OK",
    "activity.reason.auto_rebase": "conflit de fusion · auto_rebase",
    "activity.reason.auto_rebase_disabled": "auto_rebase désactivé",
    "activity.reason.auto_review": "auto_review",
    "activity.reason.auto_review_disabled": "auto_review désactivé",
    "activity.reason.auto_tickets": "auto_tickets",
    "activity.reason.auto_tickets_disabled": "auto_tickets désactivé",
    "activity.reason.fix_pushed": "correctif poussé",
    "activity.reason.global_cap_reached": "plafond machine atteint",
    "activity.reason.no_change": "no_change · worktree terminé",
    "activity.reason.paused": "en pause",
    "activity.reason.pr_opened": "PR ouverte",
    "activity.reason.public_repo_guard": "garde dépôt public",
    "activity.reason.repo_cap_reached": "plafond dépôt atteint",
    "activity.reason.source_unavailable": "source indisponible",
    "activity.reason.tick_launch_cap_reached": "plafond de lancement atteint",
    "activity.reason.untrusted_repo_guard": "garde dépôt non fiable",
    "activity.reason.verdict_observed": "verdict observé",
    "activity.reason.worktree_prune_failed": "échec suppression worktree",
    "activity.reason.worktree_removed": "worktree supprimé",
    "age.days": "{n} j",
    "age.never": "jamais",
    "arbitrator.button": "Arbitre",
    "arbitrator.buttonActive": "Arbitre ({count})",
    "arbitrator.disabledReason":
      "Préparer des propositions désactivé : {reason}",
    "arbitrator.drawerTitle": "Arbitre · par dépôt",
    "arbitrator.prepareProposals": "Préparer des propositions",
    "arbitrator.preparing": "Préparation…",
    "arbitrator.repo": "Dépôt",
    "arbitrer.empty": "Aucun arbitrage en attente.",
    "arbitrer.filterAgents": "Agents",
    "arbitrer.filterAll": "Tous",
    "arbitrer.filterProduct": "Produit",
    "arbitrer.lostSection": "Terminaux disparus",
    "banner.action": "ACTION",
    "banner.error": "ERREUR",
    "banner.hcDownTitle":
      "Herdr Core indisponible — actions terminaux désactivées",
    "banner.sourceErrorTitle": "Source en erreur ({count})",
    "banner.staleBody":
      "État daté de {age} (> 15 min). Actualisez avant d'agir.",
    "banner.staleTag": "OBSOLÈTE",
    "banner.unavailable": "indisponible",
    "banner.warn": "ATTENTION",
    "block.actionInProgress": "Action en cours",
    "block.alreadyRunning": "Déjà en cours",
    "block.arbitratorActive": "Arbitre déjà actif sur {repo}",
    "block.hcUnavailable": "Herdr Core indisponible",
    "block.launchPrereqsUnverified": "Prérequis de lancement non vérifiés",
    "block.machineCapReached": "Cap ce Mac atteint ({active}/{max})",
    "block.noArbitrableOpen": "Aucune demande arbitrable ouverte pour {repo}",
    "block.onlyNonArbitrableOpen":
      "Seules des interventions terminal non arbitrables sont ouvertes pour {repo} (utiliser Répondre, Reprendre ou Clore)",
    "block.openDependency": "Dépendance ouverte ({count})",
    "block.prIncomplete": "PR incomplète",
    "block.prNotFound": "PR introuvable",
    "block.prToFixNotFound": "PR à corriger introuvable",
    "block.repoCapReached": "Cap {repo} atteint ({active}/{max})",
    "block.selectRepo": "Sélectionnez un dépôt",
    "block.sourceError": "Source en erreur",
    "block.stateStale": "État obsolète (> 15 min)",
    "block.stateUnavailable": "État indisponible",
    "block.targetIncomplete": "Cible incomplète",
    "block.targetNotFound": "Cible introuvable",
    "block.targetUnavailable": "Cible indisponible",
    "block.ticketNotFound": "Ticket introuvable",
    "block.unknownTargetKind": "Type de cible inconnu",
    "category.decision": "Décisions prêtes",
    "category.external_wait": "Attentes externes",
    "category.human_action": "Actions humaines",
    "category.validation": "Validations",
    "common.cancel": "Annuler",
    "common.close": "Fermer",
    "common.confirm": "Confirmer",
    "common.edit": "Éditer",
    "common.open": "Ouvrir",
    "common.public": "public",
    "delivery.applied": "Réponse prise en compte",
    "delivery.pending": "Envoi en attente",
    "delivery.sending": "Envoi en cours…",
    "delivery.sent": "Réponse envoyée",
    "delivery.stale": "Demande obsolète",
    "delivery.uncertain": "Envoi incertain",
    "delivery.unknown": "État d'envoi inconnu",
    "empty.jsonError":
      "Le fichier d'état local est illisible. Cliquez sur Actualiser pour le régénérer.",
    "empty.noStateBody":
      "Cliquez sur Actualiser pour charger vos espaces de travail, ou attendez la prochaine synchronisation automatique.",
    "empty.noStateTitle": "État du cockpit pas encore prêt",
    "empty.refreshReadOnly": "Actualiser",
    "empty.refreshing": "Lecture en cours…",
    "empty.unreadableTitle": "Impossible de lire l'état du cockpit",
    "empty.unsupportedVersionBody":
      "Ce fichier d'état provient d'une version incompatible. Cliquez sur Actualiser pour le mettre à jour.",
    "feedback.chooseTargetPrompt":
      "Choisir la cible pour les retours (mémorisée pour la suite) :",
    "feedback.create": "Créer",
    "feedback.created": "Issue créée dans {repo}",
    "feedback.creating": "Création…",
    "feedback.dismiss": "Ignorer",
    "feedback.dismissTip": "Ignorer ce retour sans ouvrir d'issue",
    "feedback.dismissing": "Masquage…",
    "feedback.harnessConfigureHint":
      "Configurez feedback.harness_repo dans ~/.config/herdr-cockpit/config.toml pour créer une issue Harnais.",
    "feedback.modeAuto": "Automatique",
    "feedback.modeAutoTip":
      "Crée automatiquement une issue dédupliquée par cause",
    "feedback.modeLabel": "Création d’issues",
    "feedback.modeManual": "Manuel",
    "feedback.modeManualTip": "Crée une issue uniquement au clic sur Noter",
    "feedback.motif.fix_no_push": "Correctif sans push",
    "feedback.motif.intervention_recurring": "Intervention récurrente",
    "feedback.motif.launch_uncertain": "Lancement incertain",
    "feedback.motif.post_pr_fix_cycle": "Cycle fix post-PR",
    "feedback.motif.prune_failed": "Échec wt prune",
    "feedback.motif.review_no_verdict": "Revue sans verdict",
    "feedback.motif.run_blocked": "Run bloqué",
    "feedback.motif.run_no_change": "Run sans changement",
    "feedback.motif.run_no_pr": "Run sans PR",
    "feedback.motif.source_error": "Erreur source répétée",
    "feedback.motif.terminal_auth": "Authentification requise",
    "feedback.motif.terminal_blocked": "Terminal bloqué",
    "feedback.motif.terminal_close_failed": "Échec clôture terminal",
    "feedback.motif.terminal_error": "Erreur terminal",
    "feedback.motif.terminal_not_found": "Terminal disparu",
    "feedback.motif.terminal_status": "Attention terminal requise",
    "feedback.motif.terminal_trust": "Validation confiance requise",
    "feedback.noteAction": "Noter",
    "feedback.noteLabel": "Note",
    "feedback.notePlaceholder": "Note courte optionnelle…",
    "feedback.noting": "Notation…",
    "feedback.openIssue": "Ouvrir une issue…",
    "feedback.openLink": "Ouvrir l'issue",
    "feedback.previewHeader": "Aperçu · {repo}",
    "feedback.previewInvalid": "Réponse d’aperçu invalide",
    "feedback.previewLoading": "Chargement de l’aperçu…",
    "feedback.previewPending": "Attendez l’aperçu avant de créer",
    "feedback.previewUnavailable": "Aperçu indisponible",
    "feedback.publicBadge": "Public",
    "feedback.reportIssue": "Signaler…",
    "feedback.section": "Retours à capturer",
    "feedback.suggestedCockpit": "Suggéré : Cockpit",
    "feedback.suggestedHarness": "Suggéré : Harnais",
    "feedback.targetCockpit": "Cockpit ({repo})",
    "feedback.targetHarness": "Harnais ({repo})",
    "feedback.targetHarnessUnconfigured":
      "Harnais (configurer feedback.harness_repo)",
    "feedback.targetLabel": "Cible",
    "feedback.targetRequired":
      "Configurez feedback.harness_repo ou choisissez une cible",
    "feedback.titleLabel": "Titre",
    "feedback.titlePlaceholder": "Titre de l'issue…",
    "fix.changesRequested": "Corrections demandées",
    "fix.comments": "{count} comm.",
    "fix.conflict": "Conflit",
    "fix.seeForge": "voir la forge",
    "footer.agents": "Agents",
    "footer.refreshing": "Actualisation…",
    "header.activeAgentsTip": "Agents actifs sur ce Mac ({active}/{max})",
    "header.activity": "Activité",
    "header.activityTip": "Afficher ou masquer l'historique automatique",
    "header.auto": "Auto",
    "header.autoActiveTip": "Auto actif — cliquer pour mettre en pause",
    "header.autoPausedTip": "Auto en pause — cliquer pour activer",
    "header.autoStarting": "Auto…",
    "header.configUpdating": "Modification de configuration en cours…",
    "header.confirming": "Confirmation en cours…",
    "header.history": "Historique",
    "header.historyTip": "Historique des décisions automatiques",
    "header.paused": "Pause",
    "header.pausing": "Pause…",
    "header.refresh": "Actualiser",
    "header.refreshTip": "Actualiser · maj {age}",
    "header.settings": "Réglages",
    "header.settingsTip": "Réglages du cockpit",
    "intervention.closeRun": "Clore",
    "intervention.closeRunTip":
      "Fermer le terminal et abandonner le run (abandoned)",
    "intervention.closing": "Clôture…",
    "intervention.confirmRetry": "Confirmer renvoi",
    "intervention.peek": "Aperçu",
    "intervention.prefill": "Pré-remplir",
    "intervention.reply": "Répondre",
    "intervention.resume": "Reprendre",
    "intervention.resumeTip":
      "Fermer le terminal et rendre le ticket ré-enfilable (to_resume)",
    "intervention.resuming": "Reprise…",
    "intervention.retry": "Renvoyer",
    "intervention.send": "Envoyer",
    "intervention.sending": "Envoi…",
    "intervention.stop": "Stop",
    "intervention.terminal": "Terminal",
    "intervention.terminalBlocked": "Terminal bloqué",
    "intervention.terminalMissing": "Terminal disparu",
    "launch.blocked": "Bloqué : {reason}",
    "launch.branch": "Branche",
    "launch.capacityGlobal": "Capacité atteinte ({active}/{max})",
    "launch.capacityRepo": "Capacité {repo} atteinte ({active}/{max})",
    "launch.empty": "Rien à lancer.",
    "launch.launch": "Lancer",
    "launch.launchAgent": "Lancer {agent}",
    "launch.launching": "Lancement…",
    "launch.mode.auto": "Auto",
    "launch.mode.manual": "Manuel",
    "launch.mode.paused": "Auto (en pause)",
    "launch.moreActions": "Autres actions",
    "launch.profile": "Profil",
    "launch.prompt": "Prompt",
    "launch.promptFallback": "Prompt par défaut, sans les ajouts du dépôt",
    "launch.promptInvalidResponse": "Réponse de prévisualisation invalide",
    "launch.promptLoading": "Chargement du prompt final…",
    "launch.type.codexFix": "Correction Codex",
    "launch.type.conflictFix": "Correction de conflit",
    "launch.type.fix": "Correction",
    "launch.type.review": "Revue",
    "launch.type.ticket": "Ticket",
    "launch.unassigned": "Non assignée",
    "lost.relaunchable": "Relançable",
    "lost.tooltip": "Terminal disparu · Relançable",
    "lost.unknownTerminal": "Terminal inconnu",
    "nav.backToCockpit": "‹ Cockpit",
    "notice.checkTerminal": "vérifier le terminal",
    "notice.firstMessageUnconfirmed":
      "Terminal ouvert — premier message non confirmé. Ouvrez Terminal pour vérifier.",
    "notice.openFolderFailed": "Impossible d'ouvrir {path}",
    "notice.uncertainDelivery":
      "Envoi incertain — utilisez Confirmer renvoi ou ouvrez Terminal.",
    "product.affects": "Impacte {items}",
    "product.approve": "Valider",
    "product.confirmDecide": "Confirmer décision",
    "product.confirmDefer": "Confirmer report",
    "product.datedSourceTip": "Source datée du {date}",
    "product.decide": "Décider",
    "product.decideInInbox": "Décider {id}{option} dans inbox.md",
    "product.defer": "Différer",
    "product.deferInInbox": "Reporter {id} dans inbox.md",
    "product.optionSelected": "Option {key} retenue.",
    "product.recommended": "Recommandé · {date}",
    "product.unlocks": "Débloque {items}",
    "product.writing": "Écriture…",
    "proposal.draft": "Brouillon : {text}",
    "proposal.option": "Option {key}",
    "proposal.title": "Proposition arbitre",
    "prs.approved": "Approuvée",
    "prs.approvedOldSha": "Approuvée (ancien SHA)",
    "prs.autoMerged": "Fusionnée automatiquement",
    "prs.autoMergedSection": "Fusionnées automatiquement",
    "prs.commented": "Commentée",
    "prs.draft": "Brouillon",
    "prs.emptyToReview": "Aucune PR à relire.",
    "prs.review": "Relire",
    "prs.reviewDisabled": "Relire désactivé : {reason}",
    "prs.staleShaPrefix": "SHA obsolète · ",
    "prs.toFix": "À corriger",
    "prs.toReview": "À relire",
    "prune.dismiss": "Masquer",
    "prune.dismissTip": "Masquer cette alerte sans supprimer le worktree",
    "prune.dismissing": "Masquage…",
    "prune.openFolder": "Ouvrir le dossier",
    "prune.openPathTip": "Ouvrir {path}",
    "prune.pathUnavailable": "Chemin du worktree indisponible",
    "queue.autoMergeBitbucketTip": "Auto-merge indisponible sur Bitbucket",
    "queue.autoMergeTip": "Activer ou désactiver le merge automatique des PR",
    "queue.autoPaused": "Auto en pause",
    "queue.autoReviewLocked": "Auto-review verrouillé",
    "queue.autoReviewLockedTip":
      "Auto-review verrouillé sur les dépôts publics",
    "queue.autoReviewOff": "Auto-review OFF",
    "queue.autoReviewTip": "Activer ou désactiver l'auto-review des PR",
    "queue.autoTicketsOff": "Auto-tickets OFF",
    "queue.autoTicketsTip":
      "Activer ou désactiver le lancement auto des tickets",
    "queue.capacity": "Capacité",
    "queue.empty": "File vide.",
    "queue.item": "Élément",
    "queue.launch": "Lancer",
    "queue.launchDisabled": "Lancer désactivé : {reason}",
    "queue.manualReason.autoMergeOff": "auto-merge OFF",
    "queue.manualReason.autoMergeUnavailable": "auto-merge indisponible",
    "queue.manualReason.autoRebaseLocked": "auto-rebase verrouillé",
    "queue.manualReason.autoRebaseOff": "auto-rebase OFF",
    "queue.manualReason.autoReviewLocked": "auto-review verrouillé",
    "queue.manualReason.autoReviewOff": "auto-review OFF",
    "queue.manualReason.autoTicketsOff": "auto-tickets OFF",
    "queue.pinTip": "Passer en #1",
    "queue.readyAuto": "Prêt (auto)",
    "queue.section": "File d'attente",
    "queue.unpinTip": "Retirer de la priorité #1",
    "queue.waiting": "En attente",
    "quickLaunch.agent": "Agent",
    "quickLaunch.branch": "Branche (optionnel)",
    "quickLaunch.branchPlaceholder": "Générée automatiquement si vide",
    "quickLaunch.folder": "Dossier",
    "quickLaunch.hint": "↵ lancer · esc annuler",
    "quickLaunch.modeMain": "main",
    "quickLaunch.modeWorktree": "Nouveau worktree",
    "quickLaunch.noProjects": "Aucun projet correspondant.",
    "quickLaunch.openForProject": "Lancer rapidement un agent dans {project}",
    "quickLaunch.openTip": "Lancer rapidement un agent",
    "quickLaunch.project": "Projet",
    "quickLaunch.projectSearchPlaceholder": "Filtrer les projets…",
    "quickLaunch.prompt": "Prompt (optionnel)",
    "quickLaunch.promptPlaceholder":
      "Laisser vide pour ouvrir l'agent et attendre la première instruction…",
    "quickLaunch.title": "Lancer un agent",
    "reply.placeholder": "Votre réponse à l'agent…",
    "settings.autoMerge": "Merge auto",
    "settings.autoMergeBitbucketTip": "Merge auto indisponible sur Bitbucket",
    "settings.autoMergeTip": "Activer ou désactiver le merge auto des PR",
    "settings.autoRebase": "Rebase auto",
    "settings.autoRebaseTip":
      "Activer ou désactiver le rebase auto en cas de conflit",
    "settings.autoRebaseUntrustedTip":
      "Rebase auto verrouillé sur les dépôts non fiables",
    "settings.autoReview": "Revues",
    "settings.autoReviewPublicTip":
      "Revues auto verrouillées sur les dépôts publics",
    "settings.autoReviewPublicUntrustedTip":
      "Revues auto verrouillées sur les dépôts publics ou non fiables",
    "settings.autoReviewTip": "Activer ou désactiver les revues auto des PR",
    "settings.autoReviewUntrustedTip":
      "Revues auto verrouillées sur les dépôts non fiables",
    "settings.autoTickets": "Tickets",
    "settings.autoTicketsTip":
      "Activer ou désactiver le lancement auto des tickets",
    "settings.automation": "Automatisation",
    "settings.bitbucket": "Bitbucket",
    "settings.cockpitRepo": "Dépôt du cockpit",
    "settings.feedback": "Retours",
    "settings.feedbackConfigTip": "Configuré sous [feedback] dans config.toml",
    "settings.general": "Général",
    "settings.globalCapacity": "Capacité globale",
    "settings.harnessRepo": "Dépôt du harnais",
    "settings.noRepos": "Aucun dépôt configuré.",
    "settings.notConfigured": "Non configuré",
    "settings.repos": "Dépôts",
    "settings.untrusted": "non fiable",
    "sidebar.clearSearch": "Effacer la recherche",
    "sidebar.empty": "Aucun travail suivi.",
    "sidebar.expandSidebar": "Déplier la barre latérale",
    "sidebar.hcDown": "Herdr Core indisponible",
    "sidebar.noMatches": "Aucun travail correspondant.",
    "sidebar.noState": "État du cockpit pas encore prêt",
    "sidebar.noTerminal": "Aucun terminal actif",
    "sidebar.otherSpaces": "Autres espaces",
    "sidebar.otherSpacesCollapseTip": "Replier les autres espaces",
    "sidebar.otherSpacesExpandTip": "Afficher les autres espaces",
    "sidebar.previewTitle": "Liste des travaux",
    "sidebar.searchPlaceholder": "Rechercher",
    "sidebar.stale": "État obsolète (> 15 min)",
    "sidebar.unreadableState": "state.json illisible",
    "spaces.asleep": "en veille",
    "spaces.connect": "Connecter",
    "spaces.connectFailed": "Connexion impossible.",
    "spaces.connected": "connectée",
    "spaces.connecting": "Connexion…",
    "spaces.copied": "Copié",
    "spaces.copy": "Copier",
    "spaces.detached": "(détachée)",
    "spaces.empty": "Aucun espace.",
    "spaces.heading": "Espaces",
    "spaces.indicatorWaiting": "En attente",
    "spaces.indicatorWorking": "En cours",
    "spaces.loading": "Chargement…",
    "spaces.logoutWarning":
      "Les agents s'arrêtent à la déconnexion. Cliquer pour corriger.",
    "spaces.needsLogin": "connexion requise : exécuter",
    "spaces.needsLoginTip":
      "{machine} nécessite une connexion : exécuter {command}. Cliquer pour copier.",
    "spaces.newSpace": "Nouvel espace",
    "spaces.newSpaceOn": "Nouvel espace sur {machine}",
    "spaces.newSpaceThere": "Nouvel espace ici",
    "spaces.previewTitle": "Espaces",
    "spaces.rebuilt": "reconstruite ·",
    "spaces.rebuiltTip":
      "Cette machine a été reconstruite ou remplacée. Cliquer pour se connecter à la nouvelle.",
    "spaces.thisComputer": "Cet ordinateur",
    "state.hcUnknown": "hc inconnu",
    "state.unsupportedVersion": "Version de state.json non prise en charge",
    "tab.launch": "À lancer",
    "tab.yours": "À toi",
    "tickets.blocked": "Bloqué",
    "tickets.blockedCount": "Bloqué ({count})",
    "tickets.emptyReady": "Aucun ticket prêt.",
    "tickets.fix": "Fix",
    "tickets.fixDisabled": "Fix désactivé : {reason}",
    "tickets.hideOthers": "Masquer autres",
    "tickets.others": "Autres",
    "tickets.ready": "Prêts",
    "tickets.running": "En cours",
    "tickets.runningWithReason": "En cours · {reason}",
    "tickets.showAll": "Tout voir ({count})",
    "tickets.terminal": "Terminal",
    "tickets.triage": "À trier",
    "tickets.triageAssign": "M'assigner",
    "tickets.triageAssignTip": "M'assigner cette issue sur GitHub",
    "tickets.triageAssigning": "Assignation…",
    "tickets.triageClose": "Fermer",
    "tickets.triageCloseTip": "Fermer cette issue (non planifiée) sur GitHub",
    "tickets.triageClosing": "Fermeture…",
    "tickets.triageInvalidTarget": "Cible de triage invalide",
    "tickets.triageSearchEmpty": "Aucun ticket correspondant.",
    "tickets.triageSearchPlaceholder": "Rechercher un ticket…",
    "tickets.triageUnknownError": "Échec de l'action de triage",
    "tickets.triageViewAllOnGitHub": "Voir les {count} sur GitHub ↗",
    "tickets.triageViewOneOnGitHub": "Voir 1 ticket sur GitHub ↗",
    "undo.badge": "ARRÊTÉ",
    "undo.bannerMessage":
      "{subject} marqué comme abandonné (non remis dans la file).",
    "undo.button": "Annuler",
    "undo.defaultSubject": "Travail",
    "undo.stopTip":
      "Interrompre l'agent et marquer le travail comme abandonné (annulable 5 s)",
    "undo.undoing": "Annulation…",
    "yours.decisions": "Décisions",
    "yours.draftPreserved": "Brouillon conservé",
    "yours.empty": "Rien en attente.",
    "yours.feedbackSection": "Retours à noter",
    "yours.noRecommendation": "Aucune recommandation",
    "yours.optionCount": "{count} options",
    "yours.optionCountOne": "1 option",
    "yours.pruneHeadline": "Impossible de supprimer le worktree : {reason}",
    "yours.pruneHeadlineDefault": "Impossible de supprimer le worktree.",
    "yours.question": "Question d'un agent",
    "yours.questions": "Questions d'agents",
    "yours.recommendedKeyOnly": "Recommandé : {key}",
    "yours.recommendedLine": "Recommandé : {key} · {label}",
    "yours.scopeLabel": "Portée",
    "yours.toHandle": "À traiter",
  },
};

const FULL_AUTO_BLOCKER_LABELS = {
  en: {
    p0_1_conditional_send_unproven:
      "P0-1: conditional hc send --if-question <fp> delivery is not proven in hc",
    p0_2_isolated_arbitrator_profile_unproven:
      "P0-2: isolated arbitrator profile without direct access to hc, Git, or inbox.md is not proven",
  },
  fr: {
    p0_1_conditional_send_unproven:
      "P0-1 : remise conditionnelle hc send --if-question <fp> non prouvée dans hc",
    p0_2_isolated_arbitrator_profile_unproven:
      "P0-2 : profil arbitre isolé sans accès direct à hc, Git ni inbox.md non prouvé",
  },
};

const INTERVENTION_REASON_COPY = {
  en: {
    fix_no_push: {
      description: "Fix finished without pushing a new commit to the PR",
      label: "Fix without push",
    },
    launch_uncertain: {
      description:
        "Uncertain launch: check whether the terminal is running before relaunching",
      label: "Uncertain launch",
    },
    review_no_verdict: {
      description: "Review finished without a verdict on the current SHA",
      label: "Review without verdict",
    },
    run_blocked: {
      description: "Agent reported blocked",
      label: "Blocked (blocked)",
    },
    run_no_change: {
      description: "Agent reported no_change",
      label: "No change (no_change)",
    },
    run_no_pr: {
      description: "Terminal finished without a linked PR or result file",
      label: "Finished without PR",
    },
    terminal_auth: {
      description: "Terminal waiting for authorization or authentication",
      label: "Authorization required",
    },
    terminal_blocked: {
      description: "Terminal waiting for a human reply to continue",
      label: "Blocked",
    },
    terminal_close_failed: {
      description: "Failed to close terminal",
      label: "Close failed",
    },
    terminal_error: {
      description:
        "Terminal stopped with an error; check output before resuming",
      label: "Error",
    },
    terminal_not_found: {
      description:
        "Terminal not found in hc; check progress before relaunching or closing",
      label: "Terminal not found",
    },
    terminal_question: {
      description: "Agent is asking a question and waiting for your reply",
      label: "Agent question",
    },
    terminal_trust: {
      description: "Terminal waiting for folder trust confirmation",
      label: "Trust required",
    },
  },
  fr: {
    fix_no_push: {
      description: "Correctif terminé sans nouveau commit poussé sur la PR",
      label: "Fix sans push",
    },
    launch_uncertain: {
      description:
        "Lancement incertain : vérifier si le terminal tourne avant de relancer",
      label: "Lancement incertain",
    },
    review_no_verdict: {
      description: "Review terminée sans verdict sur le SHA courant",
      label: "Review sans verdict",
    },
    run_blocked: {
      description: "Résultat blocked déclaré par l'agent",
      label: "Bloqué (blocked)",
    },
    run_no_change: {
      description: "Résultat no_change déclaré par l'agent",
      label: "Sans changement (no_change)",
    },
    run_no_pr: {
      description: "Terminal terminé sans PR liée ni fichier résultat",
      label: "Terminé sans PR",
    },
    terminal_auth: {
      description: "Terminal en attente d'autorisation ou d'authentification",
      label: "Autorisation requise",
    },
    terminal_blocked: {
      description: "Terminal en attente d'une réponse humaine pour continuer",
      label: "Bloqué",
    },
    terminal_close_failed: {
      description: "Échec de la fermeture du terminal",
      label: "Fermeture échouée",
    },
    terminal_error: {
      description:
        "Terminal arrêté sur une erreur ; vérifier la sortie avant de reprendre",
      label: "En erreur",
    },
    terminal_not_found: {
      description:
        "Terminal introuvable dans hc ; vérifier l'avancement avant de relancer ou fermer",
      label: "Terminal introuvable",
    },
    terminal_question: {
      description: "L'agent pose une question et attend une réponse",
      label: "Question de l'agent",
    },
    terminal_trust: {
      description: "Terminal en attente de validation de confiance du dossier",
      label: "Confiance requise",
    },
  },
};

const RUN_REASON_CODES = new Set([
  "run_no_pr",
  "run_no_change",
  "run_blocked",
  "review_no_verdict",
  "fix_no_push",
  "terminal_not_found",
  "launch_uncertain",
  "terminal_close_failed",
]);

function collapse(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(value, maxLength) {
  if (value.length <= maxLength) return value;
  return maxLength <= 1
    ? value.slice(0, maxLength)
    : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

export function normalizeLocale(raw) {
  if (typeof raw !== "string") return DEFAULT_LOCALE;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return DEFAULT_LOCALE;
  const match = PRIMARY_SUBTAG_RE.exec(cleaned);
  if (match?.[1] === "en") return "en";
  if (match?.[1] === "fr") return "fr";
  return DEFAULT_LOCALE;
}

export function detectRuntimeLocale(getIntlLocale = null) {
  try {
    const raw =
      typeof getIntlLocale === "function"
        ? getIntlLocale()
        : Intl.DateTimeFormat().resolvedOptions().locale;
    return normalizeLocale(raw);
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function parseAppleLanguages(raw) {
  if (typeof raw !== "string") return null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === "(" || trimmed === ")") continue;
    const quoted = QUOTED_APPLE_LANG_RE.exec(trimmed);
    if (quoted?.[1]) return quoted[1];
    const bare = BARE_APPLE_LANG_RE.exec(trimmed);
    if (bare?.[1]) return bare[1];
  }
  return null;
}

export async function detectMacOsLocale(execFn, getIntlLocale = null) {
  if (typeof execFn === "function") {
    try {
      const langs = await execFn("defaults", ["read", "-g", "AppleLanguages"], {
        timeout: 2_000,
      });
      if (langs?.code === 0) {
        const first = parseAppleLanguages(langs.stdout);
        if (first) return normalizeLocale(first);
      }
    } catch {
      // Fall through to AppleLocale or runtime locale.
    }
    try {
      const locale = await execFn("defaults", ["read", "-g", "AppleLocale"], {
        timeout: 2_000,
      });
      if (locale?.code === 0 && typeof locale.stdout === "string") {
        const trimmed = locale.stdout.trim();
        if (trimmed) return normalizeLocale(trimmed);
      }
    } catch {
      // Fall through to runtime locale.
    }
  }
  return detectRuntimeLocale(getIntlLocale);
}

export function msg(locale, key, params = null) {
  const lang = normalizeLocale(locale);
  const template = MESSAGES[lang]?.[key] ?? MESSAGES.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : match,
  );
}

export function getTabs(locale = DEFAULT_LOCALE) {
  return [
    { id: "yours", label: msg(locale, "tab.yours") },
    { id: "launch", label: msg(locale, "tab.launch") },
  ];
}

export function getCategoryMeta(locale = DEFAULT_LOCALE) {
  return {
    decision: {
      actionable: true,
      id: "decision",
      label: msg(locale, "category.decision"),
    },
    external_wait: {
      actionable: false,
      id: "external_wait",
      label: msg(locale, "category.external_wait"),
    },
    human_action: {
      actionable: true,
      id: "human_action",
      label: msg(locale, "category.human_action"),
    },
    validation: {
      actionable: true,
      id: "validation",
      label: msg(locale, "category.validation"),
    },
  };
}

export function formatQueueWait(entry, locale = DEFAULT_LOCALE) {
  const wait = entry?.wait;
  const lang = normalizeLocale(locale);
  if (wait && typeof wait === "object") {
    if (wait.code === "paused") {
      return lang === "fr" ? "Pause active" : "Paused";
    }
    if (wait.code === "source_unavailable") {
      return lang === "fr" ? "Source indisponible" : "Source unavailable";
    }
    if (wait.code === "global_cap_reached") {
      return lang === "fr"
        ? `Plafond ce Mac atteint (${wait.active}/${wait.max_active})`
        : `Machine cap reached (${wait.active}/${wait.max_active})`;
    }
    if (wait.code === "repo_cap_reached") {
      return lang === "fr"
        ? `Plafond dépôt atteint (${wait.active}/${wait.max_active})`
        : `Repo cap reached (${wait.active}/${wait.max_active})`;
    }
  }
  return entry?.wait_reason ?? msg(lang, "queue.waiting");
}

function formatTerminationNote(reason, lang) {
  const termReason = collapse(reason.termination_reason);
  const exitCode = reason.exit_code;
  const signal = reason.signal;
  if (termReason === "killed" && typeof signal === "number") {
    return lang === "fr"
      ? `tué par signal ${signal}`
      : `killed by signal ${signal}`;
  }
  if (typeof exitCode === "number") {
    return lang === "fr"
      ? `code de sortie ${exitCode}`
      : `exit code ${exitCode}`;
  }
  if (typeof signal === "number") {
    return `signal ${signal}`;
  }
  if (!termReason) return null;
  return lang === "fr" ? `motif ${termReason}` : `reason ${termReason}`;
}

function formatReasonTitle(key, itemTitle, reasonLabel) {
  const cleanKey = key ? truncate(collapse(key), MAX_KEY_LEN) : "";
  const cleanReason = truncate(collapse(reasonLabel), MAX_SUFFIX_LEN);
  const cleanItem = itemTitle ? collapse(itemTitle) : "";
  const lead = cleanKey
    ? `${cleanKey}${TITLE_KEY_SEP}${cleanReason}`
    : cleanReason;
  if (!cleanItem) return truncate(lead, MAX_HUMAN_TITLE_LEN);
  const full = `${lead}${TITLE_REASON_SEP}${cleanItem}`;
  if (full.length <= MAX_HUMAN_TITLE_LEN) return full;
  const budget = MAX_HUMAN_TITLE_LEN - lead.length - TITLE_REASON_SEP.length;
  if (budget >= MIN_TITLE_BUDGET) {
    return `${lead}${TITLE_REASON_SEP}${truncate(cleanItem, budget)}`;
  }
  return truncate(lead, MAX_HUMAN_TITLE_LEN);
}

function appendReasonContext(base, detail) {
  const cleanBase = collapse(base).replace(/\.$/, "");
  if (!detail) return `${truncate(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
  const full = `${cleanBase} (${detail}).`;
  if (full.length <= MAX_HUMAN_BODY_LEN) return full;
  const budget = MAX_HUMAN_BODY_LEN - cleanBase.length - CONTEXT_WRAPPER_LEN;
  if (budget >= MIN_DETAIL_BUDGET) {
    return `${cleanBase} (${truncate(detail, budget)}).`;
  }
  return `${truncate(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
}

function formatReasonDetail(reason, includeStatus, lang) {
  const detail = collapse(reason.detail);
  const isSummaryOnly =
    (reason.code === "run_blocked" ||
      reason.code === "run_no_change" ||
      reason.code === "terminal_close_failed") &&
    detail.length > 0;
  if (isSummaryOnly) return detail;
  const parts = [];
  const termination = formatTerminationNote(reason, lang);
  if (termination) parts.push(termination);
  const status = collapse(reason.terminal_status);
  if (includeStatus && status) {
    parts.push(lang === "fr" ? `statut ${status}` : `status ${status}`);
  }
  const meta = parts.join(", ");
  if (meta && detail) {
    return lang === "fr" ? `${meta} : ${detail}` : `${meta}: ${detail}`;
  }
  return detail || meta || null;
}

export function formatInterventionSummary(item, locale = DEFAULT_LOCALE) {
  const fallback = {
    body: item?.body ?? "",
    title: item?.title ?? "",
  };
  const reason = item?.reason;
  if (
    !reason ||
    typeof reason !== "object" ||
    typeof reason.code !== "string"
  ) {
    return fallback;
  }
  const lang = normalizeLocale(locale);
  if (reason.code === "product_decision") {
    return fallback;
  }
  if (reason.code === "worktree_prune_failed") {
    const rawPath = item?.prune_failure?.path ?? "";
    const parts = rawPath.split("/").filter(Boolean);
    const name = parts[parts.length - 1] || rawPath;
    if (!name) return fallback;
    const suffix = lang === "fr" ? " — Échec wt prune" : " — wt prune failed";
    const prefix = "Worktree ";
    const maxNameLen = MAX_HUMAN_TITLE_LEN - prefix.length - suffix.length;
    const pathPrefix = lang === "fr" ? "Worktree : " : "Worktree: ";
    const bodyReason = item?.prune_failure?.reason ?? "";
    return {
      body: bodyReason
        ? `${bodyReason}\n${pathPrefix}${rawPath}`
        : fallback.body,
      title: `${prefix}${truncate(name, maxNameLen)}${suffix}`,
    };
  }
  const copy =
    INTERVENTION_REASON_COPY[lang]?.[reason.code] ??
    (reason.code === "terminal_status" && reason.terminal_status
      ? {
          description:
            lang === "fr"
              ? `Terminal en état ${reason.terminal_status} ; intervention humaine requise`
              : `Terminal in ${reason.terminal_status} state; human intervention required`,
          label: reason.terminal_status,
        }
      : null);
  if (!copy) return fallback;
  const rawKey = reason.work_key || "";
  const key = rawKey && rawKey !== item?.terminal_id ? rawKey : "";
  const preserveBody =
    typeof item?.body === "string" &&
    item.body.trim().length > 0 &&
    (reason.code === "terminal_question" ||
      (Array.isArray(item?.options) && item.options.length > 0) ||
      item.body.includes("\n"));
  const detail = formatReasonDetail(
    reason,
    RUN_REASON_CODES.has(reason.code),
    lang,
  );
  return {
    body: preserveBody
      ? item.body
      : appendReasonContext(copy.description, detail),
    title: formatReasonTitle(key, reason.work_title ?? null, copy.label),
  };
}

export function formatActivityEvent(event, locale = DEFAULT_LOCALE) {
  const key = `activity.event.${event}`;
  const label = msg(locale, key);
  return label === key ? String(event ?? "") : label;
}

export function formatActivityReason(entry, locale = DEFAULT_LOCALE) {
  const reason = entry?.reason;
  const key = `activity.reason.${reason}`;
  const label = msg(locale, key);
  return label === key ? String(reason ?? "") : label;
}

export function formatFullAutoBlockers(arbitrator, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  const table = FULL_AUTO_BLOCKER_LABELS[lang] ?? FULL_AUTO_BLOCKER_LABELS.en;
  const codes = arbitrator?.full_auto_blocker_codes;
  if (Array.isArray(codes) && codes.length > 0) {
    return codes.map((code, index) => {
      if (typeof code === "string" && table[code]) return table[code];
      const fallback = arbitrator?.full_auto_blockers?.[index];
      return typeof fallback === "string" && fallback.length > 0
        ? fallback
        : String(code);
    });
  }
  const blockers = arbitrator?.full_auto_blockers;
  if (Array.isArray(blockers) && blockers.length > 0) {
    return blockers;
  }
  return Object.values(table);
}

const DELIVERY_STATUS_KEYS = {
  applied: "delivery.applied",
  pending: "delivery.pending",
  sending: "delivery.sending",
  sent: "delivery.sent",
  stale: "delivery.stale",
  uncertain: "delivery.uncertain",
};

export function formatDeliveryStatus(state, locale = DEFAULT_LOCALE) {
  if (typeof state !== "string") return null;
  const trimmed = state.trim();
  if (!trimmed || trimmed === "none") return null;
  const key = DELIVERY_STATUS_KEYS[trimmed] ?? "delivery.unknown";
  return msg(locale, key);
}

export function formatEmptyState(
  parsed,
  locale = DEFAULT_LOCALE,
  refreshing = false,
) {
  const lang = normalizeLocale(locale);
  const isMissing =
    !parsed || parsed.kind === "missing" || parsed.kind === "loading";
  const actionLabel = msg(
    lang,
    refreshing ? "empty.refreshing" : "empty.refreshReadOnly",
  );
  if (isMissing) {
    return {
      actionLabel,
      body: msg(lang, "empty.noStateBody"),
      title: msg(lang, "empty.noStateTitle"),
    };
  }
  const unsupported =
    parsed.error === msg(lang, "state.unsupportedVersion") ||
    parsed.error === msg("en", "state.unsupportedVersion") ||
    parsed.error === msg("fr", "state.unsupportedVersion");
  return {
    actionLabel,
    body: msg(
      lang,
      unsupported ? "empty.unsupportedVersionBody" : "empty.jsonError",
    ),
    title: msg(lang, "empty.unreadableTitle"),
  };
}

const ACTION_ERROR_COPY = {
  en: {
    arbitrate: {
      conflict: "Pending requests changed. Refresh before preparing proposals.",
      error: "Could not start the arbitrator. Check Herdr Core and try again.",
      uncertain:
        "Arbitrator launch status is uncertain. Refresh and check open terminals.",
    },
    close: {
      conflict:
        "This terminal changed state. Refresh to see its current status.",
      error: "Could not close the terminal. Refresh and try again.",
      uncertain:
        "Could not confirm whether the terminal closed. Refresh to check.",
    },
    config: {
      conflict: "Settings changed elsewhere. Refresh before updating again.",
      error: "Could not save the setting. Try again.",
      uncertain:
        "Settings update status is uncertain. Refresh to verify the current state.",
    },
    default: {
      conflict: "State changed since the last refresh. Refresh and try again.",
      error: "The action could not be completed. Refresh and try again.",
      uncertain: "Action status is uncertain. Refresh to verify the result.",
    },
    dismiss: {
      conflict: "This alert is no longer active. Refresh to update the list.",
      error: "Could not dismiss this alert. Try again.",
      uncertain:
        "Dismiss status is uncertain. Refresh to check whether it cleared.",
    },
    feedback: {
      conflict: "This feedback item changed. Refresh and try again.",
      error:
        "Could not complete the feedback action. Check your configuration or connection and try again.",
      uncertain:
        "Feedback action status is uncertain. Refresh to verify the result.",
    },
    fix: {
      conflict:
        "This pull request changed since the last refresh. Refresh before launching a fix.",
      error: "Could not launch the fix agent. Check Herdr Core and try again.",
      uncertain:
        "Fix launch status is uncertain. Refresh and check open terminals before retrying.",
    },
    interrupt: {
      conflict:
        "This terminal changed state. Refresh to see its current status.",
      error: "Could not stop the terminal. Refresh and try again.",
      uncertain:
        "Could not confirm whether the terminal stopped. Refresh to check.",
    },
    launch: {
      conflict:
        "This item changed since the last refresh. Refresh before launching.",
      error: "Could not launch the agent. Check Herdr Core and try again.",
      uncertain:
        "Launch status is uncertain. Refresh and check open terminals before retrying.",
    },
    open_folder: {
      conflict: "Could not open this folder. Check that the worktree exists.",
      error: "Could not open this folder. Check that the worktree exists.",
      uncertain: "Could not confirm that the folder opened. Try again.",
    },
    product: {
      conflict: "This decision changed in inbox.md. Refresh before confirming.",
      error:
        "Could not record the decision in inbox.md. Refresh and try again.",
      uncertain:
        "Decision write status is uncertain. Refresh to verify inbox.md.",
    },
    refresh: {
      conflict:
        "Could not refresh cockpit state. Check your connection and try again.",
      error:
        "Could not refresh cockpit state. Check your connection and try again.",
      uncertain: "Refresh timed out. Try refreshing again.",
    },
    reply: {
      conflict: "This request is no longer current. Refresh before replying.",
      error: "Could not send your reply. Check Terminal or try again.",
      uncertain: "Uncertain delivery — use Confirm retry or open Terminal.",
    },
    restore: {
      conflict:
        "This run already changed and could not be undone. Refresh to check its status.",
      error: "Could not undo the stop action. Refresh to check its status.",
      uncertain: "Undo status is uncertain. Refresh to verify the run status.",
    },
    resume: {
      conflict: "This terminal changed state. Refresh before resuming.",
      error: "Could not requeue the work item. Refresh and try again.",
      uncertain: "Resume status is uncertain. Refresh to check the terminal.",
    },
    triage: {
      conflict:
        "This issue already changed on GitHub. Refresh to see the latest status.",
      error:
        "Could not update this issue on GitHub. Check your permissions or connection and try again.",
      uncertain:
        "Triage status is uncertain. Refresh to check whether the change applied.",
    },
  },
  fr: {
    arbitrate: {
      conflict:
        "Les demandes en attente ont changé. Actualisez avant de préparer des propositions.",
      error:
        "Impossible de démarrer l'arbitre. Vérifiez Herdr Core et réessayez.",
      uncertain:
        "Lancement de l'arbitre incertain. Actualisez et vérifiez les terminaux ouverts.",
    },
    close: {
      conflict:
        "L'état de ce terminal a changé. Actualisez pour voir son statut actuel.",
      error: "Impossible de fermer le terminal. Actualisez et réessayez.",
      uncertain:
        "Impossible de confirmer la fermeture du terminal. Actualisez pour vérifier.",
    },
    config: {
      conflict:
        "Les réglages ont changé ailleurs. Actualisez avant de réessayer.",
      error: "Impossible d'enregistrer le réglage. Réessayez.",
      uncertain:
        "Mise à jour des réglages incertaine. Actualisez pour vérifier l'état actuel.",
    },
    default: {
      conflict:
        "L'état a changé depuis la dernière actualisation. Actualisez et réessayez.",
      error: "L'action n'a pas pu aboutir. Actualisez et réessayez.",
      uncertain: "Résultat de l'action incertain. Actualisez pour vérifier.",
    },
    dismiss: {
      conflict:
        "Cette alerte n'est plus active. Actualisez pour mettre à jour la liste.",
      error: "Impossible de masquer cette alerte. Réessayez.",
      uncertain:
        "Masquage incertain. Actualisez pour vérifier si l'alerte a disparu.",
    },
    feedback: {
      conflict: "Ce retour a changé. Actualisez et réessayez.",
      error:
        "Impossible de traiter ce retour. Vérifiez votre configuration ou votre connexion et réessayez.",
      uncertain: "Statut du retour incertain. Actualisez pour vérifier.",
    },
    fix: {
      conflict:
        "Cette PR a changé depuis la dernière actualisation. Actualisez avant de lancer un correctif.",
      error:
        "Impossible de lancer l'agent de correction. Vérifiez Herdr Core et réessayez.",
      uncertain:
        "Lancement du correctif incertain. Actualisez et vérifiez les terminaux ouverts avant de relancer.",
    },
    interrupt: {
      conflict:
        "L'état de ce terminal a changé. Actualisez pour voir son statut actuel.",
      error: "Impossible d'arrêter le terminal. Actualisez et réessayez.",
      uncertain:
        "Impossible de confirmer l'arrêt du terminal. Actualisez pour vérifier.",
    },
    launch: {
      conflict:
        "Cet élément a changé depuis la dernière actualisation. Actualisez avant de lancer.",
      error: "Impossible de lancer l'agent. Vérifiez Herdr Core et réessayez.",
      uncertain:
        "Lancement incertain. Actualisez et vérifiez les terminaux ouverts avant de relancer.",
    },
    open_folder: {
      conflict:
        "Impossible d'ouvrir ce dossier. Vérifiez que le worktree existe encore.",
      error:
        "Impossible d'ouvrir ce dossier. Vérifiez que le worktree existe encore.",
      uncertain: "Impossible de confirmer l'ouverture du dossier. Réessayez.",
    },
    product: {
      conflict:
        "Cette décision a changé dans inbox.md. Actualisez avant de confirmer.",
      error:
        "Impossible d'enregistrer la décision dans inbox.md. Actualisez et réessayez.",
      uncertain:
        "Enregistrement de la décision incertain. Actualisez pour vérifier inbox.md.",
    },
    refresh: {
      conflict:
        "Impossible d'actualiser l'état du cockpit. Vérifiez votre connexion et réessayez.",
      error:
        "Impossible d'actualiser l'état du cockpit. Vérifiez votre connexion et réessayez.",
      uncertain: "L'actualisation a expiré. Réessayez.",
    },
    reply: {
      conflict: "Cette demande est obsolète. Actualisez avant de répondre.",
      error:
        "Impossible d'envoyer votre réponse. Vérifiez Terminal ou réessayez.",
      uncertain:
        "Envoi incertain — utilisez Confirmer renvoi ou ouvrez Terminal.",
    },
    restore: {
      conflict:
        "L'exécution a déjà changé et ne peut plus être annulée. Actualisez pour voir son statut.",
      error:
        "Impossible d'annuler l'arrêt. Actualisez pour vérifier l'état actuel.",
      uncertain:
        "Annulation incertaine. Actualisez pour vérifier l'état de l'exécution.",
    },
    resume: {
      conflict:
        "L'état de ce terminal a changé. Actualisez avant de reprendre.",
      error:
        "Impossible de remettre le travail dans la file. Actualisez et réessayez.",
      uncertain: "Reprise incertaine. Actualisez pour vérifier le terminal.",
    },
    triage: {
      conflict:
        "Cette issue a déjà changé sur GitHub. Actualisez pour voir son dernier état.",
      error:
        "Impossible de mettre à jour cette issue sur GitHub. Vérifiez vos droits ou votre connexion et réessayez.",
      uncertain:
        "Statut du triage incertain. Actualisez pour vérifier si l'action a abouti.",
    },
  },
};

const TIMEOUT_ERROR_RE = /\btimed?\s*out\b/i;

export function actionFromCommand(cmd, args = []) {
  if (cmd === "cockpit-config") return "config";
  if (cmd === "open") return "open_folder";
  if (cmd !== "cockpit-tick") return "default";
  const list = Array.isArray(args) ? args : [];
  const sub = list[0];
  if (sub === "once") return "refresh";
  if (sub === "launch" || sub === "quick-launch") return "launch";
  if (sub === "fix") return "fix";
  if (sub === "arbitrate") return "arbitrate";
  if (sub === "decide" || sub === "defer") return "product";
  if (sub === "reply") return "reply";
  if (sub === "interrupt") return "interrupt";
  if (sub === "restore") return "restore";
  if (sub === "dismiss") return "dismiss";
  if (sub === "feedback") return "feedback";
  if (sub === "triage") return "triage";
  if (sub === "close") {
    const stateIdx = list.indexOf("--state");
    if (stateIdx >= 0 && list[stateIdx + 1] === "to_resume") {
      return "resume";
    }
    return "close";
  }
  return "default";
}

function extractRawErrorDetail(result) {
  if (!result || typeof result !== "object") return null;
  const fromError =
    result.error instanceof Error
      ? result.error.message
      : typeof result.error === "string"
        ? result.error
        : result.error !== null && result.error !== undefined
          ? String(result.error)
          : "";
  const raw = collapse(result.stderr || result.stdout || fromError);
  if (!raw) return null;
  return truncate(raw, 200);
}

export function formatActionError(action, result, locale = DEFAULT_LOCALE) {
  const lang = normalizeLocale(locale);
  const table = ACTION_ERROR_COPY[lang] ?? ACTION_ERROR_COPY.en;
  const entry = (typeof action === "string" && table[action]) || table.default;
  const code = typeof result?.code === "number" ? result.code : null;
  const detail = extractRawErrorDetail(result);
  const isTimeout =
    code === null && Boolean(detail && TIMEOUT_ERROR_RE.test(detail));
  if (code === 5) {
    return {
      detail,
      level: "warn",
      message: entry.conflict,
    };
  }
  if (code === 6 || isTimeout) {
    return {
      detail,
      level: "warn",
      message: entry.uncertain,
    };
  }
  return {
    detail,
    level: "error",
    message: entry.error,
  };
}

const FEEDBACK_SENTENCE_CLAUSES = {
  en: {
    fix_no_push: {
      bare: "A fix finished without pushing",
      tail: "a fix finished without pushing",
    },
    intervention_recurring: {
      bare: "The agent needed an intervention",
      tail: "the agent needed an intervention",
    },
    launch_uncertain: {
      bare: "Launching the agent stayed uncertain",
      tail: "launching the agent stayed uncertain",
    },
    post_pr_fix_cycle: {
      bare: "The agent had to rerun CI fixes",
      prLead: "After PR ",
      tail: "the agent had to rerun CI fixes",
    },
    prune_failed: {
      bare: "Removing the worktree failed",
      tail: "removing the worktree failed",
    },
    review_no_verdict: {
      bare: "A review finished without a verdict",
      tail: "a review finished without a verdict",
    },
    run_blocked: {
      bare: "The agent got blocked",
      tail: "the agent got blocked",
    },
    run_no_change: {
      bare: "The agent stopped with no changes",
      tail: "the agent stopped with no changes",
    },
    run_no_pr: {
      bare: "The agent finished without opening a PR",
      tail: "the agent finished without opening a PR",
    },
    source_error: {
      bare: "Syncing failed",
      tail: "syncing failed",
    },
    terminal_auth: {
      bare: "The terminal asked for authentication",
      tail: "the terminal asked for authentication",
    },
    terminal_blocked: {
      bare: "The terminal got stuck waiting for input",
      tail: "the terminal got stuck waiting for input",
    },
    terminal_close_failed: {
      bare: "Closing the terminal failed",
      tail: "closing the terminal failed",
    },
    terminal_error: {
      bare: "The terminal hit an error",
      tail: "the terminal hit an error",
    },
    terminal_not_found: {
      bare: "The agent terminal disappeared",
      tail: "the agent terminal disappeared",
    },
    terminal_status: {
      bare: "The terminal needed attention",
      tail: "the terminal needed attention",
    },
    terminal_trust: {
      bare: "The terminal asked for trust confirmation",
      tail: "the terminal asked for trust confirmation",
    },
  },
  fr: {
    fix_no_push: {
      bare: "Une correction s’est terminée sans push",
      tail: "une correction s’est terminée sans push",
    },
    intervention_recurring: {
      bare: "L’agent a eu besoin d’une intervention",
      tail: "l’agent a eu besoin d’une intervention",
    },
    launch_uncertain: {
      bare: "Le lancement de l’agent est resté incertain",
      tail: "le lancement de l’agent est resté incertain",
    },
    post_pr_fix_cycle: {
      bare: "L’agent a dû relancer des corrections de CI",
      prLead: "Après la PR ",
      tail: "l’agent a dû relancer des corrections de CI",
    },
    prune_failed: {
      bare: "La suppression du worktree a échoué",
      tail: "la suppression du worktree a échoué",
    },
    review_no_verdict: {
      bare: "Une revue s’est terminée sans verdict",
      tail: "une revue s’est terminée sans verdict",
    },
    run_blocked: {
      bare: "L’agent s’est retrouvé bloqué",
      tail: "l’agent s’est retrouvé bloqué",
    },
    run_no_change: {
      bare: "L’agent s’est arrêté sans modification",
      tail: "l’agent s’est arrêté sans modification",
    },
    run_no_pr: {
      bare: "L’agent a terminé sans ouvrir de PR",
      tail: "l’agent a terminé sans ouvrir de PR",
    },
    source_error: {
      bare: "La synchronisation a échoué",
      tail: "la synchronisation a échoué",
    },
    terminal_auth: {
      bare: "Le terminal a demandé une authentification",
      tail: "le terminal a demandé une authentification",
    },
    terminal_blocked: {
      bare: "Le terminal s’est bloqué en attendant une action",
      tail: "le terminal s’est bloqué en attendant une action",
    },
    terminal_close_failed: {
      bare: "La fermeture du terminal a échoué",
      tail: "la fermeture du terminal a échoué",
    },
    terminal_error: {
      bare: "Le terminal a rencontré une erreur",
      tail: "le terminal a rencontré une erreur",
    },
    terminal_not_found: {
      bare: "Le terminal de l’agent a disparu",
      tail: "le terminal de l’agent a disparu",
    },
    terminal_status: {
      bare: "Le terminal a demandé votre attention",
      tail: "le terminal a demandé votre attention",
    },
    terminal_trust: {
      bare: "Le terminal a demandé de confirmer la confiance",
      tail: "le terminal a demandé de confirmer la confiance",
    },
  },
};

export function formatFeedbackSentenceParts(
  motif,
  { count = 1, isPr = false, ref = "" } = {},
  locale = DEFAULT_LOCALE,
) {
  const lang = normalizeLocale(locale);
  const table = FEEDBACK_SENTENCE_CLAUSES[lang] ?? FEEDBACK_SENTENCE_CLAUSES.en;
  const clause = table[motif] ?? table.intervention_recurring;
  const timesSuffix =
    count > 1 ? (lang === "fr" ? ` ${count} fois.` : ` ${count} times.`) : ".";
  const cleanRef = collapse(ref);
  if (cleanRef.length === 0) {
    const fullText = `${clause.bare}${timesSuffix}`;
    return {
      fullText,
      linkLabel: "",
      prefix: fullText,
      suffix: "",
    };
  }
  const prefix =
    isPr && clause.prLead ? clause.prLead : lang === "fr" ? "Sur " : "On ";
  const suffix = `, ${clause.tail}${timesSuffix}`;
  return {
    fullText: `${prefix}${cleanRef}${suffix}`,
    linkLabel: cleanRef,
    prefix,
    suffix,
  };
}

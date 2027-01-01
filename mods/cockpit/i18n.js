export const DEFAULT_LOCALE = "en";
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
    "arbitrator.disabledReason": "With confirmation disabled: {reason}",
    "arbitrator.drawerTitle": "Arbitrator · per repo",
    "arbitrator.fullAutoLocked": "Full auto (locked)",
    "arbitrator.fullAutoPrereqs": "Full auto locked — P0 prerequisites:",
    "arbitrator.preparing": "Preparing…",
    "arbitrator.repo": "Repo",
    "arbitrator.withConfirm": "With confirmation",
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
      "Only non-arbitrable CLI interventions are open for {repo} (use Reply, Resume, or Close)",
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
    "empty.jsonError": "JSON read error.",
    "empty.noStateBody":
      "Run `cockpit-tick once --read-only --json` or click Refresh to generate the projection.",
    "empty.noStateTitle": "NO STATE — state.json not found",
    "empty.refreshReadOnly": "Refresh (read-only)",
    "empty.refreshing": "Reading…",
    "empty.unreadableTitle": "state.json unreadable",
    "feedback.autoAttached": "Auto-attached: {fields}",
    "feedback.create": "Create",
    "feedback.created": "Issue created in {repo}",
    "feedback.creating": "Creating…",
    "feedback.dismiss": "Dismiss",
    "feedback.dismissTip":
      "Dismiss this feedback candidate without opening an issue",
    "feedback.dismissing": "Dismissing…",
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
    "feedback.noteLabel": "Note",
    "feedback.notePlaceholder": "Optional short note…",
    "feedback.openIssue": "Open issue…",
    "feedback.openLink": "Open issue",
    "feedback.reportIssue": "Report issue…",
    "feedback.section": "Feedback to capture",
    "feedback.suggestedCockpit": "Suggested: Cockpit",
    "feedback.suggestedHarness": "Suggested: Harness",
    "feedback.targetCockpit": "Cockpit ({repo})",
    "feedback.targetCurrentRepo": "Current repo ({repo})",
    "feedback.targetHarness": "Harness ({repo})",
    "feedback.targetHarnessUnconfigured":
      "Harness (configure feedback.harness_repo)",
    "feedback.targetLabel": "Target",
    "feedback.titleLabel": "Title",
    "feedback.titlePlaceholder": "Issue title…",
    "fix.changesRequested": "Changes requested",
    "fix.comments": "{count} comments",
    "fix.conflict": "Conflict",
    "fix.seeForge": "see forge",
    "header.activeAgentsTip": "Active agents on this Mac ({active}/{max})",
    "header.activity": "Activity",
    "header.activityTip": "Toggle automatic activity timeline",
    "header.auto": "Auto",
    "header.autoActiveTip": "Auto active — click to pause",
    "header.autoPausedTip": "Auto paused — click to enable",
    "header.autoStarting": "Auto…",
    "header.configUpdating": "Configuration update in progress…",
    "header.confirming": "Confirming…",
    "header.paused": "Paused",
    "header.pausing": "Pausing…",
    "header.refresh": "Refresh",
    "header.refreshTip": "Refresh · updated {age}",
    "intervention.cli": "CLI",
    "intervention.cliBlocked": "CLI blocked",
    "intervention.closeRun": "Close",
    "intervention.closeRunTip":
      "Close terminal and abandon the run (abandoned)",
    "intervention.closing": "Closing…",
    "intervention.confirmRetry": "Confirm retry",
    "intervention.delivery": "Delivery: {state}",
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
    "intervention.terminalMissing": "Terminal missing",
    "launch.blocked": "Blocked: {reason}",
    "launch.launch": "Launch",
    "launch.launchAgent": "Launch {agent}",
    "launch.launching": "Launching…",
    "launch.profile": "Profile",
    "launch.prompt": "Prompt",
    "launch.promptFallback": "Default prompt, without repository additions",
    "launch.promptInvalidResponse": "Invalid preview response",
    "launch.promptLoading": "Loading final prompt…",
    "lost.relaunchable": "Relaunchable",
    "lost.tooltip": "Terminal missing · Relaunchable",
    "lost.unknownTerminal": "Unknown terminal",
    "notice.checkCli": "check CLI",
    "notice.commandFailed": "{cmd} exited with code {code}",
    "notice.firstMessageUnconfirmed":
      "Session {terminalId} opened — first message not confirmed ({reason}).",
    "notice.openFolderFailed": "Unable to open {path}",
    "notice.uncertainDelivery":
      "Uncertain delivery — use Confirm retry or Focus CLI.",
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
    "queue.launch": "Launch",
    "queue.launchDisabled": "Launch disabled: {reason}",
    "queue.pinTip": "Move to #1",
    "queue.readyAuto": "Ready (auto)",
    "queue.section": "Queue",
    "queue.unpinTip": "Remove from #1 priority",
    "queue.waiting": "Waiting",
    "reply.placeholder": "Your reply to the agent…",
    "sidebar.clearSearch": "Clear search",
    "sidebar.empty": "No active work items.",
    "sidebar.hcDown": "Herdr Core unavailable",
    "sidebar.noMatches": "No matching work items.",
    "sidebar.noState": "state.json not found",
    "sidebar.noTerminal": "No live terminal",
    "sidebar.previewTitle": "Work list",
    "sidebar.searchPlaceholder": "Search",
    "sidebar.stale": "Stale state (> 15 min)",
    "sidebar.unreadableState": "state.json unreadable",
    "state.hcUnknown": "hc unknown",
    "state.unsupportedVersion": "Unsupported state.json version",
    "tab.arbitrer": "Arbitrate",
    "tab.file": "Queue",
    "tab.prs": "PRs",
    "tab.tickets": "Tickets",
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
    "tickets.triageUnknownError": "Triage action failed",
    "undo.badge": "STOPPED",
    "undo.bannerMessage": "{subject} marked as abandoned (not requeued).",
    "undo.button": "Undo",
    "undo.defaultSubject": "Work item",
    "undo.stopTip":
      "Interrupt agent and mark work as abandoned (undoable for 5 s)",
    "undo.undoing": "Undoing…",
  },
  fr: {
    "activity.allEvents": "Tous les événements",
    "activity.allRepos": "Tous les dépôts",
    "activity.empty": "Aucune activité automatique enregistrée.",
    "activity.emptyFiltered":
      "Aucune activité ne correspond aux filtres actifs.",
    "activity.event.auto_closed": "Clos auto",
    "activity.event.auto_launched": "Lancé auto",
    "activity.event.auto_merged": "Fusionné auto",
    "activity.event.auto_pruned": "Nettoyé auto",
    "activity.event.auto_skipped": "Ignoré auto",
    "activity.event.prune_failed": "Échec nettoyage",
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
    "arbitrator.disabledReason": "Avec validation désactivé : {reason}",
    "arbitrator.drawerTitle": "Arbitre · par dépôt",
    "arbitrator.fullAutoLocked": "Full auto (verrouillé)",
    "arbitrator.fullAutoPrereqs": "Full auto verrouillé — prérequis P0 :",
    "arbitrator.preparing": "Préparation…",
    "arbitrator.repo": "Dépôt",
    "arbitrator.withConfirm": "Avec validation",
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
      "Seules des interventions non arbitrables par la CLI sont ouvertes pour {repo} (utiliser Répondre, Reprendre ou Clore)",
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
    "empty.jsonError": "Erreur de lecture JSON.",
    "empty.noStateBody":
      "Exécutez `cockpit-tick once --read-only --json` ou cliquez sur Rafraîchir pour générer la projection.",
    "empty.noStateTitle": "NO STATE — state.json introuvable",
    "empty.refreshReadOnly": "Rafraîchir (lecture seule)",
    "empty.refreshing": "Lecture en cours…",
    "empty.unreadableTitle": "state.json illisible",
    "feedback.autoAttached": "Joint automatiquement : {fields}",
    "feedback.create": "Créer",
    "feedback.created": "Issue créée dans {repo}",
    "feedback.creating": "Création…",
    "feedback.dismiss": "Ignorer",
    "feedback.dismissTip": "Ignorer ce retour sans ouvrir d'issue",
    "feedback.dismissing": "Masquage…",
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
    "feedback.noteLabel": "Note",
    "feedback.notePlaceholder": "Note courte optionnelle…",
    "feedback.openIssue": "Ouvrir une issue…",
    "feedback.openLink": "Ouvrir l'issue",
    "feedback.reportIssue": "Signaler…",
    "feedback.section": "Retours à capturer",
    "feedback.suggestedCockpit": "Suggéré : Cockpit",
    "feedback.suggestedHarness": "Suggéré : Harness",
    "feedback.targetCockpit": "Cockpit ({repo})",
    "feedback.targetCurrentRepo": "Dépôt courant ({repo})",
    "feedback.targetHarness": "Harness ({repo})",
    "feedback.targetHarnessUnconfigured":
      "Harness (configurer feedback.harness_repo)",
    "feedback.targetLabel": "Cible",
    "feedback.titleLabel": "Titre",
    "feedback.titlePlaceholder": "Titre de l'issue…",
    "fix.changesRequested": "Corrections demandées",
    "fix.comments": "{count} comm.",
    "fix.conflict": "Conflit",
    "fix.seeForge": "voir la forge",
    "header.activeAgentsTip": "Agents actifs sur ce Mac ({active}/{max})",
    "header.activity": "Activité",
    "header.activityTip": "Afficher ou masquer l'historique automatique",
    "header.auto": "Auto",
    "header.autoActiveTip": "Auto actif — cliquer pour mettre en pause",
    "header.autoPausedTip": "Auto en pause — cliquer pour activer",
    "header.autoStarting": "Auto…",
    "header.configUpdating": "Modification de configuration en cours…",
    "header.confirming": "Confirmation en cours…",
    "header.paused": "Pause",
    "header.pausing": "Pause…",
    "header.refresh": "Actualiser",
    "header.refreshTip": "Actualiser · maj {age}",
    "intervention.cli": "CLI",
    "intervention.cliBlocked": "Blocage CLI",
    "intervention.closeRun": "Clore",
    "intervention.closeRunTip":
      "Fermer le terminal et abandonner le run (abandoned)",
    "intervention.closing": "Clôture…",
    "intervention.confirmRetry": "Confirmer renvoi",
    "intervention.delivery": "Remise : {state}",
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
    "intervention.terminalMissing": "Terminal disparu",
    "launch.blocked": "Bloqué : {reason}",
    "launch.launch": "Lancer",
    "launch.launchAgent": "Lancer {agent}",
    "launch.launching": "Lancement…",
    "launch.profile": "Profil",
    "launch.prompt": "Prompt",
    "launch.promptFallback": "Prompt par défaut, sans les ajouts du dépôt",
    "launch.promptInvalidResponse": "Réponse de prévisualisation invalide",
    "launch.promptLoading": "Chargement du prompt final…",
    "lost.relaunchable": "Relançable",
    "lost.tooltip": "Terminal disparu · Relançable",
    "lost.unknownTerminal": "Terminal inconnu",
    "notice.checkCli": "vérifier la CLI",
    "notice.commandFailed": "{cmd} code {code}",
    "notice.firstMessageUnconfirmed":
      "Session {terminalId} ouverte — premier message non confirmé ({reason}).",
    "notice.openFolderFailed": "Impossible d'ouvrir {path}",
    "notice.uncertainDelivery":
      "Remise incertaine — utilisez Confirmer renvoi ou Rejoindre la CLI.",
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
    "queue.launch": "Lancer",
    "queue.launchDisabled": "Lancer désactivé : {reason}",
    "queue.pinTip": "Passer en #1",
    "queue.readyAuto": "Prêt (auto)",
    "queue.section": "File d'attente",
    "queue.unpinTip": "Retirer de la priorité #1",
    "queue.waiting": "En attente",
    "reply.placeholder": "Votre réponse à l'agent…",
    "sidebar.clearSearch": "Effacer la recherche",
    "sidebar.empty": "Aucun travail suivi.",
    "sidebar.hcDown": "Herdr Core indisponible",
    "sidebar.noMatches": "Aucun travail correspondant.",
    "sidebar.noState": "state.json introuvable",
    "sidebar.noTerminal": "Aucun terminal actif",
    "sidebar.previewTitle": "Liste des travaux",
    "sidebar.searchPlaceholder": "Rechercher",
    "sidebar.stale": "État obsolète (> 15 min)",
    "sidebar.unreadableState": "state.json illisible",
    "state.hcUnknown": "hc inconnu",
    "state.unsupportedVersion": "Version de state.json non prise en charge",
    "tab.arbitrer": "Arbitrer",
    "tab.file": "File",
    "tab.prs": "PRs",
    "tab.tickets": "Tickets",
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
    "tickets.triageUnknownError": "Échec de l'action de triage",
    "undo.badge": "ARRÊTÉ",
    "undo.bannerMessage":
      "{subject} marqué comme abandonné (non remis dans la file).",
    "undo.button": "Annuler",
    "undo.defaultSubject": "Travail",
    "undo.stopTip":
      "Interrompre l'agent et marquer le travail comme abandonné (annulable 5 s)",
    "undo.undoing": "Annulation…",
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
  return match?.[1] === "fr" ? "fr" : DEFAULT_LOCALE;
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
    { id: "arbitrer", label: msg(locale, "tab.arbitrer") },
    { id: "file", label: msg(locale, "tab.file") },
    { id: "tickets", label: msg(locale, "tab.tickets") },
    { id: "prs", label: msg(locale, "tab.prs") },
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

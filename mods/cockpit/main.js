import { View, div } from "gpui-kit";
import {
  InputState,
  ScrollHandle,
  TextareaState,
  h_flex,
  v_flex,
} from "gpui-base";
import {
  buildDirectFeedbackCreateArgs,
  buildFeedbackCreateArgs,
  buildFeedbackDismissArgs,
  buildFeedbackPreviewArgs,
  createFeedbackDraftFromIntervention,
  feedbackPreviewInputKey,
  feedbackTargetsForDraft,
  parseFeedbackCreateOutput,
  parseFeedbackPreviewOutput,
  resolveConfiguredFeedbackTarget,
} from "./feedback-model.js";
import {
  agents,
  checking,
  closeOverlay,
  exec,
  focused,
  home,
  layout,
  nextCommand,
  openOverlay,
  props,
  readTextFile,
  run,
  setShared,
  settings,
  shared,
  spaces,
  terminals,
  theme,
  watchFolder,
  window,
} from "herdr";
import {
  actionFromCommand,
  detectMacOsLocale,
  detectRuntimeLocale,
  formatActionError,
  formatEmptyState,
  msg,
  normalizeLocale,
} from "./i18n.js";
import {
  DEFAULT_FOLDED_SECTIONS,
  LAUNCH_TRIAGE_SECTION_ID,
  TABS,
  UNDO_WINDOW_MS,
  YOURS_TRIAGE_SECTION_ID,
  agentOptionAnswer,
  applyOptimisticConfig,
  applyPendingStops,
  applyPromptPreviewFallback,
  applyPromptPreviewResult,
  applyResolvedTriage,
  arbitrateBlockReason,
  buildPendingStopEntry,
  buildViewModel,
  clearInterventionDraft,
  createLaunchDrawer,
  defaultProductConfirmNote,
  drawerLaunchBlockDetail,
  drawerLaunchBlockReason,
  effectiveTicketPr,
  fixLaunchBlockReason,
  formatFixSummaryForPrompt,
  formatTriageError,
  isActiveInterventionFingerprint,
  mergeDeliveryState,
  myPrFixLaunchBlockReason,
  oneLine,
  parsePromptPreviewOutput,
  parseState,
  pickNextFocusTarget,
  prWorkIdForTicket,
  promptPreviewArgs,
  pruneInterventionDrafts,
  pruneResolvedTriage,
  pruneTriageErrors,
  resolveInterventionDraft,
  resolveQueueLaunch,
  reviewLaunchBlockReason,
  setInterventionDraft,
  shouldRestoreOnUndo,
  syncInterventionDraft,
  ticketLaunchBlockReason,
  triageActionArgs,
} from "./model.js";
import {
  actionButton,
  iconFor,
  renderBanners,
  renderLaunchDrawer,
} from "./views.js";
import {
  COCKPIT_PANEL_ID,
  SHARED_NAV_KEY,
  SHARED_REFRESHING_KEY,
  buildFooterModel,
  buildTabButtonsModel,
  closeSecondaryView,
  createNavigationState,
  isCockpitPanelVisible,
  isSharedRefreshingActive,
  isStandaloneMode,
  isTabsMode,
  openSecondaryView,
  readSharedNav,
  resolveActiveView,
  resolveTabButtonAction,
  selectTab,
  stepTab,
  toggleSecondaryView,
} from "./navigation.js";
import {
  buildSpacesModel,
  isSidebarMode,
  resolveExpandSidebarCommands,
  resolveSidebarRailState,
  resolveSpacesLocale,
} from "./spaces-model.js";
import { SpaceController } from "./spaces-controller.js";
import {
  buildQuickLaunchArgs,
  collectQuickLaunchProjects,
  filterQuickLaunchProjects,
  isQuickLaunchMode,
  quickLaunchOverlaySpec,
  resolveInitialProjectId,
} from "./quick-launch-model.js";
import { launchItemMeta } from "./launch-model.js";
import { renderActivityView } from "./views-activity.js";
import {
  renderFooter,
  renderStandaloneTabBar,
  renderTabButtons,
} from "./views-chrome.js";
import { renderLaunchTab } from "./views-launch.js";
import { renderQuickLaunchView } from "./views-quick-launch.js";
import { renderSettingsView } from "./views-settings.js";
import { renderSpacesSidebar } from "./views-spaces.js";
import { renderYoursTab } from "./views-yours.js";

const FALLBACK_POLL_MS = 10_000;
const WATCH_IDLE_RETRY_MS = 2_000;
const REFRESH_TIMEOUT_MS = 35_000;
const LAUNCH_TIMEOUT_MS = 95_000;
const ACTION_TIMEOUT_MS = 20_000;
const MODULE_SESSION_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const TAB_RENDERERS = {
  yours: renderYoursTab,
  launch: renderLaunchTab,
};

const SECONDARY_VIEW_RENDERERS = {
  history: renderActivityView,
  settings: renderSettingsView,
};

export default class Cockpit extends View {
  init(initialProps, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    const modProps = props() ?? initialProps ?? {};
    this.explicitLocale =
      typeof modProps?.locale === "string" && modProps.locale.length > 0
        ? normalizeLocale(modProps.locale)
        : null;
    this.sidebarMode = isSidebarMode(modProps);
    this.quickLaunchMode = isQuickLaunchMode(modProps);
    this.tabsMode = isTabsMode(modProps);
    this.standaloneMode = isStandaloneMode(modProps);
    this.locale = this.sidebarMode
      ? resolveSpacesLocale(this.explicitLocale)
      : (this.explicitLocale ?? detectRuntimeLocale());
    this.sidebarPreview = Boolean(modProps?.preview || modProps?.overlay);
    this.sidebarWidth = null;
    this.spacesController = this.sidebarMode
      ? new SpaceController(cx, !checking())
      : null;
    this.revealedSpaceId = null;
    this.revealedAt = -1;
    this.revealedNarrow = null;
    this.qlInitialTarget = this.quickLaunchMode
      ? {
          folder: modProps?.folder ?? null,
          machine: modProps?.machine ?? null,
          name: modProps?.name ?? null,
          repo: modProps?.repo ?? null,
          spaceId: modProps?.spaceId ?? modProps?.space ?? null,
        }
      : null;
    this.qlSelectedProjectId = null;
    this.qlUserSelectedProject = false;
    this.qlAgent = "codex";
    this.qlMode = "main";
    this.qlBusy = false;
    this.qlError = null;
    this.qlProjectSearchFocused = false;
    this.qlBranchFocused = false;
    this.qlPromptFocused = false;
    this.qlProjectSearchInput = this.quickLaunchMode
      ? this.createQuickLaunchSearchInput("")
      : null;
    this.qlBranchInput = this.quickLaunchMode
      ? this.createQuickLaunchBranchInput("")
      : null;
    this.qlPromptInput = this.quickLaunchMode
      ? this.createQuickLaunchPromptInput("")
      : null;
    const isMainCockpit =
      !this.sidebarMode && !this.quickLaunchMode && !this.tabsMode;
    this.replyInput = isMainCockpit ? this.createReplyInput("") : null;
    this.feedbackTitleInput = isMainCockpit
      ? this.createFeedbackTitleInput("")
      : null;
    this.feedbackNoteInput = isMainCockpit
      ? this.createFeedbackNoteInput("")
      : null;
    this.triageSearchFocused = false;
    this.triageSearchInput = isMainCockpit
      ? this.createTriageSearchInput("")
      : null;
    const hasExplicitTab =
      typeof modProps?.tab === "string" && modProps.tab.length > 0;
    const initialSharedNav =
      isMainCockpit && !this.standaloneMode && !hasExplicitTab
        ? readSharedNav(shared(SHARED_NAV_KEY), TABS, SECONDARY_VIEW_RENDERERS)
        : null;
    this.nav = initialSharedNav ?? createNavigationState(modProps?.tab, TABS);
    this.lastSharedNavKey = initialSharedNav
      ? `${initialSharedNav.activeTab}:${initialSharedNav.secondaryView ?? ""}`
      : null;
    this.activityRepoFilter = "all";
    this.activityEventFilter = "all";
    this.expandedActivityKey = null;
    this.foldedSections = new Set(DEFAULT_FOLDED_SECTIONS);
    this.expandedDecisions = new Set();
    this.resolvedTriage = {};
    this.triageErrors = {};
    this.width = 420;
    this.closed = false;
    this.watching = false;
    this.watchHandle = null;
    this.polling = false;
    this.reading = false;
    this.pendingReread = false;
    this.readPromise = null;
    this.refreshing = false;
    this.busyAction = null;
    this.busyConfig = null;
    this.pendingConfig = null;
    this.pendingUndo = null;
    this.pendingUndoSeq = 0;
    this.finalizingStops = [];
    this.actionNotice = null;
    this.replyingFp = null;
    this.productConfirm = null;
    this.feedbackDraft = null;
    this.feedbackPreview = null;
    this.feedbackPreviewReqSeq = 0;
    this.feedbackTargetPicker = null;
    this.lastCreatedFeedback = null;
    this.arbitrateDrawerOpen = false;
    this.arbitrateRepo = null;
    this.lastDraftByFp = {};
    this.draftBaseline = null;
    this.drawer = null;
    this.openLaunchMenuId = null;
    this.previewReqSeq = 0;
    this.hoveredRow = null;
    this.localDeliveries = {};
    this.parsed = { kind: "loading", state: null, error: null };
    this.overrideStateDir = this.resolveExplicitStateDir(modProps);
    this.stateDir = this.resolveStateDir(modProps);
    this.stateFile = `${this.stateDir}/state.json`;

    if (checking()) return;
    if (this.quickLaunchMode) {
      this.handle.focus();
      const hasPrefill =
        !this.qlInitialTarget?.machine &&
        Boolean(
          this.qlInitialTarget?.repo ||
          this.qlInitialTarget?.folder ||
          this.qlInitialTarget?.spaceId ||
          this.qlInitialTarget?.name,
        );
      if (!hasPrefill) {
        this.qlProjectSearchInput?.focus?.();
      }
    }
    if (!this.explicitLocale && !this.sidebarMode) {
      this.detectLocale(cx);
    }
    this.loadState(cx);
    this.startCommands(cx);
    this.startWatcher(cx);
    this.startPolling(cx);
  }

  createQuickLaunchSearchInput(value) {
    const input = InputState.new({
      placeholder: msg(this.locale, "quickLaunch.projectSearchPlaceholder"),
      value,
    });
    input.on("change", (_event, nextCx) => {
      this.qlError = null;
      const filtered = filterQuickLaunchProjects(
        this.currentQuickLaunchProjects(),
        input.value(),
      );
      if (
        filtered.length > 0 &&
        !filtered.some((entry) => entry.id === this.qlSelectedProjectId)
      ) {
        this.qlSelectedProjectId = filtered[0].id;
        this.qlUserSelectedProject = true;
      }
      nextCx.notify();
    });
    input.on("focus", (_event, nextCx) => {
      this.qlProjectSearchFocused = true;
      nextCx.notify();
    });
    input.on("blur", (_event, nextCx) => {
      this.qlProjectSearchFocused = false;
      nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitQuickLaunch(nextCx));
    return input;
  }

  createQuickLaunchBranchInput(value) {
    const input = InputState.new({
      placeholder: msg(this.locale, "quickLaunch.branchPlaceholder"),
      value,
    });
    input.on("change", (_event, nextCx) => {
      this.qlError = null;
      nextCx.notify();
    });
    input.on("focus", (_event, nextCx) => {
      this.qlBranchFocused = true;
      nextCx.notify();
    });
    input.on("blur", (_event, nextCx) => {
      this.qlBranchFocused = false;
      nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitQuickLaunch(nextCx));
    return input;
  }

  createQuickLaunchPromptInput(value) {
    const input = TextareaState.new({
      placeholder: msg(this.locale, "quickLaunch.promptPlaceholder"),
      rows: 3,
      value,
    });
    input.on("change", (_event, nextCx) => {
      this.qlError = null;
      nextCx.notify();
    });
    input.on("focus", (_event, nextCx) => {
      this.qlPromptFocused = true;
      nextCx.notify();
    });
    input.on("blur", (_event, nextCx) => {
      this.qlPromptFocused = false;
      nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitQuickLaunch(nextCx));
    return input;
  }

  createReplyInput(value) {
    const input = TextareaState.new({
      placeholder: msg(this.locale, "reply.placeholder"),
      rows: 3,
      value,
    });
    input.on("change", (_event, nextCx) => {
      this.syncActiveDraft();
      nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitActiveReply(nextCx));
    return input;
  }

  createFeedbackTitleInput(value) {
    const input = InputState.new({
      placeholder: msg(this.locale, "feedback.titlePlaceholder"),
      value,
    });
    input.on("change", (_event, nextCx) => {
      if (this.feedbackDraft) this.requestFeedbackPreview(nextCx);
      else nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitFeedbackCreate(nextCx));
    return input;
  }

  createFeedbackNoteInput(value) {
    const input = TextareaState.new({
      placeholder: msg(this.locale, "feedback.notePlaceholder"),
      rows: 2,
      value,
    });
    input.on("change", (_event, nextCx) => {
      if (this.feedbackDraft) this.requestFeedbackPreview(nextCx);
      else nextCx.notify();
    });
    return input;
  }

  createTriageSearchInput(value) {
    const input = InputState.new({
      placeholder: msg(this.locale, "tickets.triageSearchPlaceholder"),
      value,
    });
    input.on("change", (_event, nextCx) => nextCx.notify());
    input.on("focus", (_event, nextCx) => {
      this.triageSearchFocused = true;
      nextCx.notify();
    });
    input.on("blur", (_event, nextCx) => {
      this.triageSearchFocused = false;
      nextCx.notify();
    });
    return input;
  }

  activeDraftFp() {
    return this.replyingFp ?? this.productConfirm?.fp ?? null;
  }

  syncActiveDraft() {
    const fp = this.activeDraftFp();
    if (!fp || !this.replyInput) return;
    const synced = syncInterventionDraft({
      drafts: this.lastDraftByFp,
      fp,
      value: this.replyInput.value(),
      baseline: this.draftBaseline,
    });
    this.lastDraftByFp = synced.drafts;
    this.draftBaseline = synced.baseline;
  }

  detectLocale(cx) {
    if (this.closed || checking() || this.explicitLocale) return;
    cx.spawn(async (cx) => {
      const detected = await detectMacOsLocale(exec);
      if (this.closed || this.explicitLocale || detected === this.locale) {
        return;
      }
      this.locale = detected;
      if (this.replyInput) {
        const currentValue = this.replyInput.value?.() ?? "";
        const refocus = Boolean(this.replyingFp || this.productConfirm);
        this.replyInput.release?.();
        this.replyInput = this.createReplyInput(currentValue);
        if (refocus) this.replyInput.focus();
      }
      if (this.feedbackTitleInput) {
        const feedbackTitle = this.feedbackTitleInput.value?.() ?? "";
        this.feedbackTitleInput.release?.();
        this.feedbackTitleInput = this.createFeedbackTitleInput(feedbackTitle);
      }
      if (this.feedbackNoteInput) {
        const feedbackNote = this.feedbackNoteInput.value?.() ?? "";
        this.feedbackNoteInput.release?.();
        this.feedbackNoteInput = this.createFeedbackNoteInput(feedbackNote);
      }
      if (this.triageSearchInput) {
        const triageQuery = this.triageSearchInput.value?.() ?? "";
        const refocus = Boolean(this.triageSearchFocused);
        this.triageSearchInput.release?.();
        this.triageSearchInput = this.createTriageSearchInput(triageQuery);
        if (refocus) this.triageSearchInput.focus();
      }
      if (this.qlProjectSearchInput) {
        const searchVal = this.qlProjectSearchInput.value?.() ?? "";
        const refocus = Boolean(this.qlProjectSearchFocused);
        this.qlProjectSearchInput.release?.();
        this.qlProjectSearchInput =
          this.createQuickLaunchSearchInput(searchVal);
        if (refocus) this.qlProjectSearchInput.focus();
      }
      if (this.qlBranchInput) {
        const branchVal = this.qlBranchInput.value?.() ?? "";
        const refocus = Boolean(this.qlBranchFocused);
        this.qlBranchInput.release?.();
        this.qlBranchInput = this.createQuickLaunchBranchInput(branchVal);
        if (refocus) this.qlBranchInput.focus();
      }
      if (this.qlPromptInput) {
        const promptVal = this.qlPromptInput.value?.() ?? "";
        const refocus = Boolean(this.qlPromptFocused);
        this.qlPromptInput.release?.();
        this.qlPromptInput = this.createQuickLaunchPromptInput(promptVal);
        if (refocus) this.qlPromptInput.focus();
      }
      cx.notify();
    });
  }

  resolveExplicitStateDir(modProps) {
    const propDir =
      typeof modProps?.stateDir === "string" ? modProps.stateDir.trim() : "";
    if (propDir.length > 0) {
      return propDir.length > 1 ? propDir.replace(/\/+$/, "") : propDir;
    }
    const sharedDir =
      typeof shared === "function" ? shared("cockpit.stateDir") : null;
    const trimmedShared = typeof sharedDir === "string" ? sharedDir.trim() : "";
    if (trimmedShared.length > 0) {
      return trimmedShared.length > 1
        ? trimmedShared.replace(/\/+$/, "")
        : trimmedShared;
    }
    return null;
  }

  resolveStateDir(modProps) {
    return (
      this.resolveExplicitStateDir(modProps) ??
      `${home()}/.local/state/herdr-cockpit`
    );
  }

  async close() {
    this.closed = true;
    this.stopWatcher();
    this.spacesController?.close?.();
    this.replyInput?.release?.();
    this.feedbackTitleInput?.release?.();
    this.feedbackNoteInput?.release?.();
    this.qlProjectSearchInput?.release?.();
    this.qlBranchInput?.release?.();
    this.qlPromptInput?.release?.();
    const pending = this.pendingUndo;
    this.pendingUndo = null;
    if (pending) {
      pending.timer?.cancel?.();
      pending.timer = null;
      if (pending.status === "staging") {
        pending.finalizeImmediately = true;
        await pending.stagePromise?.catch(() => null);
      } else if (pending.status === "pending") {
        pending.status = "finalizing";
        await this.execFinalize(pending, null);
      }
    }
  }

  stopWatcher() {
    this.watching = false;
    const handle = this.watchHandle;
    this.watchHandle = null;
    if (handle) {
      try {
        handle.cancel();
      } catch {
        // Best-effort cancellation on shutdown.
      }
    }
  }

  startWatcher(cx) {
    if (this.closed || this.watching || checking()) return;
    this.watching = true;
    cx.spawn(async (cx) => {
      while (!this.closed && this.watching) {
        if (window()?.visible === false) {
          this.stopWatcher();
          return;
        }
        try {
          const handle = watchFolder(this.stateDir);
          this.watchHandle = handle;
          const changed = await handle;
          if (this.watchHandle === handle) this.watchHandle = null;
          if (this.closed || !this.watching) return;
          if (changed.length > 0) {
            await this.readStateOnce();
            cx.notify();
          } else {
            await cx.sleep(WATCH_IDLE_RETRY_MS);
          }
        } catch {
          await cx.sleep(WATCH_IDLE_RETRY_MS);
        }
      }
    });
  }

  startPolling(cx) {
    if (this.closed || this.polling || checking()) return;
    this.polling = true;
    cx.timer.every(FALLBACK_POLL_MS, (cx) => {
      if (this.closed) return;
      if (window()?.visible === false) {
        this.stopWatcher();
        return;
      }
      if (!this.watching) this.startWatcher(cx);
      this.loadState(cx);
    });
  }

  startCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (this.closed) return;
        if (this.tabsMode) {
          if (!isCockpitPanelVisible(layout())) {
            if (command === "refresh") this.triggerReadOnlyRefresh(cx);
            else if (command === "preview-sidebar") this.openSidebarPreview();
            else if (command === "quick-launch") this.openQuickLaunch();
            else if (command === "focus-next") {
              this.focusNextUrgentFromTabs(cx);
            }
          }
          cx.notify();
          continue;
        }
        if (command === "focus") this.handle.focus();
        else if (command === "refresh") this.triggerReadOnlyRefresh(cx);
        else if (command === "preview-sidebar") this.openSidebarPreview();
        else if (command === "quick-launch") {
          if (this.quickLaunchMode) this.handle.focus();
          else this.openQuickLaunch();
        } else if (
          command === "focus-next" &&
          !this.sidebarMode &&
          !this.quickLaunchMode
        ) {
          this.focusNextUrgent(cx);
        }
        cx.notify();
      }
    });
  }

  effectiveState(nowMs = Date.now()) {
    const withConfig = applyOptimisticConfig(
      this.parsed.state,
      this.pendingConfig,
    );
    const withStops = applyPendingStops(withConfig, [
      this.pendingUndo,
      ...this.finalizingStops,
    ]);
    return applyResolvedTriage(withStops, this.resolvedTriage, nowMs);
  }

  async readStateOnce() {
    if (this.closed) return;
    if (this.reading) {
      this.pendingReread = true;
      if (this.readPromise) await this.readPromise;
      return;
    }
    this.reading = true;
    const runRead = (async () => {
      try {
        do {
          this.pendingReread = false;
          try {
            const text = await readTextFile(this.stateFile);
            if (this.closed) return;
            this.parsed = parseState(text, this.locale);
            if (this.parsed.state) {
              this.resolvedTriage = pruneResolvedTriage(
                this.parsed.state,
                this.resolvedTriage,
                Date.now(),
              );
              this.triageErrors = pruneTriageErrors(
                this.parsed.state,
                this.triageErrors,
              );
              this.lastDraftByFp = pruneInterventionDrafts(
                this.parsed.state,
                this.lastDraftByFp,
              );
              if (
                this.replyingFp &&
                !isActiveInterventionFingerprint(
                  this.parsed.state,
                  this.replyingFp,
                )
              ) {
                this.replyingFp = null;
                this.draftBaseline = null;
                this.replyInput.set_value("");
                this.replyInput.blur();
              }
              if (
                this.productConfirm &&
                !isActiveInterventionFingerprint(
                  this.parsed.state,
                  this.productConfirm.fp,
                )
              ) {
                this.productConfirm = null;
                this.draftBaseline = null;
                this.replyInput.set_value("");
                this.replyInput.blur();
              }
            }
            for (const item of this.parsed.state?.interventions ?? []) {
              const local = this.localDeliveries[item.fingerprint];
              if (local) {
                const merged = mergeDeliveryState(item.delivery, local);
                if (merged === item.delivery && item.delivery !== "sending") {
                  delete this.localDeliveries[item.fingerprint];
                }
              }
            }
          } catch (err) {
            if (this.closed) return;
            this.parsed = {
              kind: "invalid",
              state: null,
              error: oneLine(err?.message ?? String(err), 120),
            };
          }
        } while (this.pendingReread && !this.closed);
      } finally {
        this.reading = false;
        this.readPromise = null;
      }
    })();
    this.readPromise = runRead;
    await runRead;
  }

  loadState(cx) {
    if (this.closed || checking()) return;
    cx.spawn(async (cx) => {
      await this.readStateOnce();
      if (!this.closed) cx.notify();
    });
  }

  setNotice(level, text, detail = null) {
    this.actionNotice = {
      detail: detail ? oneLine(detail, 200) : null,
      level,
      text: oneLine(text, 160),
    };
  }

  setActionError(action, result) {
    const formatted = formatActionError(action, result, this.locale);
    this.setNotice(formatted.level, formatted.message, formatted.detail);
  }

  setSharedRefreshing(active) {
    if (checking() || typeof setShared !== "function") return;
    setShared(
      SHARED_REFRESHING_KEY,
      active
        ? {
            active: true,
            sessionId: MODULE_SESSION_ID,
            startedAt: Date.now(),
          }
        : { active: false, sessionId: MODULE_SESSION_ID, startedAt: 0 },
    );
  }

  isRefreshing(nowMs = Date.now()) {
    if (this.refreshing) return true;
    const raw = shared(SHARED_REFRESHING_KEY);
    if (
      raw &&
      typeof raw === "object" &&
      "sessionId" in raw &&
      raw.sessionId !== MODULE_SESSION_ID
    ) {
      return false;
    }
    return isSharedRefreshingActive(raw, nowMs);
  }

  triggerReadOnlyRefresh(cx) {
    if (this.closed || checking() || this.refreshing) return;
    this.refreshing = true;
    this.setSharedRefreshing(true);
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec(
          "cockpit-tick",
          ["once", "--read-only", "--json"],
          { timeout: REFRESH_TIMEOUT_MS },
        );
        if (res.code !== 0 && res.code !== 4) {
          this.setActionError("refresh", res);
        }
      } catch (err) {
        this.setActionError("refresh", { error: err });
      } finally {
        this.refreshing = false;
        this.setSharedRefreshing(false);
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  runMutation(
    key,
    cmd,
    args,
    cx,
    timeout = ACTION_TIMEOUT_MS,
    onSuccess = null,
  ) {
    if (this.closed || checking() || this.busyAction) return;
    const action = actionFromCommand(cmd, args);
    this.busyAction = key;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec(cmd, args, { timeout });
        if (res.code === 0) {
          if (onSuccess) onSuccess(res.stdout);
          await exec("cockpit-tick", ["once", "--read-only", "--json"], {
            timeout: REFRESH_TIMEOUT_MS,
          }).catch(() => null);
        } else {
          this.setActionError(action, res);
        }
      } catch (err) {
        this.setActionError(action, { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  runConfigMutation(key, args, cx, optimistic = null) {
    if (this.closed || checking() || this.busyConfig) return;
    this.busyConfig = key;
    this.pendingConfig = optimistic;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-config", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.pendingConfig = null;
          this.setActionError("config", res);
        }
      } catch (err) {
        this.pendingConfig = null;
        this.setActionError("config", { error: err });
      } finally {
        if (!this.closed) await this.readStateOnce();
        this.pendingConfig = null;
        this.busyConfig = null;
        if (!this.closed) cx.notify();
      }
    });
  }

  setConfig(key, value, cx) {
    this.runConfigMutation(
      `cfg:${key}`,
      ["set", key, JSON.stringify(value)],
      cx,
      { key, value },
    );
  }

  togglePin(workId, pin, cx) {
    this.runConfigMutation(
      `cfg:pin:${workId}`,
      [pin ? "pin" : "unpin", workId],
      cx,
    );
  }

  triageIssue(action, item, cx) {
    if (this.closed || checking() || this.busyAction) return;
    const args = triageActionArgs(action, item);
    if (!args || !item?.work_id) {
      this.setNotice("error", msg(this.locale, "tickets.triageInvalidTarget"));
      cx.notify();
      return;
    }
    const workId = item.work_id;
    this.busyAction = `triage:${action}:${workId}`;
    delete this.triageErrors[workId];
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code === 0) {
          this.resolvedTriage[workId] = Date.now();
          delete this.triageErrors[workId];
          if (!this.closed) cx.notify();
          await exec("cockpit-tick", ["once", "--read-only", "--json"], {
            timeout: REFRESH_TIMEOUT_MS,
          }).catch(() => null);
        } else {
          const formatted = formatTriageError(res, this.locale);
          const detailed = formatActionError("triage", res, this.locale);
          this.triageErrors[workId] = formatted;
          this.setNotice(formatted.level, formatted.message, detailed.detail);
          if (res.code === 5 || res.code === 6) {
            await exec("cockpit-tick", ["once", "--read-only", "--json"], {
              timeout: REFRESH_TIMEOUT_MS,
            }).catch(() => null);
          }
        }
      } catch (err) {
        const formatted = formatTriageError({ error: err }, this.locale);
        const detailed = formatActionError(
          "triage",
          { error: err },
          this.locale,
        );
        this.triageErrors[workId] = formatted;
        this.setNotice(formatted.level, formatted.message, detailed.detail);
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  openLaunchDrawer(spec, cx) {
    this.openLaunchMenuId = null;
    if (this.drawer && this.drawer.actionKey === spec.actionKey) {
      this.drawer = null;
      cx.notify();
      return;
    }
    if (spec.blockReason) return;
    const promptPath = `${home()}/.config/herdr-cockpit/prompts/default/${spec.kind}.md`;
    const previewReqId = (this.previewReqSeq = (this.previewReqSeq ?? 0) + 1);
    this.drawer = {
      ...createLaunchDrawer(spec, promptPath),
      previewReqId,
    };
    cx.notify();
    const args = promptPreviewArgs(spec);
    cx.spawn(async (cx) => {
      let parsed = null;
      let errMsg = null;
      if (args) {
        try {
          const res = await exec("cockpit-tick", args, {
            timeout: ACTION_TIMEOUT_MS,
          });
          if (res.code === 0) {
            parsed = parsePromptPreviewOutput(res.stdout);
            if (!parsed)
              errMsg = msg(this.locale, "launch.promptInvalidResponse");
          } else {
            errMsg =
              res.stderr ||
              res.stdout ||
              `cockpit-tick preview-prompt code ${res.code}`;
          }
        } catch (err) {
          errMsg = err?.message ?? String(err);
        }
      }
      if (
        this.closed ||
        !this.drawer ||
        this.drawer.actionKey !== spec.actionKey ||
        this.drawer.previewReqId !== previewReqId
      ) {
        return;
      }
      if (parsed) {
        this.drawer = applyPromptPreviewResult(this.drawer, parsed);
        cx.notify();
        return;
      }
      const fallbackText = await readTextFile(promptPath).catch(() => null);
      if (
        this.closed ||
        !this.drawer ||
        this.drawer.actionKey !== spec.actionKey ||
        this.drawer.previewReqId !== previewReqId
      ) {
        return;
      }
      this.drawer = applyPromptPreviewFallback(
        this.drawer,
        fallbackText,
        errMsg,
      );
      cx.notify();
    });
  }

  confirmLaunch(cx) {
    const drawer = this.drawer;
    if (!drawer) return;
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const liveBlockReason = drawerLaunchBlockReason(vm, drawer);
    if (liveBlockReason) {
      this.drawer = { ...drawer, blockReason: liveBlockReason };
      cx.notify();
      return;
    }
    const args =
      drawer.kind === "fix"
        ? [
            "fix",
            "--id",
            drawer.workId,
            "--if-sha",
            drawer.ifSha,
            "--template",
            drawer.template,
          ]
        : [
            "launch",
            "--kind",
            drawer.kind,
            "--id",
            drawer.workId,
            "--template",
            drawer.template,
            ...(drawer.kind === "ticket"
              ? ["--if-updated-at", drawer.ifUpdatedAt]
              : ["--if-sha", drawer.ifSha]),
          ];
    this.runMutation(
      drawer.actionKey,
      "cockpit-tick",
      args,
      cx,
      LAUNCH_TIMEOUT_MS,
      (stdout) => {
        this.drawer = null;
        try {
          const parsed = JSON.parse(stdout);
          if (parsed.first_message_sent === false) {
            this.setNotice(
              "warn",
              msg(this.locale, "notice.firstMessageUnconfirmed"),
              parsed.reason ?? null,
            );
          }
        } catch {
          // Ignore unparseable stdout when exit code is 0.
        }
      },
    );
  }

  editPrompt(promptPath) {
    if (checking() || !promptPath) return;
    exec("open", [promptPath], { timeout: 5_000 }).catch(() => null);
  }

  openFolder(folderPath, cx) {
    if (
      this.closed ||
      checking() ||
      typeof folderPath !== "string" ||
      !folderPath.startsWith("/")
    ) {
      return;
    }
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("open", [folderPath], { timeout: 5_000 });
        if (res.code !== 0 && !this.closed) {
          this.setActionError("open_folder", res);
          cx.notify();
        }
      } catch (err) {
        if (!this.closed) {
          this.setActionError("open_folder", { error: err });
          cx.notify();
        }
      }
    });
  }

  dismissPruneFailure(item, cx) {
    if (this.closed || checking() || this.busyAction || !item?.fingerprint) {
      return;
    }
    this.busyAction = `dismiss:${item.fingerprint}`;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec(
          "cockpit-tick",
          ["dismiss", "--fingerprint", item.fingerprint],
          { timeout: ACTION_TIMEOUT_MS },
        );
        if (res.code !== 0) {
          this.setActionError("dismiss", res);
          if (res.code === 5) {
            await exec("cockpit-tick", ["once", "--read-only", "--json"], {
              timeout: REFRESH_TIMEOUT_MS,
            }).catch(() => null);
          }
        }
      } catch (err) {
        this.setActionError("dismiss", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  clearFeedbackDraft() {
    this.feedbackDraft = null;
    this.feedbackPreview = null;
    this.feedbackPreviewReqSeq = (this.feedbackPreviewReqSeq ?? 0) + 1;
  }

  requestFeedbackPreview(cx) {
    if (this.closed || checking()) return;
    const draft = this.feedbackDraft;
    if (!draft) {
      this.feedbackPreview = null;
      this.feedbackPreviewReqSeq = (this.feedbackPreviewReqSeq ?? 0) + 1;
      cx.notify();
      return;
    }
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const options = feedbackTargetsForDraft(draft, vm?.feedback, vm?.state);
    const selected = options.find((option) => option.id === draft.target);
    const title =
      this.feedbackTitleInput?.value?.() ?? draft.initialTitle ?? "";
    const note = this.feedbackNoteInput?.value?.() ?? "";
    const args = selected?.available
      ? buildFeedbackPreviewArgs(draft, title, note)
      : null;
    const reqId = (this.feedbackPreviewReqSeq =
      (this.feedbackPreviewReqSeq ?? 0) + 1);
    if (!args) {
      this.feedbackPreview = null;
      cx.notify();
      return;
    }
    const inputKey = feedbackPreviewInputKey(draft, title, note);
    this.feedbackPreview = { inputKey, reqId, status: "loading" };
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed = null;
      let errMsg = null;
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code === 0) {
          parsed = parseFeedbackPreviewOutput(res.stdout);
          if (!parsed) {
            errMsg = msg(this.locale, "feedback.previewInvalid");
          }
        } else {
          errMsg = oneLine(
            res.stderr ||
              res.stdout ||
              msg(this.locale, "feedback.previewUnavailable"),
            160,
          );
        }
      } catch (err) {
        errMsg = oneLine(
          err?.message ?? msg(this.locale, "feedback.previewUnavailable"),
          160,
        );
      }
      if (
        this.closed ||
        !this.feedbackDraft ||
        this.feedbackDraft.key !== draft.key ||
        this.feedbackPreviewReqSeq !== reqId
      ) {
        return;
      }
      this.feedbackPreview = parsed
        ? { inputKey, preview: parsed, reqId, status: "ready" }
        : {
            error: errMsg ?? msg(this.locale, "feedback.previewUnavailable"),
            inputKey,
            reqId,
            status: "error",
          };
      cx.notify();
    });
  }

  openFeedbackDraft(draft, cx) {
    if (!draft) return;
    this.syncActiveDraft();
    this.replyingFp = null;
    this.productConfirm = null;
    this.draftBaseline = null;
    this.feedbackDraft = draft;
    this.feedbackPreview = null;
    this.feedbackTitleInput.set_value(draft.initialTitle ?? "");
    this.feedbackNoteInput.set_value("");
    this.feedbackTitleInput.focus();
    this.requestFeedbackPreview(cx);
  }

  openFeedbackForIntervention(item, cx) {
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    this.feedbackTargetPicker = null;
    this.openFeedbackDraft(createFeedbackDraftFromIntervention(item, vm), cx);
  }

  noteFeedbackCandidate(candidate, cx) {
    if (this.closed || checking() || this.busyAction || !candidate) return;
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const configured = resolveConfiguredFeedbackTarget(candidate, vm?.feedback);
    if (!configured) {
      this.feedbackTargetPicker = {
        candidate,
        fingerprint: candidate.fingerprint,
      };
      cx.notify();
      return;
    }
    this.feedbackTargetPicker = null;
    this.createFeedbackForCandidate(candidate, configured.target, cx);
  }

  cancelFeedbackTargetPicker(cx) {
    this.feedbackTargetPicker = null;
    cx.notify();
  }

  chooseFeedbackTargetAndNote(candidate, targetRepo, cx) {
    if (
      this.closed ||
      checking() ||
      this.busyAction ||
      this.busyConfig ||
      !candidate ||
      !targetRepo
    ) {
      return;
    }
    const args = buildDirectFeedbackCreateArgs(candidate, "harness");
    if (!args) return;
    this.busyAction = `feedback:create:${candidate.fingerprint}`;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const cfgRes = await exec(
          "cockpit-config",
          ["set", "feedback.harness_repo", JSON.stringify(targetRepo)],
          { timeout: ACTION_TIMEOUT_MS },
        );
        if (cfgRes.code !== 0) {
          this.setActionError("config", cfgRes);
          return;
        }
        this.feedbackTargetPicker = null;
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setActionError("feedback", res);
          return;
        }
        await this.dismissMergedFeedbackDuplicates(candidate);
        const receipt = parseFeedbackCreateOutput(res.stdout);
        if (receipt) {
          this.lastCreatedFeedback = {
            issueUrl: receipt.issueUrl,
            targetRepo: receipt.targetRepo,
            title: receipt.title,
          };
        }
      } catch (err) {
        this.setActionError("feedback", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  createFeedbackForCandidate(candidate, target, cx) {
    const args = buildDirectFeedbackCreateArgs(candidate, target);
    if (this.closed || checking() || this.busyAction || !args) return;
    this.busyAction = `feedback:create:${candidate.fingerprint}`;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setActionError("feedback", res);
          return;
        }
        await this.dismissMergedFeedbackDuplicates(candidate);
        const receipt = parseFeedbackCreateOutput(res.stdout);
        if (receipt) {
          this.lastCreatedFeedback = {
            issueUrl: receipt.issueUrl,
            targetRepo: receipt.targetRepo,
            title: receipt.title,
          };
        }
      } catch (err) {
        this.setActionError("feedback", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  async dismissMergedFeedbackDuplicates(candidate) {
    const extras = (candidate?.mergedFingerprints ?? []).filter(
      (fp) => fp && fp !== candidate.fingerprint,
    );
    for (const fp of extras) {
      const dismissArgs = buildFeedbackDismissArgs({
        ...candidate,
        fingerprint: fp,
      });
      if (dismissArgs) {
        await exec("cockpit-tick", dismissArgs, {
          timeout: ACTION_TIMEOUT_MS,
        }).catch(() => null);
      }
    }
  }

  setFeedbackTarget(targetId, cx) {
    if (!this.feedbackDraft || this.busyAction) return;
    this.feedbackDraft = { ...this.feedbackDraft, target: targetId };
    this.requestFeedbackPreview(cx);
  }

  cancelFeedback(cx) {
    this.clearFeedbackDraft();
    this.feedbackTitleInput.blur();
    this.feedbackNoteInput.blur();
    cx.notify();
  }

  submitFeedbackCreate(cx) {
    if (this.closed || checking() || this.busyAction || !this.feedbackDraft) {
      return;
    }
    const draft = this.feedbackDraft;
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const options = feedbackTargetsForDraft(draft, vm?.feedback, vm?.state);
    const selected = options.find((option) => option.id === draft.target);
    if (!selected || !selected.available) return;
    const title = this.feedbackTitleInput.value();
    const note = this.feedbackNoteInput.value();
    const inputKey = feedbackPreviewInputKey(draft, title, note);
    const previewHash =
      this.feedbackPreview?.status === "ready" &&
      this.feedbackPreview.inputKey === inputKey
        ? this.feedbackPreview.preview?.previewHash
        : null;
    if (!previewHash) return;
    const args = buildFeedbackCreateArgs(draft, title, note, previewHash);
    if (!args) return;
    this.busyAction = `feedback:create:${draft.fingerprint}`;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let refreshPreview = false;
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setActionError("feedback", res);
          refreshPreview = res.code === 5;
          return;
        }
        const receipt = parseFeedbackCreateOutput(res.stdout);
        this.clearFeedbackDraft();
        this.feedbackTitleInput.blur();
        this.feedbackNoteInput.blur();
        if (receipt) {
          this.lastCreatedFeedback = {
            issueUrl: receipt.issueUrl,
            targetRepo: receipt.targetRepo,
            title: receipt.title,
          };
        }
      } catch (err) {
        this.setActionError("feedback", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) {
          if (refreshPreview && this.feedbackDraft?.key === draft.key) {
            this.requestFeedbackPreview(cx);
          } else {
            cx.notify();
          }
        }
      }
    });
  }

  dismissFeedbackCandidate(candidate, cx) {
    const args = buildFeedbackDismissArgs(candidate);
    if (this.closed || checking() || this.busyAction || !args) return;
    this.busyAction = `feedback:dismiss:${candidate.fingerprint}`;
    this.actionNotice = null;
    if (this.feedbackDraft?.fingerprint === candidate.fingerprint) {
      this.clearFeedbackDraft();
    }
    if (this.feedbackTargetPicker?.fingerprint === candidate.fingerprint) {
      this.feedbackTargetPicker = null;
    }
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setActionError("feedback", res);
        } else {
          await this.dismissMergedFeedbackDuplicates(candidate);
        }
      } catch (err) {
        this.setActionError("feedback", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  openReplyComposer(fp, cx, prefill = "") {
    if (this.replyingFp === fp) return;
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const item = vm?.interventions.find((entry) => entry.fingerprint === fp);
    if (!item || !item.canInlineReply || item.delivery === "sending") return;
    this.syncActiveDraft();
    this.productConfirm = null;
    this.clearFeedbackDraft();
    this.replyingFp = fp;
    const resolved = resolveInterventionDraft(this.lastDraftByFp, fp, prefill);
    this.draftBaseline = resolved.fromDraft
      ? null
      : { fp, value: resolved.value };
    this.replyInput.set_value(resolved.value);
    this.replyInput.focus();
    cx.notify();
  }

  closeReplyComposer(cx) {
    this.syncActiveDraft();
    this.replyingFp = null;
    this.draftBaseline = null;
    this.replyInput.blur();
    cx.notify();
  }

  openProductConfirm(item, action, optionKey, cx) {
    if (!item?.canDecideProduct) return;
    if (this.productConfirm?.fp === item.fingerprint) return;
    this.syncActiveDraft();
    this.replyingFp = null;
    this.clearFeedbackDraft();
    const fallback = defaultProductConfirmNote(
      item,
      action,
      optionKey,
      this.locale,
    );
    const resolved = resolveInterventionDraft(
      this.lastDraftByFp,
      item.fingerprint,
      fallback,
    );
    this.productConfirm = { fp: item.fingerprint, action, optionKey };
    this.draftBaseline = resolved.fromDraft
      ? null
      : { fp: item.fingerprint, value: resolved.value };
    this.replyInput.set_value(resolved.value);
    this.replyInput.focus();
    cx.notify();
  }

  selectProductOption(item, optionKey, cx) {
    if (!item?.canDecideProduct) return;
    const current = this.productConfirm;
    if (!current || current.fp !== item.fingerprint) {
      this.openProductConfirm(item, "decide", optionKey, cx);
      return;
    }
    if (current.action !== "decide" || current.optionKey === optionKey) return;
    const prevDefault = defaultProductConfirmNote(
      item,
      current.action,
      current.optionKey,
      this.locale,
    );
    const currentNote = this.replyInput.value();
    this.productConfirm = { ...current, optionKey };
    if (currentNote.trim().length === 0 || currentNote === prevDefault) {
      const nextDefault = defaultProductConfirmNote(
        item,
        "decide",
        optionKey,
        this.locale,
      );
      this.lastDraftByFp = clearInterventionDraft(
        this.lastDraftByFp,
        item.fingerprint,
      );
      this.draftBaseline = { fp: item.fingerprint, value: nextDefault };
      this.replyInput.set_value(nextDefault);
    } else {
      this.syncActiveDraft();
    }
    this.replyInput.focus();
    cx.notify();
  }

  cancelProductConfirm(cx) {
    this.syncActiveDraft();
    this.productConfirm = null;
    this.draftBaseline = null;
    this.replyInput.blur();
    cx.notify();
  }

  submitProductDecision(item, cx) {
    const confirm = this.productConfirm;
    const note = this.replyInput.value().trim();
    if (
      !item?.canDecideProduct ||
      !confirm ||
      confirm.fp !== item.fingerprint ||
      !note ||
      !item.product
    )
      return;
    const fp = item.fingerprint;
    const args = [
      confirm.action,
      "--id",
      item.product.id,
      "--if-revision",
      item.product.revision,
      "--note",
      note,
    ];
    if (confirm.action === "decide" && confirm.optionKey) {
      args.push("--option", confirm.optionKey);
    }
    this.syncActiveDraft();
    this.runMutation(
      `product:${fp}`,
      "cockpit-tick",
      args,
      cx,
      ACTION_TIMEOUT_MS,
      () => {
        this.lastDraftByFp = clearInterventionDraft(this.lastDraftByFp, fp);
        if (this.productConfirm?.fp === fp) {
          this.productConfirm = null;
          this.draftBaseline = null;
          this.replyInput.set_value("");
          this.replyInput.blur();
        }
      },
    );
  }

  runArbitrate(repo, cx) {
    if (!repo) return;
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const blockReason = arbitrateBlockReason(vm, repo, this.locale);
    if (blockReason) {
      this.setNotice("warn", blockReason);
      cx.notify();
      return;
    }
    const ctx = focused();
    const args = ["arbitrate", "--repo", repo, "--mode", "prepare"];
    if (ctx?.space) args.push("--space", ctx.space);
    this.runMutation(
      "arbitrate",
      "cockpit-tick",
      args,
      cx,
      LAUNCH_TIMEOUT_MS,
      () => {
        this.arbitrateDrawerOpen = false;
      },
    );
  }

  submitActiveReply(cx) {
    const vm = buildViewModel(
      this.parsed.state,
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    if (this.productConfirm) {
      const item = vm?.interventions.find(
        (entry) => entry.fingerprint === this.productConfirm.fp,
      );
      if (item && item.canDecideProduct) this.submitProductDecision(item, cx);
      return;
    }
    if (!this.replyingFp) return;
    const item = vm?.interventions.find(
      (entry) => entry.fingerprint === this.replyingFp,
    );
    if (!item || !item.canInlineReply || item.delivery === "sending") return;
    this.submitReply(item, item.delivery === "uncertain", cx);
  }

  submitReply(item, confirmRetry, cx, explicitAnswer = null) {
    const answer = String(
      explicitAnswer !== null && explicitAnswer !== undefined
        ? explicitAnswer
        : this.replyInput.value(),
    ).trim();
    if (!answer || !item?.fingerprint || this.busyAction) return;
    const vm = buildViewModel(
      this.parsed.state,
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const liveItem = vm?.interventions.find(
      (entry) => entry.fingerprint === item.fingerprint,
    );
    if (
      !liveItem ||
      !liveItem.canInlineReply ||
      liveItem.delivery === "sending" ||
      !liveItem.terminal_id
    )
      return;
    const fp = liveItem.fingerprint;
    const hasExplicitAnswer =
      explicitAnswer !== null && explicitAnswer !== undefined;
    this.draftBaseline = null;
    this.lastDraftByFp = setInterventionDraft(
      this.lastDraftByFp,
      fp,
      hasExplicitAnswer ? answer : this.replyInput.value(),
    );
    this.busyAction = `reply:${fp}`;
    this.localDeliveries[fp] = { state: "sending", updatedAt: Date.now() };
    this.actionNotice = null;
    cx.notify();
    const args = [
      "reply",
      "--id",
      liveItem.fingerprint,
      "--terminal",
      liveItem.terminal_id,
      "--fingerprint",
      fp,
      "--answer",
      answer,
    ];
    if (confirmRetry) args.push("--confirm-retry");
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code === 0) {
          this.localDeliveries[fp] = {
            state: "applied",
            updatedAt: Date.now(),
          };
          this.lastDraftByFp = clearInterventionDraft(this.lastDraftByFp, fp);
          if (this.replyingFp === fp) {
            this.replyingFp = null;
            this.draftBaseline = null;
            this.replyInput.set_value("");
            this.replyInput.blur();
          }
          await exec("cockpit-tick", ["once", "--read-only", "--json"], {
            timeout: REFRESH_TIMEOUT_MS,
          }).catch(() => null);
        } else if (res.code === 6) {
          this.localDeliveries[fp] = {
            state: "uncertain",
            updatedAt: Date.now(),
          };
          this.setActionError("reply", res);
        } else {
          this.localDeliveries[fp] = {
            state: res.code === 5 ? "stale" : "uncertain",
            updatedAt: Date.now(),
          };
          this.setActionError("reply", res);
        }
      } catch (err) {
        this.localDeliveries[fp] = {
          state: "uncertain",
          updatedAt: Date.now(),
        };
        this.setActionError("reply", { error: err });
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  isHcDown() {
    return (this.parsed.state?.sources?.hc?.ok ?? false) === false;
  }

  beginUndoableStop(kind, terminalId, fingerprint, cx) {
    if (
      this.closed ||
      checking() ||
      this.busyAction ||
      !terminalId ||
      !fingerprint ||
      this.isHcDown()
    ) {
      return;
    }
    if (this.pendingUndo) {
      const sameTarget =
        this.pendingUndo.terminalId === terminalId &&
        this.pendingUndo.fingerprint === fingerprint &&
        this.pendingUndo.status !== "undoing";
      if (sameTarget) return;
      this.flushPendingUndo(this.pendingUndo, cx);
    }
    const entry = {
      ...buildPendingStopEntry({
        id: ++this.pendingUndoSeq,
        kind,
        terminalId,
        fingerprint,
        state: this.parsed.state,
        nowMs: Date.now(),
      }),
      timer: null,
      finalizeImmediately: false,
      stagePromise: null,
    };
    if (this.replyingFp === fingerprint) {
      this.syncActiveDraft();
      this.replyingFp = null;
      this.draftBaseline = null;
      this.replyInput.blur();
    }
    this.pendingUndo = entry;
    this.actionNotice = null;
    cx.notify();

    const stageArgs =
      kind === "interrupt"
        ? [
            "interrupt",
            "--terminal",
            terminalId,
            "--fingerprint",
            fingerprint,
            "--defer-terminal",
          ]
        : [
            "close",
            "--terminal",
            terminalId,
            "--fingerprint",
            fingerprint,
            "--state",
            "abandoned",
            "--defer-terminal",
          ];

    let resolveStage = null;
    entry.stagePromise = new Promise((resolve) => {
      resolveStage = () => resolve(undefined);
    });
    cx.spawn(async (asyncCx) => {
      try {
        const res = await exec("cockpit-tick", stageArgs, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          if (this.pendingUndo === entry) this.pendingUndo = null;
          this.finalizingStops = this.finalizingStops.filter(
            (item) => item !== entry,
          );
          if (!this.closed) {
            this.setActionError(kind, res);
            asyncCx.notify();
          }
          return;
        }
        try {
          entry.staged = JSON.parse(res.stdout);
        } catch {
          entry.staged = null;
        }
        if (entry.status === "undoing") {
          await this.execRestore(entry, asyncCx);
          return;
        }
        if (this.closed || entry.finalizeImmediately) {
          entry.status = "finalizing";
          if (this.pendingUndo === entry) this.pendingUndo = null;
          await this.execFinalize(entry, this.closed ? null : asyncCx);
          return;
        }
        entry.status = "pending";
        entry.expiresAt = Date.now() + UNDO_WINDOW_MS;
        entry.timer = asyncCx.timer.after(UNDO_WINDOW_MS, (timerCx) => {
          this.finalizePendingUndo(entry, timerCx);
        });
        asyncCx.notify();
      } catch (err) {
        if (this.pendingUndo === entry) this.pendingUndo = null;
        this.finalizingStops = this.finalizingStops.filter(
          (item) => item !== entry,
        );
        if (!this.closed) {
          this.setActionError(kind, { error: err });
          asyncCx.notify();
        }
      } finally {
        resolveStage?.();
      }
    });
  }

  undoPendingStop(cx) {
    const entry = this.pendingUndo;
    if (!entry || entry.status === "undoing" || entry.status === "finalizing") {
      return;
    }
    entry.timer?.cancel?.();
    entry.timer = null;
    if (entry.status === "staging") {
      entry.status = "undoing";
      cx.notify();
      return;
    }
    entry.status = "undoing";
    cx.notify();
    cx.spawn(async (asyncCx) => {
      await this.execRestore(entry, asyncCx);
    });
  }

  async execRestore(entry, cx) {
    try {
      if (shouldRestoreOnUndo(entry.staged)) {
        const res = await exec(
          "cockpit-tick",
          [
            "restore",
            "--run",
            entry.staged.run_id,
            "--state",
            entry.staged.previous_state,
            "--fingerprint",
            entry.fingerprint,
          ],
          { timeout: ACTION_TIMEOUT_MS },
        );
        if (res.code !== 0) {
          if (this.pendingUndo === entry) this.pendingUndo = null;
          if (!this.closed) {
            this.setActionError("restore", res);
            cx?.notify();
          }
          return;
        }
        if (this.pendingUndo === entry) this.pendingUndo = null;
        if (!this.closed) cx?.notify();
        await exec("cockpit-tick", ["once", "--read-only", "--json"], {
          timeout: REFRESH_TIMEOUT_MS,
        }).catch(() => null);
        await this.readStateOnce();
        if (!this.closed) cx?.notify();
        return;
      }
      if (this.pendingUndo === entry) this.pendingUndo = null;
      if (!this.closed) cx?.notify();
    } catch (err) {
      if (this.pendingUndo === entry) this.pendingUndo = null;
      if (!this.closed) {
        this.setActionError("restore", { error: err });
        cx?.notify();
      }
    }
  }

  flushPendingUndo(entry, cx) {
    if (!entry) return;
    if (entry.status === "pending") {
      this.finalizePendingUndo(entry, cx);
    } else if (entry.status === "staging") {
      entry.finalizeImmediately = true;
      if (this.pendingUndo === entry) this.pendingUndo = null;
      this.finalizingStops.push(entry);
    }
  }

  finalizePendingUndo(entry, cx) {
    if (!entry || entry.status !== "pending") return;
    entry.timer?.cancel?.();
    entry.timer = null;
    entry.status = "finalizing";
    if (this.pendingUndo === entry) this.pendingUndo = null;
    this.finalizingStops.push(entry);
    if (!this.closed) cx?.notify();
    cx.spawn(async (asyncCx) => {
      await this.execFinalize(entry, asyncCx);
    });
  }

  async execFinalize(entry, cx) {
    if (!this.finalizingStops.includes(entry)) {
      this.finalizingStops.push(entry);
    }
    const args =
      entry.kind === "interrupt"
        ? [
            "interrupt",
            "--terminal",
            entry.terminalId,
            "--fingerprint",
            entry.fingerprint,
          ]
        : [
            "close",
            "--terminal",
            entry.terminalId,
            "--fingerprint",
            entry.fingerprint,
            "--state",
            "abandoned",
          ];
    try {
      const res = await exec("cockpit-tick", args, {
        timeout: ACTION_TIMEOUT_MS,
      });
      if (res.code === 0) {
        if (!this.closed) {
          await exec("cockpit-tick", ["once", "--read-only", "--json"], {
            timeout: REFRESH_TIMEOUT_MS,
          }).catch(() => null);
        }
      } else {
        if (res.code === 3 && shouldRestoreOnUndo(entry.staged)) {
          await exec(
            "cockpit-tick",
            [
              "restore",
              "--run",
              entry.staged.run_id,
              "--state",
              entry.staged.previous_state,
              "--fingerprint",
              entry.fingerprint,
            ],
            { timeout: ACTION_TIMEOUT_MS },
          ).catch(() => null);
          if (!this.closed) {
            await exec("cockpit-tick", ["once", "--read-only", "--json"], {
              timeout: REFRESH_TIMEOUT_MS,
            }).catch(() => null);
          }
        }
        if (!this.closed) {
          this.setActionError(entry.kind, res);
        }
      }
    } catch (err) {
      if (!this.closed) {
        this.setActionError(entry.kind, { error: err });
      }
    } finally {
      this.finalizingStops = this.finalizingStops.filter(
        (item) => item !== entry,
      );
      if (!this.closed) {
        await this.readStateOnce();
        cx?.notify();
      }
    }
  }

  interruptTerminal(item, cx) {
    if (!item?.terminal_id || !item?.fingerprint) return;
    this.beginUndoableStop("interrupt", item.terminal_id, item.fingerprint, cx);
  }

  closeRun(terminalId, fingerprint, cx, state = "abandoned") {
    if (!terminalId || !fingerprint || this.isHcDown()) return;
    const targetState = state === "to_resume" ? "to_resume" : "abandoned";
    if (targetState === "abandoned") {
      this.beginUndoableStop("close", terminalId, fingerprint, cx);
      return;
    }
    this.runMutation(
      `resume:${fingerprint}`,
      "cockpit-tick",
      [
        "close",
        "--terminal",
        terminalId,
        "--fingerprint",
        fingerprint,
        "--state",
        "to_resume",
      ],
      cx,
      ACTION_TIMEOUT_MS,
      () => {},
    );
  }

  openSidebarPreview() {
    const overlayProps = { mode: "sidebar", preview: true };
    if (this.overrideStateDir) {
      overlayProps.stateDir = this.overrideStateDir;
    }
    openOverlay({
      height: 640,
      keep: false,
      key: "cockpit-sidebar-preview",
      kind: "window",
      mod: "cockpit",
      props: overlayProps,
      width: 280,
    });
  }

  openQuickLaunch(target = null) {
    openOverlay(
      quickLaunchOverlaySpec(
        target,
        this.overrideStateDir ? { stateDir: this.overrideStateDir } : null,
      ),
    );
  }

  currentQuickLaunchProjects() {
    return collectQuickLaunchProjects({
      homeDir: home(),
      initialTarget: this.qlInitialTarget,
      spaces: spaces(),
      state: this.effectiveState(),
    });
  }

  resolveSelectedQuickLaunchProject(filteredProjects) {
    if (!Array.isArray(filteredProjects) || filteredProjects.length === 0) {
      return null;
    }
    if (this.qlUserSelectedProject && this.qlSelectedProjectId) {
      const explicit = filteredProjects.find(
        (entry) => entry.id === this.qlSelectedProjectId,
      );
      if (explicit) return explicit;
    }
    const defaultId = resolveInitialProjectId(filteredProjects, {
      focused: focused(),
      homeDir: home(),
      initialTarget: this.qlInitialTarget,
      spaces: spaces(),
    });
    if (defaultId) {
      if (!this.qlUserSelectedProject) {
        this.qlSelectedProjectId = defaultId;
      }
      return (
        filteredProjects.find((entry) => entry.id === defaultId) ??
        filteredProjects[0] ??
        null
      );
    }
    return filteredProjects[0] ?? null;
  }

  closeQuickLaunchOverlay() {
    const overlay = props()?.overlay ?? null;
    if (overlay) closeOverlay(overlay);
  }

  submitQuickLaunch(cx) {
    if (this.closed || checking() || this.qlBusy) return;
    const projects = this.currentQuickLaunchProjects();
    const filteredProjects = filterQuickLaunchProjects(
      projects,
      this.qlProjectSearchInput?.value?.() ?? "",
    );
    const selectedProject =
      this.resolveSelectedQuickLaunchProject(filteredProjects);
    const args = buildQuickLaunchArgs({
      agent: this.qlAgent,
      branch: this.qlBranchInput?.value?.() ?? "",
      mode: this.qlMode,
      project: selectedProject,
      prompt: this.qlPromptInput?.value?.() ?? "",
    });
    if (!args) return;
    this.qlBusy = true;
    this.qlError = null;
    cx.notify();
    cx.spawn(async (asyncCx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: LAUNCH_TIMEOUT_MS,
        });
        if (this.closed) return;
        if (res.code === 0) {
          this.closeQuickLaunchOverlay();
          return;
        }
        const formatted = formatActionError("launch", res, this.locale);
        this.qlError = formatted.detail || formatted.message;
      } catch (err) {
        if (this.closed) return;
        this.qlError = oneLine(err?.message ?? String(err), 180);
      } finally {
        this.qlBusy = false;
        if (!this.closed) asyncCx.notify();
      }
    });
  }

  onQuickLaunchKeyDown(event, cx) {
    const key = event?.key ?? event?.keystroke ?? "";
    const stroke = event?.keystroke ?? "";
    if (key === "escape") {
      this.closeQuickLaunchOverlay();
      cx.stop_propagation();
      return;
    }
    if (stroke === "cmd-enter" || stroke === "ctrl-enter") {
      this.submitQuickLaunch(cx);
      cx.stop_propagation();
      return;
    }
    if (
      !this.qlPromptFocused &&
      !this.qlBranchFocused &&
      (key === "down" || key === "up")
    ) {
      const projects = this.currentQuickLaunchProjects();
      const filtered = filterQuickLaunchProjects(
        projects,
        this.qlProjectSearchInput?.value?.() ?? "",
      );
      if (filtered.length > 0) {
        const current = this.resolveSelectedQuickLaunchProject(filtered);
        const idx = filtered.findIndex((entry) => entry.id === current?.id);
        const nextIdx =
          idx < 0
            ? 0
            : (idx + (key === "down" ? 1 : filtered.length - 1)) %
              filtered.length;
        this.qlSelectedProjectId = filtered[nextIdx].id;
        this.qlUserSelectedProject = true;
        cx.stop_propagation();
        cx.notify();
      }
      return;
    }
    if (
      key === "enter" &&
      !this.qlPromptFocused &&
      !this.qlBranchFocused &&
      !this.qlProjectSearchFocused
    ) {
      this.submitQuickLaunch(cx);
      cx.stop_propagation();
    }
  }

  renderQuickLaunch(t) {
    const projects = this.currentQuickLaunchProjects();
    const filteredProjects = filterQuickLaunchProjects(
      projects,
      this.qlProjectSearchInput?.value?.() ?? "",
    );
    const selectedProject =
      this.resolveSelectedQuickLaunchProject(filteredProjects);
    return renderQuickLaunchView(
      t,
      {
        agent: this.qlAgent,
        filteredProjects,
        locale: this.locale,
        mode: this.qlMode,
        projects,
        selectedProject,
      },
      {
        branchFocused: this.qlBranchFocused,
        branchInput: this.qlBranchInput,
        busy: this.qlBusy,
        error: this.qlError,
        handle: this.handle,
        projectSearchFocused: this.qlProjectSearchFocused,
        projectSearchInput: this.qlProjectSearchInput,
        promptFocused: this.qlPromptFocused,
        promptInput: this.qlPromptInput,
      },
      {
        close: () => this.closeQuickLaunchOverlay(),
        onKeyDown: (event, nextCx) => this.onQuickLaunchKeyDown(event, nextCx),
        selectAgent: (agentId, nextCx) => {
          this.qlAgent = agentId;
          this.qlError = null;
          nextCx.notify();
        },
        selectMode: (modeId, nextCx) => {
          this.qlMode = modeId;
          this.qlError = null;
          nextCx.notify();
        },
        selectProject: (projectId, nextCx) => {
          this.qlSelectedProjectId = projectId;
          this.qlUserSelectedProject = true;
          this.qlError = null;
          nextCx.notify();
        },
        submit: (nextCx) => this.submitQuickLaunch(nextCx),
      },
    );
  }

  sidebarRailState() {
    const overlay = props()?.overlay ?? null;
    return resolveSidebarRailState(layout(), {
      isOverlay: Boolean(overlay),
      isPreview: this.sidebarPreview,
      measuredWidth: this.sidebarWidth,
    });
  }

  expandSidebar() {
    const commands = resolveExpandSidebarCommands(layout(), (key) =>
      shared(key),
    );
    for (const action of commands) {
      run(action.command, action.args);
    }
  }

  currentSpacesViewModel(nowMs) {
    const controller = this.spacesController;
    const allSpaces = spaces() ?? [];
    const allPanes = controller ? controller.safePanes() : [];
    const allMachines = controller ? controller.safeMachines() : [];
    if (controller) {
      controller.syncSpaceOrder(allSpaces, allPanes, allMachines);
    }
    return buildSpacesModel({
      agents: agents(),
      focused: focused(),
      gitByLocation: controller?.git ?? {},
      homeDir: home(),
      localDeliveries: this.localDeliveries,
      locale: this.locale,
      nowMs,
      panes: allPanes,
      pendingStops: [this.pendingUndo, ...this.finalizingStops],
      spaces: allSpaces,
      state: this.effectiveState(nowMs),
      terminals: terminals(),
    });
  }

  activateSpaceRow(row) {
    const controller = this.spacesController;
    if (controller?.justDragged) {
      controller.justDragged = false;
      return;
    }
    if (!row?.clickAction) return;
    run(row.clickAction.command, row.clickAction.args);
  }

  revealActiveSpace(activeSpaceId, activeAt, narrow) {
    if (
      activeSpaceId === this.revealedSpaceId &&
      activeAt === this.revealedAt &&
      narrow === this.revealedNarrow
    ) {
      return;
    }
    this.revealedSpaceId = activeSpaceId;
    this.revealedAt = activeAt;
    this.revealedNarrow = narrow;
    if (activeAt >= 0) {
      this.scroll?.scroll_to_item?.(activeAt);
    }
  }

  onSidebarKeyDown(event, cx) {
    const key = event?.key ?? event?.keystroke ?? "";
    if (event?.keystroke === "cmd-shift-n") {
      this.openQuickLaunch();
      cx.stop_propagation();
      return;
    }
    if (key === "r") {
      this.triggerReadOnlyRefresh(cx);
      cx.stop_propagation();
    }
  }

  renderSidebar(t, nowMs) {
    const overlay = props()?.overlay ?? null;
    const railState = this.sidebarRailState();
    const controller = this.spacesController;
    const allSpaces = spaces() ?? [];
    const allMachines = controller ? controller.safeMachines() : [];
    const vm = this.currentSpacesViewModel(nowMs);
    const colors = controller
      ? controller.assignColors(allSpaces, allMachines)
      : {};
    const fromIndex =
      controller && controller.pressed !== null
        ? allSpaces.findIndex((space) => space.id === controller.pressed)
        : -1;
    let activeAt = -1;

    const tree = renderSpacesSidebar(
      t,
      vm,
      {
        canExpand: railState.canExpand,
        colors,
        copiedLogin: controller?.copiedLogin ?? null,
        coreMachines: controller?.machines ?? [],
        foldedMachines: controller?.folded ?? new Set(),
        fromIndex,
        handle: this.handle,
        hoveredRowId: controller?.hoveredRowId ?? null,
        machines: allMachines,
        narrow: railState.narrow,
        overSpaceId: controller?.over ?? null,
        overlay,
        parseError: this.parsed.error,
        parsedKind: this.parsed.kind,
        pressedSpaceId: controller?.pressed ?? null,
        rawSpaces: allSpaces,
        reconnecting: controller?.reconnecting ?? {},
        refreshing: this.refreshing,
        scroll: this.scroll,
        showHeader: this.sidebarPreview || Boolean(overlay),
        shownSpaceIds: controller?.shown ?? null,
      },
      {
        activateRow: (row) => this.activateSpaceRow(row),
        cancelDrag: (nextCx) => controller?.cancelDrag(nextCx),
        closeOverlay: () => {
          if (overlay) closeOverlay(overlay);
        },
        copyLogin: (command, nextCx) => {
          nextCx?.write_to_clipboard?.(command);
          if (controller) controller.copiedLogin = command;
          nextCx?.notify?.();
        },
        expandSidebar: () => this.expandSidebar(),
        isMachineRebuilt: (machine) => controller?.rebuilt(machine) ?? false,
        newSpace: (machine) =>
          run("space.new", machine ? { machine } : undefined),
        onActiveAt: (index) => {
          activeAt = index;
          if (controller) controller.activeAt = index;
        },
        onKeyDown: (event, nextCx) => this.onSidebarKeyDown(event, nextCx),
        onRowMouseDown: (row) => {
          if (!controller || !row?.spaceId) return;
          controller.pressed = row.spaceId;
          controller.over = row.spaceId;
          controller.justDragged = false;
        },
        onRowMouseMove: (row, nextCx) => {
          if (!controller || controller.pressed === null || !row?.spaceId)
            return;
          const source = allSpaces.find(
            (space) => space.id === controller.pressed,
          );
          const over =
            source && (source.machine ?? null) === (row.machine ?? null)
              ? row.spaceId
              : null;
          if (controller.over !== over) {
            controller.over = over;
            nextCx?.notify?.();
          }
        },
        onRowMouseUp: (row, nextCx) => {
          if (!controller || !row?.spaceId) return;
          const from = controller.pressed;
          const over = controller.over;
          controller.pressed = null;
          controller.over = null;
          if (from !== null && over === row.spaceId && from !== row.spaceId) {
            controller.justDragged = true;
            const index = (spaces() ?? []).findIndex(
              (space) => space.id === row.spaceId,
            );
            if (index !== -1) {
              run("space.move", { id: from, index: index + 1 });
            }
          }
          nextCx?.notify?.();
        },
        onSizeChange: (size, nextCx) => {
          const zoom = Number(settings()?.zoom) || 1;
          const nextWidth = Math.round((size?.width ?? 268) / zoom);
          if (!Number.isFinite(nextWidth) || nextWidth <= 0) return;
          const prevNarrow = this.sidebarRailState().narrow;
          this.sidebarWidth = nextWidth;
          if (controller && controller.activeAt >= 0) {
            this.scroll?.scroll_to_item?.(controller.activeAt);
          }
          if (this.sidebarRailState().narrow !== prevNarrow) {
            nextCx.notify();
          }
        },
        openMachineLogoutHelp: () =>
          openOverlay({ kind: "dialog", mod: "machine-add", width: 560 }),
        openMachineSettings: () => run("app.settings", { section: "machines" }),
        openQuickLaunchForProject: (row) => {
          if (!row || !row.canQuickLaunch || row.machine) return;
          this.openQuickLaunch({
            folder: row.worktree ?? null,
            name: row.projectName ?? row.title ?? null,
            repo: row.repo ?? null,
            spaceId: row.spaceId ?? null,
          });
        },
        openSpaceMenu: (row) => controller?.openSpaceMenu(row?.spaceId),
        reconnectMachine: (machine, nextCx) =>
          controller?.reconnect(machine, vm.locale, nextCx),
        refresh: (nextCx) => this.triggerReadOnlyRefresh(nextCx),
        setHoveredRow: (rowId, on, nextCx) => {
          if (!controller) return;
          if (on) controller.hoveredRowId = rowId;
          else if (controller.hoveredRowId === rowId) {
            controller.hoveredRowId = null;
          }
          nextCx?.notify?.();
        },
        toggleMachineFold: (machineName, nextCx) => {
          if (!controller) return;
          if (controller.folded.has(machineName)) {
            controller.folded.delete(machineName);
          } else {
            controller.folded.add(machineName);
          }
          controller.save("machines.folded", [...controller.folded]);
          nextCx?.notify?.();
        },
      },
    );

    const activeSpaceId = allSpaces.find((space) => space.active)?.id ?? null;
    this.revealActiveSpace(activeSpaceId, activeAt, railState.narrow);
    return tree;
  }

  focusTerminal(terminalId) {
    if (!terminalId || this.isHcDown()) return;
    run("pane.focus", { terminal: terminalId });
  }

  peekTerminal(terminalId) {
    if (!terminalId || this.isHcDown()) return;
    run("terminal.peek", { terminal: terminalId });
  }

  focusNextUrgent(cx) {
    const vm = buildViewModel(
      this.parsed.state,
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const target = pickNextFocusTarget(vm);
    if (!target) return;
    this.applyNavigationChange(selectTab(this.nav, target.tab, TABS), cx);
    if (target.kind === "terminal" && !vm.hcDown)
      this.focusTerminal(target.terminal);
    else this.handle.focus();
    cx.notify();
  }

  focusNextUrgentFromTabs(cx) {
    const vm = buildViewModel(
      this.parsed.state,
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    const target = pickNextFocusTarget(vm);
    if (!target) return;
    if (typeof setShared === "function") {
      setShared(SHARED_NAV_KEY, {
        activeTab: target.tab,
        secondaryView: null,
      });
    }
    run("layout.show", { id: COCKPIT_PANEL_ID });
    if (target.kind === "terminal" && !vm.hcDown) {
      this.focusTerminal(target.terminal);
    }
    cx.notify();
  }

  publishSharedNav(nav) {
    if (this.standaloneMode || typeof setShared !== "function") return;
    const next = {
      activeTab: nav.activeTab,
      secondaryView: nav.secondaryView ?? null,
    };
    this.lastSharedNavKey = `${next.activeTab}:${next.secondaryView ?? ""}`;
    setShared(SHARED_NAV_KEY, next);
  }

  syncNavFromShared() {
    if (this.standaloneMode) return;
    const sharedNav = readSharedNav(
      shared(SHARED_NAV_KEY),
      TABS,
      SECONDARY_VIEW_RENDERERS,
    );
    if (!sharedNav) return;
    const key = `${sharedNav.activeTab}:${sharedNav.secondaryView ?? ""}`;
    if (key === this.lastSharedNavKey) return;
    this.lastSharedNavKey = key;
    this.nav = sharedNav;
  }

  handleTabButtonClick(tabId, cx) {
    const panelVisible = isCockpitPanelVisible(layout());
    const currentNav =
      readSharedNav(shared(SHARED_NAV_KEY), TABS, SECONDARY_VIEW_RENDERERS) ??
      createNavigationState(null, TABS);
    const outcome = resolveTabButtonAction({
      currentNav,
      panelVisible,
      tabId,
      tabs: TABS,
    });
    if (outcome.action === "hide") {
      run("layout.hide", { id: COCKPIT_PANEL_ID });
    } else if (outcome.action === "show") {
      if (typeof setShared === "function") {
        setShared(SHARED_NAV_KEY, outcome.nav);
      }
      if (outcome.needsShow) {
        run("layout.show", { id: COCKPIT_PANEL_ID });
      }
    }
    cx.notify();
  }

  renderTabs(t, nowMs) {
    const vm = buildViewModel(
      this.effectiveState(nowMs),
      terminals(),
      nowMs,
      this.localDeliveries,
      this.locale,
    );
    const panelVisible = isCockpitPanelVisible(layout());
    const currentNav =
      readSharedNav(shared(SHARED_NAV_KEY), TABS, SECONDARY_VIEW_RENDERERS) ??
      createNavigationState(null, TABS);
    const model = buildTabButtonsModel({
      currentNav,
      locale: this.locale,
      panelVisible,
      refreshing: this.isRefreshing(nowMs),
      vm,
    });
    return renderTabButtons(t, model, {
      toggleTab: (tabId, nextCx) => this.handleTabButtonClick(tabId, nextCx),
    });
  }

  applyNavigationChange(nextNav, cx) {
    if (nextNav === this.nav) return;
    this.syncActiveDraft();
    const prevTab = this.nav.activeTab;
    const prevSecondary = this.nav.secondaryView;
    this.nav = nextNav;
    this.publishSharedNav(nextNav);
    this.hoveredRow = null;
    this.openLaunchMenuId = null;
    if (nextNav.secondaryView || nextNav.activeTab !== prevTab) {
      this.triageSearchFocused = false;
      this.triageSearchInput?.blur?.();
    }
    if (!prevSecondary && nextNav.secondaryView) {
      this.replyInput?.blur?.();
      this.feedbackTitleInput?.blur?.();
      this.feedbackNoteInput?.blur?.();
      this.handle?.focus?.();
    } else if (
      prevSecondary &&
      !nextNav.secondaryView &&
      nextNav.activeTab === prevTab &&
      nextNav.activeTab === "yours"
    ) {
      if (this.replyingFp || this.productConfirm) {
        this.replyInput?.focus?.();
      } else if (this.feedbackDraft) {
        this.feedbackTitleInput?.focus?.();
      }
    }
    cx.notify();
  }

  selectTab(tabId, cx) {
    this.applyNavigationChange(selectTab(this.nav, tabId, TABS), cx);
  }

  stepTab(delta, cx) {
    this.applyNavigationChange(stepTab(this.nav, delta, TABS), cx);
  }

  openSecondaryView(viewId, cx) {
    this.applyNavigationChange(
      openSecondaryView(this.nav, viewId, SECONDARY_VIEW_RENDERERS),
      cx,
    );
  }

  toggleSecondaryView(viewId, cx) {
    this.applyNavigationChange(
      toggleSecondaryView(this.nav, viewId, SECONDARY_VIEW_RENDERERS),
      cx,
    );
  }

  closeSecondaryView(cx) {
    this.applyNavigationChange(closeSecondaryView(this.nav), cx);
  }

  onKeyDown(event, cx) {
    const key = event?.key ?? event?.keystroke ?? "";
    if (event?.keystroke === "cmd-shift-n") {
      this.openQuickLaunch();
      cx.stop_propagation();
      return;
    }
    if (this.nav.secondaryView) {
      if (key === "escape") {
        this.closeSecondaryView(cx);
        cx.stop_propagation();
      } else if (key === "r") {
        this.triggerReadOnlyRefresh(cx);
        cx.stop_propagation();
      }
      return;
    }
    if (this.feedbackTargetPicker && key === "escape") {
      this.cancelFeedbackTargetPicker(cx);
      cx.stop_propagation();
      return;
    }
    if (this.triageSearchFocused) {
      if (key === "escape") {
        if ((this.triageSearchInput?.value?.() ?? "").length > 0) {
          this.triageSearchInput?.set_value?.("");
        } else {
          this.triageSearchFocused = false;
          this.triageSearchInput?.blur?.();
          this.handle?.focus?.();
        }
        cx.stop_propagation();
        cx.notify();
      }
      return;
    }
    if (this.replyingFp || this.productConfirm || this.feedbackDraft) return;
    if (key === "right" || key === "l") {
      this.stepTab(1, cx);
      cx.stop_propagation();
    } else if (key === "left" || key === "h") {
      this.stepTab(-1, cx);
      cx.stop_propagation();
    } else if (key === "home") {
      this.selectTab(TABS[0].id, cx);
      cx.stop_propagation();
    } else if (key === "end") {
      this.selectTab(TABS[TABS.length - 1].id, cx);
      cx.stop_propagation();
    } else if (/^[1-9]$/.test(key)) {
      const targetTab = TABS[Number(key) - 1];
      if (targetTab) {
        this.selectTab(targetTab.id, cx);
        cx.stop_propagation();
      }
    } else if (key === "r") {
      this.triggerReadOnlyRefresh(cx);
      cx.stop_propagation();
    }
  }

  renderStandaloneTabs(t, vm, compact) {
    const model = buildTabButtonsModel({
      currentNav: this.nav,
      locale: this.locale,
      panelVisible: true,
      refreshing: false,
      vm,
    });
    return renderStandaloneTabBar(
      t,
      model,
      {
        selectTab: (tabId, nextCx) => this.selectTab(tabId, nextCx),
      },
      compact,
    );
  }

  renderFooter(t, vm, nowMs = Date.now()) {
    const footerModel = buildFooterModel({
      activeSecondary: this.nav.secondaryView,
      busyConfig: this.busyConfig,
      locale: this.locale,
      refreshing: this.isRefreshing(nowMs),
      registeredViews: SECONDARY_VIEW_RENDERERS,
      vm,
    });
    return renderFooter(t, footerModel, {
      openSecondary: (viewId, nextCx) => this.openSecondaryView(viewId, nextCx),
      togglePause: (nextPaused, nextCx) =>
        this.setConfig("paused", nextPaused, nextCx),
      toggleSecondary: (viewId, nextCx) =>
        this.toggleSecondaryView(viewId, nextCx),
    });
  }

  renderEmptyState(t) {
    const isLoading = this.parsed.kind === "loading";
    const copy = formatEmptyState(this.parsed, this.locale, this.refreshing);
    return v_flex()
      .id("cockpit-empty")
      .p(12)
      .gap(8)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(iconFor(t, "hc", isLoading ? t.muted : t.blocked, 14))
          .child(
            div()
              .font_semibold()
              .text_size(12)
              .text_color(isLoading ? t.foreground : t.blocked)
              .child(copy.title),
          ),
      )
      .child(div().text_size(11.5).text_color(t.muted).child(copy.body))
      .child(
        h_flex().child(
          actionButton(
            t,
            "empty-refresh",
            copy.actionLabel,
            this.refreshing,
            (cx) => this.triggerReadOnlyRefresh(cx),
            true,
          ),
        ),
      );
  }

  render(cx) {
    if (!checking() && window()?.visible !== false) {
      if (!this.polling) this.startPolling(cx);
      if (!this.watching) this.startWatcher(cx);
    }

    const t = /** @type {Record<string, `#${string}`>} */ (theme());
    const nowMs = Date.now();
    if (this.quickLaunchMode) {
      return this.renderQuickLaunch(t);
    }
    if (this.sidebarMode) {
      return this.renderSidebar(t, nowMs);
    }
    if (this.tabsMode) {
      return this.renderTabs(t, nowMs);
    }
    this.syncNavFromShared();
    const compact = this.width < 360;
    const vm = buildViewModel(
      this.effectiveState(nowMs),
      terminals(),
      nowMs,
      this.localDeliveries,
      this.locale,
    );

    const handlers = {
      setHoveredRow: (id, on, nextCx) => {
        if (on) this.hoveredRow = id;
        else if (this.hoveredRow === id) this.hoveredRow = null;
        nextCx.notify();
      },
      setActivityRepo: (repo, nextCx) => {
        this.activityRepoFilter = repo;
        this.expandedActivityKey = null;
        nextCx.notify();
      },
      setActivityEvent: (event, nextCx) => {
        this.activityEventFilter = event;
        this.expandedActivityKey = null;
        nextCx.notify();
      },
      toggleActivityRow: (rowKey, nextCx) => {
        this.expandedActivityKey =
          this.expandedActivityKey === rowKey ? null : rowKey;
        nextCx.notify();
      },
      toggleSection: (id, nextCx) => {
        if (this.foldedSections.has(id)) {
          this.foldedSections.delete(id);
        } else {
          this.foldedSections.add(id);
          if (
            id === LAUNCH_TRIAGE_SECTION_ID ||
            id === YOURS_TRIAGE_SECTION_ID
          ) {
            this.triageSearchFocused = false;
            this.triageSearchInput?.blur?.();
          }
        }
        nextCx.notify();
      },
      clearTriageSearch: (nextCx) => {
        this.triageSearchInput?.set_value?.("");
        nextCx.notify();
      },
      toggleDecisionExpand: (fp, nextCx) => {
        if (this.expandedDecisions.has(fp)) this.expandedDecisions.delete(fp);
        else this.expandedDecisions.add(fp);
        nextCx.notify();
      },
      focusTerminal: (terminalId) => this.focusTerminal(terminalId),
      peekTerminal: (terminalId) => this.peekTerminal(terminalId),
      openUrl: (url, nextCx) => {
        if (typeof url === "string" && url.startsWith("https://"))
          nextCx.open_url(url);
      },
      openSecondary: (viewId, nextCx) => this.openSecondaryView(viewId, nextCx),
      openQuickLaunch: () => this.openQuickLaunch(),
      openQuickLaunchForRepo: (entry) =>
        this.openQuickLaunch({
          folder: entry?.checkout ?? null,
          name: entry?.shortName ?? null,
          repo: entry?.repo ?? null,
        }),
      toggleSecondary: (viewId, nextCx) =>
        this.toggleSecondaryView(viewId, nextCx),
      closeSecondary: (nextCx) => this.closeSecondaryView(nextCx),
      setConfig: (key, value, nextCx) => this.setConfig(key, value, nextCx),
      togglePin: (workId, pin, nextCx) => this.togglePin(workId, pin, nextCx),
      triageIssue: (action, item, nextCx) =>
        this.triageIssue(action, item, nextCx),
      openReply: (fp, nextCx, prefill = "") =>
        this.openReplyComposer(fp, nextCx, prefill),
      cancelReply: (nextCx) => this.closeReplyComposer(nextCx),
      openProductConfirm: (item, action, optionKey, nextCx) =>
        this.openProductConfirm(item, action, optionKey, nextCx),
      selectProductOption: (item, optionKey, nextCx) =>
        this.selectProductOption(item, optionKey, nextCx),
      cancelProductConfirm: (nextCx) => this.cancelProductConfirm(nextCx),
      submitProductDecision: (item, nextCx) =>
        this.submitProductDecision(item, nextCx),
      toggleArbitrateDrawer: (nextCx) => {
        this.arbitrateDrawerOpen = !this.arbitrateDrawerOpen;
        if (!this.arbitrateRepo && vm?.arbitratableRepos?.length > 0) {
          this.arbitrateRepo =
            vm.arbitratableRepos.find(
              (candidate) => !arbitrateBlockReason(vm, candidate),
            ) ?? vm.arbitratableRepos[0];
        }
        nextCx.notify();
      },
      setArbitrateRepo: (repo, nextCx) => {
        this.arbitrateRepo = repo;
        nextCx.notify();
      },
      runArbitrate: (repo, nextCx) => this.runArbitrate(repo, nextCx),
      submitReply: (item, retry, nextCx) =>
        this.submitReply(item, retry, nextCx),
      submitSavedDraft: (item, draftText, retry, nextCx) =>
        this.submitReply(item, retry, nextCx, draftText),
      submitReplyOption: (item, option, retry, nextCx) =>
        this.submitReply(item, retry, nextCx, agentOptionAnswer(option)),
      interruptTerminal: (item, nextCx) => this.interruptTerminal(item, nextCx),
      openFolder: (folderPath, nextCx) => this.openFolder(folderPath, nextCx),
      dismissPruneFailure: (item, nextCx) =>
        this.dismissPruneFailure(item, nextCx),
      openFeedbackForIntervention: (item, nextCx) =>
        this.openFeedbackForIntervention(item, nextCx),
      noteFeedbackCandidate: (candidate, nextCx) =>
        this.noteFeedbackCandidate(candidate, nextCx),
      chooseFeedbackTargetAndNote: (candidate, targetRepo, nextCx) =>
        this.chooseFeedbackTargetAndNote(candidate, targetRepo, nextCx),
      cancelFeedbackTargetPicker: (nextCx) =>
        this.cancelFeedbackTargetPicker(nextCx),
      setFeedbackTarget: (targetId, nextCx) =>
        this.setFeedbackTarget(targetId, nextCx),
      cancelFeedback: (nextCx) => this.cancelFeedback(nextCx),
      submitFeedbackCreate: (nextCx) => this.submitFeedbackCreate(nextCx),
      dismissFeedbackCandidate: (candidate, nextCx) =>
        this.dismissFeedbackCandidate(candidate, nextCx),
      clearLastCreatedFeedback: (nextCx) => {
        this.lastCreatedFeedback = null;
        nextCx.notify();
      },
      closeRun: (terminalId, fp, nextCx, state = "abandoned") =>
        this.closeRun(terminalId, fp, nextCx, state),
      closeDrawer: (nextCx) => {
        this.drawer = null;
        nextCx.notify();
      },
      toggleLaunchMenu: (rowId, nextCx) => {
        this.openLaunchMenuId =
          rowId && this.openLaunchMenuId !== rowId ? rowId : null;
        nextCx.notify();
      },
      setDrawerTemplate: (tpl, nextCx) => {
        if (this.drawer) this.drawer = { ...this.drawer, template: tpl };
        nextCx.notify();
      },
      toggleDrawerPrompt: (nextCx) => {
        if (this.drawer) {
          this.drawer = {
            ...this.drawer,
            promptExpanded: !this.drawer.promptExpanded,
          };
        }
        nextCx.notify();
      },
      editPrompt: (path) => this.editPrompt(path),
      confirmLaunch: (nextCx) => this.confirmLaunch(nextCx),
      openTicketLaunch: (ticket, nextCx) => {
        const blockReason = ticketLaunchBlockReason(vm, ticket);
        const meta = launchItemMeta(
          vm?.state,
          { kind: "ticket", repo: ticket.repo },
          this.locale,
        );
        this.openLaunchDrawer(
          {
            actionKey: `launch:${ticket.work_id}`,
            kind: "ticket",
            workId: ticket.work_id,
            repo: ticket.repo,
            title: ticket.title,
            typeLabel: meta.typeLabel,
            modeLabel: meta.modeLabel,
            ifUpdatedAt: ticket.updated_at,
            blockReason,
            target: ticket,
          },
          nextCx,
        );
      },
      openReviewLaunch: (review, nextCx) => {
        const blockReason = reviewLaunchBlockReason(vm, review);
        const meta = launchItemMeta(
          vm?.state,
          { kind: "review", repo: review.repo },
          this.locale,
        );
        this.openLaunchDrawer(
          {
            actionKey: `launch:${review.work_id}`,
            kind: "review",
            workId: review.work_id,
            repo: review.repo,
            title: review.title,
            typeLabel: meta.typeLabel,
            modeLabel: meta.modeLabel,
            ifSha: review.head_sha,
            blockReason,
            target: review,
          },
          nextCx,
        );
      },
      openFixLaunch: (ticket, nextCx) => {
        const prWorkId = prWorkIdForTicket(ticket);
        if (!prWorkId) return;
        const effectivePr = effectiveTicketPr(vm?.state, ticket);
        const blockReason = fixLaunchBlockReason(vm, ticket);
        const meta = launchItemMeta(
          vm?.state,
          { kind: "fix", pr: effectivePr, repo: ticket.repo },
          this.locale,
        );
        this.openLaunchDrawer(
          {
            actionKey: `fix:${ticket.work_id}`,
            kind: "fix",
            workId: prWorkId,
            sourceWorkId: ticket.work_id,
            repo: ticket.repo,
            title: `${ticket.title} (PR #${ticket.pr.number})`,
            typeLabel: meta.typeLabel,
            modeLabel: meta.modeLabel,
            branch: effectivePr?.head_ref ?? null,
            ifSha: ticket.pr.head_sha,
            blockReason,
            target: {
              repo: ticket.repo,
              number: ticket.pr.number,
              title: ticket.title,
              url: ticket.pr.url,
              branch: effectivePr?.head_ref ?? "auto",
              head_sha: ticket.pr.head_sha,
              failing_checks: formatFixSummaryForPrompt(effectivePr),
            },
          },
          nextCx,
        );
      },
      openPrFixLaunch: (pr, nextCx) => {
        if (!pr?.work_id) return;
        const blockReason = myPrFixLaunchBlockReason(vm, pr);
        const meta = launchItemMeta(
          vm?.state,
          { kind: "fix", pr, repo: pr.repo },
          this.locale,
        );
        this.openLaunchDrawer(
          {
            actionKey: `fix:${pr.work_id}`,
            kind: "fix",
            workId: pr.work_id,
            repo: pr.repo,
            title: `${pr.title} (PR #${pr.number})`,
            typeLabel: meta.typeLabel,
            modeLabel: meta.modeLabel,
            branch: pr.head_ref ?? null,
            ifSha: pr.head_sha,
            blockReason,
            target: {
              repo: pr.repo,
              number: pr.number,
              title: pr.title,
              url: pr.url,
              branch: pr.head_ref ?? "auto",
              head_sha: pr.head_sha,
              failing_checks: formatFixSummaryForPrompt(pr),
            },
          },
          nextCx,
        );
      },
      openLaunchItem: (item, nextCx) => {
        if (!item || item.blockReason) return;
        if (item.targetKind === "ticket" && item.target) {
          handlers.openTicketLaunch(item.target, nextCx);
        } else if (item.targetKind === "review" && item.target) {
          handlers.openReviewLaunch(item.target, nextCx);
        } else if (item.targetKind === "pr" && item.target) {
          handlers.openPrFixLaunch(item.target, nextCx);
        } else if (item.targetKind === "ticket_pr" && item.target) {
          handlers.openFixLaunch(item.target, nextCx);
        } else if (item.targetKind === "queue_entry" && item.target) {
          handlers.openQueueLaunch(item.target, nextCx);
        }
      },
      openQueueLaunch: (entry, nextCx) => {
        const resolved = resolveQueueLaunch(vm, entry);
        if (resolved.blockReason || !resolved.target) return;
        if (resolved.kind === "ticket")
          handlers.openTicketLaunch(resolved.target, nextCx);
        else if (resolved.kind === "review")
          handlers.openReviewLaunch(resolved.target, nextCx);
        else if (resolved.kind === "fix") {
          if (resolved.targetKind === "pr")
            handlers.openPrFixLaunch(resolved.target, nextCx);
          else handlers.openFixLaunch(resolved.target, nextCx);
        }
      },
    };

    const selectedArbitrateRepo =
      this.arbitrateRepo && vm?.arbitratableRepos?.includes(this.arbitrateRepo)
        ? this.arbitrateRepo
        : (vm?.arbitratableRepos?.find(
            (candidate) => !arbitrateBlockReason(vm, candidate),
          ) ??
          vm?.arbitratableRepos?.[0] ??
          null);

    const drawerBlock = this.drawer
      ? drawerLaunchBlockDetail(vm, this.drawer)
      : null;
    const activeDrawer = this.drawer
      ? {
          ...this.drawer,
          blockAttention: Boolean(drawerBlock?.attention),
          blockReason: drawerBlock?.reason ?? null,
        }
      : null;

    const ui = {
      locale: this.locale,
      nowMs,
      compact,
      activeTab: this.nav.activeTab,
      secondaryView: this.nav.secondaryView,
      hoveredRow: this.hoveredRow,
      drawer: activeDrawer,
      openLaunchMenuId: this.openLaunchMenuId,
      activityRepoFilter: this.activityRepoFilter,
      activityEventFilter: this.activityEventFilter,
      expandedActivityKey: this.expandedActivityKey,
      foldedSections: this.foldedSections,
      expandedDecisions: this.expandedDecisions,
      busyAction: this.busyAction,
      busyConfig: this.busyConfig,
      triageErrors: this.triageErrors,
      triageSearchFocused: this.triageSearchFocused,
      triageSearchInput: this.triageSearchInput,
      triageSearchQuery: this.triageSearchInput?.value?.() ?? "",
      replyingFp: this.replyingFp,
      productConfirm: this.productConfirm,
      feedbackDraft: this.feedbackDraft,
      feedbackPreview: this.feedbackPreview,
      feedbackTargetPicker: this.feedbackTargetPicker,
      lastCreatedFeedback: this.lastCreatedFeedback,
      feedbackTitleInput: this.feedbackTitleInput,
      feedbackNoteInput: this.feedbackNoteInput,
      feedbackTitleDraft: this.feedbackTitleInput?.value?.() ?? "",
      feedbackNoteDraft: this.feedbackNoteInput?.value?.() ?? "",
      lastDraftByFp: this.lastDraftByFp,
      arbitrateDrawerOpen: this.arbitrateDrawerOpen,
      arbitrateRepo: selectedArbitrateRepo,
      replyInput: this.replyInput,
      replyDraft: this.replyInput.value(),
    };

    const standaloneTabs = this.standaloneMode
      ? this.renderStandaloneTabs(t, vm, compact)
      : null;
    const footer = this.renderFooter(t, vm, nowMs);
    return v_flex()
      .id("cockpit-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_color(t.foreground)
      .text_size(13)
      .track_focus(this.handle)
      .on_key_down((event, nextCx) => this.onKeyDown(event, nextCx))
      .on_size_change((size, nextCx) => {
        const zoom = Number(settings()?.zoom) || 1;
        const nextWidth = Math.round((size?.width ?? 420) / zoom);
        if (Math.abs(nextWidth - this.width) >= 8) {
          this.width = nextWidth;
          nextCx.notify();
        }
      })
      .when(Boolean(standaloneTabs), (root) => root.child(standaloneTabs))
      .child(
        v_flex()
          .id("cockpit-panel")
          .role("tab_panel")
          .flex_1()
          .min_h(0)
          .bg(t.chrome)
          .px(compact ? 8 : 12)
          .py(8)
          .gap(8)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(!vm, (el) => el.child(this.renderEmptyState(t)))
          .when(Boolean(vm), (el) => {
            const activeView = resolveActiveView(this.nav, {
              secondaryViews: SECONDARY_VIEW_RENDERERS,
              tabRenderers: TAB_RENDERERS,
            });
            const body = activeView.render
              ? activeView.render(t, vm, ui, handlers)
              : null;
            return el
              .children(
                renderBanners(
                  t,
                  vm,
                  nowMs,
                  compact,
                  this.actionNotice,
                  (nextCx) => {
                    this.actionNotice = null;
                    nextCx.notify();
                  },
                  this.pendingUndo,
                  (nextCx) => this.undoPendingStop(nextCx),
                ),
              )
              .when(
                activeView.kind === "tab" && Boolean(activeDrawer),
                (panel) =>
                  panel.child(
                    renderLaunchDrawer(t, activeDrawer, ui, handlers),
                  ),
              )
              .when(Boolean(body), (panel) => panel.child(body));
          }),
      )
      .when(Boolean(footer), (root) => root.child(footer));
  }
}

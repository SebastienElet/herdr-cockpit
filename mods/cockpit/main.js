import { View, div, svg } from "gpui-kit";
import {
  InputState,
  ScrollHandle,
  TextareaState,
  h_flex,
  v_flex,
} from "gpui-base";
import {
  buildFeedbackCreateArgs,
  buildFeedbackDismissArgs,
  createFeedbackDraftFromCandidate,
  createFeedbackDraftFromIntervention,
  parseFeedbackCreateOutput,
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
  settings,
  spaces,
  terminals,
  theme,
  watchFolder,
  window,
} from "herdr";
import {
  detectMacOsLocale,
  detectRuntimeLocale,
  getTabs,
  msg,
  normalizeLocale,
} from "./i18n.js";
import {
  DEFAULT_FOLDED_SECTIONS,
  TABS,
  UNDO_WINDOW_MS,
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
  renderArbitrerTab,
  renderBanners,
  renderFileTab,
  renderLaunchDrawer,
  renderPrsTab,
  renderTicketsTab,
} from "./views.js";
import {
  buildSidebarViewModel,
  isSidebarMode,
} from "./unified-sidebar-model.js";
import { renderUnifiedSidebar } from "./unified-sidebar.js";

const FALLBACK_POLL_MS = 10_000;
const WATCH_IDLE_RETRY_MS = 2_000;
const REFRESH_TIMEOUT_MS = 35_000;
const LAUNCH_TIMEOUT_MS = 95_000;
const ACTION_TIMEOUT_MS = 20_000;

export default class Cockpit extends View {
  init(initialProps, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    const modProps = props() ?? initialProps ?? {};
    this.explicitLocale =
      typeof modProps?.locale === "string" && modProps.locale.length > 0
        ? normalizeLocale(modProps.locale)
        : null;
    this.locale = this.explicitLocale ?? detectRuntimeLocale();
    this.sidebarMode = isSidebarMode(modProps);
    this.sidebarPreview = Boolean(modProps?.preview || modProps?.overlay);
    this.searchFocused = false;
    this.searchInput = this.sidebarMode ? this.createSearchInput("") : null;
    this.replyInput = this.sidebarMode ? null : this.createReplyInput("");
    this.feedbackTitleInput = this.sidebarMode
      ? null
      : this.createFeedbackTitleInput("");
    this.feedbackNoteInput = this.sidebarMode
      ? null
      : this.createFeedbackNoteInput("");
    this.activeTab = this.validTab(modProps?.tab) ?? "arbitrer";
    this.originFilter = "all";
    this.ticketsActionableOnly = true;
    this.prsActionableOnly = true;
    this.foldedSections = new Set(DEFAULT_FOLDED_SECTIONS);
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
    this.lastCreatedFeedback = null;
    this.arbitrateDrawerOpen = false;
    this.arbitrateRepo = null;
    this.lastDraftByFp = {};
    this.draftBaseline = null;
    this.drawer = null;
    this.previewReqSeq = 0;
    this.hoveredRow = null;
    this.localDeliveries = {};
    this.parsed = { kind: "loading", state: null, error: null };
    this.stateDir = this.resolveStateDir(modProps);
    this.stateFile = `${this.stateDir}/state.json`;

    if (checking()) return;
    if (!this.explicitLocale) {
      this.detectLocale(cx);
    }
    this.loadState(cx);
    this.startCommands(cx);
    this.startWatcher(cx);
    this.startPolling(cx);
  }

  createSearchInput(value) {
    const input = InputState.new({
      placeholder: msg(this.locale, "sidebar.searchPlaceholder"),
      value,
    });
    input.on("change", (_event, nextCx) => nextCx.notify());
    input.on("focus", (_event, nextCx) => {
      this.searchFocused = true;
      nextCx.notify();
    });
    input.on("blur", (_event, nextCx) => {
      this.searchFocused = false;
      nextCx.notify();
    });
    input.on("submit", (_event, nextCx) => this.submitSidebarSearch(nextCx));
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
    input.on("change", (_event, nextCx) => nextCx.notify());
    input.on("submit", (_event, nextCx) => this.submitFeedbackCreate(nextCx));
    return input;
  }

  createFeedbackNoteInput(value) {
    const input = TextareaState.new({
      placeholder: msg(this.locale, "feedback.notePlaceholder"),
      rows: 2,
      value,
    });
    input.on("change", (_event, nextCx) => nextCx.notify());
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
      if (this.searchInput) {
        const searchValue = this.searchInput.value?.() ?? "";
        const refocusSearch = Boolean(this.searchFocused);
        this.searchInput.release?.();
        this.searchInput = this.createSearchInput(searchValue);
        if (refocusSearch) this.searchInput.focus();
      }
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
      cx.notify();
    });
  }

  validTab(value) {
    return TABS.some((tab) => tab.id === value) ? value : null;
  }

  resolveStateDir(modProps) {
    if (
      typeof modProps?.stateDir === "string" &&
      modProps.stateDir.length > 0
    ) {
      return modProps.stateDir.replace(/\/+$/, "");
    }
    return `${home()}/.local/state/herdr-cockpit`;
  }

  async close() {
    this.closed = true;
    this.stopWatcher();
    this.searchInput?.release?.();
    this.replyInput?.release?.();
    this.feedbackTitleInput?.release?.();
    this.feedbackNoteInput?.release?.();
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
        if (command === "focus") this.handle.focus();
        else if (command === "refresh") this.triggerReadOnlyRefresh(cx);
        else if (command === "preview-sidebar") this.openSidebarPreview();
        else if (command === "focus-next" && !this.sidebarMode)
          this.focusNextUrgent(cx);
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

  setNotice(level, text) {
    this.actionNotice = { level, text: oneLine(text, 160) };
  }

  triggerReadOnlyRefresh(cx) {
    if (this.closed || checking() || this.refreshing) return;
    this.refreshing = true;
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
          this.setNotice(
            "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-tick",
                code: res.code,
              }),
          );
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.refreshing = false;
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
          this.setNotice(
            res.code === 6 ? "warn" : "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", { cmd, code: res.code }),
          );
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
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
          this.setNotice(
            res.code === 6 ? "warn" : "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-config",
                code: res.code,
              }),
          );
        }
      } catch (err) {
        this.pendingConfig = null;
        this.setNotice("error", err?.message ?? String(err));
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
          this.triageErrors[workId] = formatted;
          this.setNotice(formatted.level, formatted.message);
          if (res.code === 5 || res.code === 6) {
            await exec("cockpit-tick", ["once", "--read-only", "--json"], {
              timeout: REFRESH_TIMEOUT_MS,
            }).catch(() => null);
          }
        }
      } catch (err) {
        const formatted = formatTriageError(
          { stderr: err?.message ?? String(err) },
          this.locale,
        );
        this.triageErrors[workId] = formatted;
        this.setNotice(formatted.level, formatted.message);
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  openLaunchDrawer(spec, cx) {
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
              msg(this.locale, "notice.firstMessageUnconfirmed", {
                reason: parsed.reason ?? msg(this.locale, "notice.checkCli"),
                terminalId: parsed.terminal_id,
              }),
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
          this.setNotice(
            "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.openFolderFailed", { path: folderPath }),
          );
          cx.notify();
        }
      } catch (err) {
        if (!this.closed) {
          this.setNotice("error", err?.message ?? String(err));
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
          this.setNotice(
            res.code === 5 || res.code === 6 ? "warn" : "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-tick dismiss",
                code: res.code,
              }),
          );
          if (res.code === 5) {
            await exec("cockpit-tick", ["once", "--read-only", "--json"], {
              timeout: REFRESH_TIMEOUT_MS,
            }).catch(() => null);
          }
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  openFeedbackDraft(draft, cx) {
    if (!draft) return;
    this.syncActiveDraft();
    this.replyingFp = null;
    this.productConfirm = null;
    this.draftBaseline = null;
    this.feedbackDraft = draft;
    this.feedbackTitleInput.set_value(draft.initialTitle ?? "");
    this.feedbackNoteInput.set_value("");
    this.feedbackTitleInput.focus();
    cx.notify();
  }

  openFeedbackForIntervention(item, cx) {
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    this.openFeedbackDraft(createFeedbackDraftFromIntervention(item, vm), cx);
  }

  openFeedbackForCandidate(candidate, cx) {
    const vm = buildViewModel(
      this.effectiveState(),
      terminals(),
      Date.now(),
      this.localDeliveries,
      this.locale,
    );
    this.openFeedbackDraft(createFeedbackDraftFromCandidate(candidate, vm), cx);
  }

  setFeedbackTarget(targetId, cx) {
    if (!this.feedbackDraft || this.busyAction) return;
    this.feedbackDraft = { ...this.feedbackDraft, target: targetId };
    cx.notify();
  }

  cancelFeedback(cx) {
    this.feedbackDraft = null;
    this.feedbackTitleInput.blur();
    this.feedbackNoteInput.blur();
    cx.notify();
  }

  submitFeedbackCreate(cx) {
    if (this.closed || checking() || this.busyAction || !this.feedbackDraft) {
      return;
    }
    const draft = this.feedbackDraft;
    const args = buildFeedbackCreateArgs(
      draft,
      this.feedbackTitleInput.value(),
      this.feedbackNoteInput.value(),
    );
    if (!args) return;
    this.busyAction = `feedback:create:${draft.fingerprint}`;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setNotice(
            res.code === 6 ? "warn" : "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-tick feedback create",
                code: res.code,
              }),
          );
          return;
        }
        const receipt = parseFeedbackCreateOutput(res.stdout);
        this.feedbackDraft = null;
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
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  dismissFeedbackCandidate(candidate, cx) {
    const args = buildFeedbackDismissArgs(candidate);
    if (this.closed || checking() || this.busyAction || !args) return;
    this.busyAction = `feedback:dismiss:${candidate.fingerprint}`;
    this.actionNotice = null;
    if (this.feedbackDraft?.fingerprint === candidate.fingerprint) {
      this.feedbackDraft = null;
    }
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, {
          timeout: ACTION_TIMEOUT_MS,
        });
        if (res.code !== 0) {
          this.setNotice(
            "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-tick feedback dismiss",
                code: res.code,
              }),
          );
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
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
    this.feedbackDraft = null;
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
    this.feedbackDraft = null;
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
    const blockReason = arbitrateBlockReason(vm, repo);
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
          this.setNotice(
            "warn",
            res.stderr || msg(this.locale, "notice.uncertainDelivery"),
          );
        } else {
          this.localDeliveries[fp] = {
            state: res.code === 5 ? "stale" : "uncertain",
            updatedAt: Date.now(),
          };
          this.setNotice(
            "error",
            res.stderr ||
              msg(this.locale, "notice.commandFailed", {
                cmd: "cockpit-tick reply",
                code: res.code,
              }),
          );
        }
      } catch (err) {
        this.localDeliveries[fp] = {
          state: "uncertain",
          updatedAt: Date.now(),
        };
        this.setNotice("error", err?.message ?? String(err));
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
            this.setNotice(
              res.code === 6 ? "warn" : "error",
              res.stderr ||
                res.stdout ||
                msg(this.locale, "notice.commandFailed", {
                  cmd: `cockpit-tick ${kind}`,
                  code: res.code,
                }),
            );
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
          this.setNotice("error", err?.message ?? String(err));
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
            this.setNotice(
              res.code === 5 ? "warn" : "error",
              res.stderr ||
                res.stdout ||
                msg(this.locale, "notice.commandFailed", {
                  cmd: "cockpit-tick restore",
                  code: res.code,
                }),
            );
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
        this.setNotice("error", err?.message ?? String(err));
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
          this.setNotice(
            res.code === 6 ? "warn" : "error",
            res.stderr ||
              res.stdout ||
              msg(this.locale, "notice.commandFailed", {
                cmd: `cockpit-tick ${entry.kind}`,
                code: res.code,
              }),
          );
        }
      }
    } catch (err) {
      if (!this.closed) {
        this.setNotice("error", err?.message ?? String(err));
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
    openOverlay({
      height: 640,
      keep: false,
      key: "cockpit-sidebar-preview",
      kind: "window",
      mod: "cockpit",
      props: { mode: "sidebar", preview: true },
      width: 280,
    });
  }

  currentSidebarViewModel(nowMs) {
    return buildSidebarViewModel({
      agents: agents(),
      focused: focused(),
      localDeliveries: this.localDeliveries,
      locale: this.locale,
      nowMs,
      parseError: this.parsed.error,
      parsedKind: this.parsed.kind,
      pendingStops: [this.pendingUndo, ...this.finalizingStops],
      query: this.searchInput?.value?.() ?? "",
      spaces: spaces(),
      state: this.effectiveState(),
      terminals: terminals(),
    });
  }

  activateWorkItem(row) {
    if (!row?.clickAction) return;
    run(row.clickAction.command, row.clickAction.args);
  }

  submitSidebarSearch(cx) {
    const sidebarVm = this.currentSidebarViewModel(Date.now());
    const first = sidebarVm.orderedRows.find((row) => row.clickable);
    if (first) this.activateWorkItem(first);
    cx.notify();
  }

  onSidebarKeyDown(event, cx) {
    const key = event?.key ?? event?.keystroke ?? "";
    if (key === "escape") {
      if ((this.searchInput?.value?.() ?? "").length > 0) {
        this.searchInput.set_value("");
        cx.notify();
      } else if (this.searchFocused) {
        this.searchInput?.blur?.();
        this.handle.focus();
      }
      cx.stop_propagation();
      return;
    }
    if (this.searchFocused) return;
    if (key === "/" || key === "f") {
      this.searchInput?.focus?.();
      cx.stop_propagation();
    } else if (key === "r") {
      this.triggerReadOnlyRefresh(cx);
      cx.stop_propagation();
    }
  }

  renderSidebar(t, nowMs) {
    const overlay = props()?.overlay ?? null;
    const sidebarVm = this.currentSidebarViewModel(nowMs);
    return renderUnifiedSidebar(
      t,
      sidebarVm,
      {
        handle: this.handle,
        overlay,
        refreshing: this.refreshing,
        scroll: this.scroll,
        searchFocused: this.searchFocused,
        searchInput: this.searchInput,
        showHeader: this.sidebarPreview || Boolean(overlay),
      },
      {
        activateWorkItem: (row) => this.activateWorkItem(row),
        clearSearch: (nextCx) => {
          this.searchInput?.set_value?.("");
          nextCx.notify();
        },
        closeOverlay: () => {
          if (overlay) closeOverlay(overlay);
        },
        onKeyDown: (event, nextCx) => this.onSidebarKeyDown(event, nextCx),
        refresh: (nextCx) => this.triggerReadOnlyRefresh(nextCx),
      },
    );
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
    this.activeTab = target.tab;
    if (target.kind === "terminal" && !vm.hcDown)
      this.focusTerminal(target.terminal);
    else this.handle.focus();
    cx.notify();
  }

  stepTab(delta, cx) {
    const current = TABS.findIndex((tab) => tab.id === this.activeTab);
    this.activeTab = TABS[(current + delta + TABS.length) % TABS.length].id;
    cx.notify();
  }

  onKeyDown(event, cx) {
    if (this.replyingFp || this.productConfirm || this.feedbackDraft) return;
    const key = event?.key ?? event?.keystroke ?? "";
    if (key === "right" || key === "l") {
      this.stepTab(1, cx);
      cx.stop_propagation();
    } else if (key === "left" || key === "h") {
      this.stepTab(-1, cx);
      cx.stop_propagation();
    } else if (key === "home") {
      this.activeTab = TABS[0].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "end") {
      this.activeTab = TABS[TABS.length - 1].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "1" || key === "2" || key === "3" || key === "4") {
      this.activeTab = TABS[Number(key) - 1].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "r") {
      this.triggerReadOnlyRefresh(cx);
      cx.stop_propagation();
    }
  }

  hasLayoutNode(node, id) {
    if (!node || typeof node !== "object") return false;
    if (node.id === id) return true;
    return (
      Array.isArray(node.children) &&
      node.children.some((child) => this.hasLayoutNode(child, id))
    );
  }

  renderHeader(t, vm) {
    const overlay = props()?.overlay;
    const canHide = !overlay && this.hasLayoutNode(layout(), "cockpit");
    const active = vm?.state?.capacity?.active ?? 0;
    const maxActive = vm?.state?.capacity?.max_active ?? 0;
    const paused = Boolean(vm?.state?.paused);
    const busyCfg = Boolean(this.busyConfig);
    const pendingPause = this.busyConfig === "cfg:paused";
    const refreshTip = vm
      ? msg(this.locale, "header.refreshTip", { age: vm.ageLabel })
      : msg(this.locale, "header.refresh");
    return h_flex()
      .h(36)
      .pl(14)
      .pr(10)
      .gap(8)
      .flex_none()
      .items_center()
      .child(
        div()
          .font_medium()
          .text_size(12)
          .text_color(t.foreground)
          .child("Cockpit"),
      )
      .when(Boolean(vm), (row) =>
        row
          .child(
            div()
              .px(5)
              .py(2)
              .rounded(5)
              .flex_none()
              .text_size(11)
              .text_color(active >= maxActive ? t.working : t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(
                msg(this.locale, "header.activeAgentsTip", {
                  active,
                  max: maxActive,
                }),
              )
              .child(`${active}/${maxActive}`),
          )
          .child(
            h_flex()
              .id("header-toggle-pause")
              .role("button")
              .px(6)
              .py(2)
              .gap(5)
              .rounded(5)
              .flex_none()
              .items_center()
              .text_size(11)
              .text_color(pendingPause ? t.working : paused ? t.dim : t.muted)
              .when(busyCfg, (el) =>
                el
                  .opacity(0.55)
                  .tooltip(
                    pendingPause
                      ? msg(this.locale, "header.confirming")
                      : msg(this.locale, "header.configUpdating"),
                  ),
              )
              .when(!busyCfg, (el) =>
                el
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip(
                    paused
                      ? msg(this.locale, "header.autoPausedTip")
                      : msg(this.locale, "header.autoActiveTip"),
                  )
                  .on_click((_e, cx) => this.setConfig("paused", !paused, cx)),
              )
              .child(
                div()
                  .size(5)
                  .rounded(3)
                  .flex_none()
                  .bg(pendingPause ? t.working : paused ? t.dim : t.done),
              )
              .child(
                pendingPause
                  ? paused
                    ? msg(this.locale, "header.pausing")
                    : msg(this.locale, "header.autoStarting")
                  : paused
                    ? msg(this.locale, "header.paused")
                    : msg(this.locale, "header.auto"),
              ),
          ),
      )
      .child(div().flex_1())
      .child(
        div()
          .id("cockpit-refresh")
          .role("button")
          .size(24)
          .flex()
          .items_center()
          .justify_center()
          .rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip(refreshTip)
          .on_click((_e, cx) => this.triggerReadOnlyRefresh(cx))
          .child(
            this.refreshing
              ? iconFor(t, "refresh", t.foreground, 13).spin(900)
              : iconFor(t, "refresh", t.dim, 13),
          ),
      )
      .when(Boolean(overlay) || canHide, (row) =>
        row.child(
          div()
            .id("cockpit-close")
            .role("button")
            .size(24)
            .flex()
            .items_center()
            .justify_center()
            .rounded(6)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => {
              if (overlay) closeOverlay(overlay);
              else run("layout.hide", { id: "cockpit" });
            })
            .child(svg("mods/workspace-chrome/x.svg").size(13)),
        ),
      );
  }

  renderTabBar(t, vm, compact) {
    const tabs = getTabs(this.locale);
    const foot = (side) =>
      svg(`mods/cockpit/icons/foot-${side}.svg`)
        .size(9)
        .absolute()
        .bottom(0)
        .text_color(t.background);
    return h_flex()
      .id("cockpit-tablist")
      .role("tab_list")
      .h(30)
      .px(8)
      .gap(2)
      .flex_none()
      .items_end()
      .children(
        tabs.map((tab, index) => {
          const selected = this.activeTab === tab.id;
          const count = vm ? vm.counts[tab.id] : 0;
          const countColor = selected ? t.muted : t.dim;
          const showLeftFoot = selected && index > 0 && !compact;
          const showRightFoot = selected && !compact;
          const tabEl = h_flex()
            .id(`tab-${tab.id}`)
            .role("tab")
            .aria_selected(selected)
            .h(30)
            .px(compact ? 8 : 12)
            .gap(6)
            .rounded_t(9)
            .items_center()
            .flex_none()
            .cursor_pointer()
            .text_size(compact ? 11.5 : 12)
            .when(selected, (el) =>
              el.bg(t.background).font_medium().text_color(t.foreground),
            )
            .when(!selected, (el) =>
              el
                .text_color(t.dim)
                .hover((s) => s.bg(t.hover).text_color(t.foreground)),
            )
            .on_click((_e, cx) => {
              this.activeTab = tab.id;
              this.hoveredRow = null;
              cx.notify();
            })
            .child(div().child(tab.label))
            .when(Boolean(vm) && count > 0, (el) =>
              el.child(
                div()
                  .text_size(10.5)
                  .text_color(countColor)
                  .child(String(count)),
              ),
            );
          return h_flex()
            .id(`tab-slot-${tab.id}`)
            .relative()
            .h(30)
            .items_start()
            .flex_none()
            .when(showLeftFoot, (el) => el.pl(9))
            .when(showRightFoot, (el) => el.pr(9))
            .child(tabEl)
            .when(showLeftFoot, (el) => el.child(foot("left").left(0)))
            .when(showRightFoot, (el) => el.child(foot("right").right(0)));
        }),
      );
  }

  renderEmptyState(t) {
    const isMissing =
      this.parsed.kind === "missing" || this.parsed.kind === "loading";
    return v_flex()
      .id("cockpit-empty")
      .p(12)
      .gap(8)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(isMissing ? t.border : `${t.blocked}66`)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(iconFor(t, "hc", isMissing ? t.working : t.blocked, 14))
          .child(
            div()
              .font_semibold()
              .text_size(12)
              .text_color(isMissing ? t.foreground : t.blocked)
              .child(
                isMissing
                  ? msg(this.locale, "empty.noStateTitle")
                  : msg(this.locale, "empty.unreadableTitle"),
              ),
          ),
      )
      .child(
        div()
          .text_size(11.5)
          .text_color(t.muted)
          .child(
            isMissing
              ? msg(this.locale, "empty.noStateBody")
              : (this.parsed.error ?? msg(this.locale, "empty.jsonError")),
          ),
      )
      .child(
        h_flex().child(
          actionButton(
            t,
            "empty-refresh",
            this.refreshing
              ? msg(this.locale, "empty.refreshing")
              : msg(this.locale, "empty.refreshReadOnly"),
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
    if (this.sidebarMode) {
      return this.renderSidebar(t, nowMs);
    }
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
      setOrigin: (origin, nextCx) => {
        this.originFilter = origin;
        nextCx.notify();
      },
      toggleSection: (id, nextCx) => {
        if (this.foldedSections.has(id)) this.foldedSections.delete(id);
        else this.foldedSections.add(id);
        nextCx.notify();
      },
      focusTerminal: (terminalId) => this.focusTerminal(terminalId),
      peekTerminal: (terminalId) => this.peekTerminal(terminalId),
      openUrl: (url, nextCx) => {
        if (typeof url === "string" && url.startsWith("https://"))
          nextCx.open_url(url);
      },
      setActionableOnly: (value, nextCx) => {
        if (this.activeTab === "tickets") this.ticketsActionableOnly = value;
        else if (this.activeTab === "prs") this.prsActionableOnly = value;
        nextCx.notify();
      },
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
      submitReplyOption: (item, option, retry, nextCx) =>
        this.submitReply(item, retry, nextCx, agentOptionAnswer(option)),
      interruptTerminal: (item, nextCx) => this.interruptTerminal(item, nextCx),
      openFolder: (folderPath, nextCx) => this.openFolder(folderPath, nextCx),
      dismissPruneFailure: (item, nextCx) =>
        this.dismissPruneFailure(item, nextCx),
      openFeedbackForIntervention: (item, nextCx) =>
        this.openFeedbackForIntervention(item, nextCx),
      openFeedbackForCandidate: (candidate, nextCx) =>
        this.openFeedbackForCandidate(candidate, nextCx),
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
        this.openLaunchDrawer(
          {
            actionKey: `launch:${ticket.work_id}`,
            kind: "ticket",
            workId: ticket.work_id,
            repo: ticket.repo,
            title: ticket.title,
            ifUpdatedAt: ticket.updated_at,
            blockReason,
            target: ticket,
          },
          nextCx,
        );
      },
      openReviewLaunch: (review, nextCx) => {
        const blockReason = reviewLaunchBlockReason(vm, review);
        this.openLaunchDrawer(
          {
            actionKey: `launch:${review.work_id}`,
            kind: "review",
            workId: review.work_id,
            repo: review.repo,
            title: review.title,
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
        this.openLaunchDrawer(
          {
            actionKey: `fix:${ticket.work_id}`,
            kind: "fix",
            workId: prWorkId,
            sourceWorkId: ticket.work_id,
            repo: ticket.repo,
            title: `${ticket.title} (PR #${ticket.pr.number})`,
            ifSha: ticket.pr.head_sha,
            blockReason,
            target: {
              repo: ticket.repo,
              number: ticket.pr.number,
              title: ticket.title,
              url: ticket.pr.url,
              branch: ticket.pr.head_ref ?? "auto",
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
        this.openLaunchDrawer(
          {
            actionKey: `fix:${pr.work_id}`,
            kind: "fix",
            workId: pr.work_id,
            repo: pr.repo,
            title: `${pr.title} (PR #${pr.number})`,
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

    const activeDrawer = this.drawer
      ? {
          ...this.drawer,
          blockReason: drawerLaunchBlockReason(vm, this.drawer),
        }
      : null;

    const ui = {
      locale: this.locale,
      nowMs,
      compact,
      hoveredRow: this.hoveredRow,
      drawer: activeDrawer,
      originFilter: this.originFilter,
      foldedSections: this.foldedSections,
      actionableOnly:
        this.activeTab === "tickets"
          ? this.ticketsActionableOnly
          : this.prsActionableOnly,
      busyAction: this.busyAction,
      busyConfig: this.busyConfig,
      triageErrors: this.triageErrors,
      replyingFp: this.replyingFp,
      productConfirm: this.productConfirm,
      feedbackDraft: this.feedbackDraft,
      lastCreatedFeedback: this.lastCreatedFeedback,
      feedbackTitleInput: this.feedbackTitleInput,
      feedbackNoteInput: this.feedbackNoteInput,
      feedbackTitleDraft: this.feedbackTitleInput?.value?.() ?? "",
      lastDraftByFp: this.lastDraftByFp,
      arbitrateDrawerOpen: this.arbitrateDrawerOpen,
      arbitrateRepo: selectedArbitrateRepo,
      replyInput: this.replyInput,
      replyDraft: this.replyInput.value(),
    };

    const firstTabActive = this.activeTab === TABS[0].id;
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
      .child(this.renderHeader(t, vm))
      .child(this.renderTabBar(t, vm, compact))
      .child(
        v_flex()
          .id("cockpit-sheet")
          .flex_1()
          .min_h(0)
          .mx(8)
          .mb(8)
          .bg(t.background)
          .overflow_hidden()
          .when(firstTabActive, (el) => el.rounded_b(10).rounded_tr(10))
          .when(!firstTabActive, (el) => el.rounded(10))
          .child(
            v_flex()
              .id("cockpit-panel")
              .role("tab_panel")
              .flex_1()
              .min_h(0)
              .px(compact ? 8 : 12)
              .py(10)
              .gap(8)
              .overflow_y_scrollbar()
              .mode("hover")
              .track_scroll(this.scroll)
              .when(!vm, (el) => el.child(this.renderEmptyState(t)))
              .when(Boolean(vm), (el) => {
                const body =
                  this.activeTab === "arbitrer"
                    ? renderArbitrerTab(t, vm, ui, handlers)
                    : this.activeTab === "file"
                      ? renderFileTab(t, vm, ui, handlers)
                      : this.activeTab === "tickets"
                        ? renderTicketsTab(t, vm, ui, handlers)
                        : renderPrsTab(t, vm, ui, handlers);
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
                  .when(Boolean(activeDrawer), (panel) =>
                    panel.child(
                      renderLaunchDrawer(t, activeDrawer, ui, handlers),
                    ),
                  )
                  .child(body);
              }),
          ),
      );
  }
}

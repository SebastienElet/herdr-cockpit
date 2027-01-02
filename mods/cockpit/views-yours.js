import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { Textarea, h_flex, v_flex } from "gpui-base";
import {
  YOURS_FEEDBACK_SECTION_ID,
  YOURS_TRIAGE_SECTION_ID,
  buildYoursViewModel,
  decisionPrimaryAction,
  formatDecisionSummaryLine,
  formatPruneFailureDisplay,
  resolveQuestionDraftState,
} from "./yours-model.js";
import {
  actionButton,
  discreetLink,
  renderArbitratorDrawer,
  renderProductConfirmDrawer,
  renderProposalBlock,
} from "./views.js";
import {
  agentInterventionMeta,
  agentInterventionOptions,
  agentQuestionText,
  cleanText,
  closeActionBlockReason,
  extractProductContext,
  formatAge,
  formatInterventionTitle,
  hasDatedSource,
  oneLine,
  shortRepo,
  triageActionBlockReason,
} from "./model.js";
import {
  renderCreatedFeedbackBanner,
  renderFeedbackCandidateRow,
  renderFeedbackInlineForm,
} from "./views-feedback.js";
import { div } from "gpui-kit";

function optionLetterBadge(t, letter, active = false) {
  return div()
    .size(20)
    .mt(1)
    .rounded(4)
    .flex()
    .items_center()
    .justify_center()
    .flex_none()
    .text_size(11.5)
    .font_medium()
    .bg(t.raised)
    .text_color(active ? t.foreground : t.muted)
    .child(letter);
}

function statusDot(color, tip = null) {
  const el = div().size(6).rounded(3).flex_none().bg(color);
  return tip ? el.tooltip(tip) : el;
}

function rowList(children) {
  return v_flex().gap(2).children(children);
}

function sectionHeader(
  t,
  id,
  label,
  count = null,
  dotColor = null,
  right = null,
  onClick = null,
) {
  let el = h_flex()
    .id(id)
    .px(2)
    .pt(8)
    .pb(4)
    .gap(6)
    .flex_none()
    .items_center()
    .text_size(11)
    .font_medium();
  if (onClick) {
    el = el
      .cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => onClick(cx));
  }
  if (dotColor) {
    el = el.child(div().size(5).rounded(3).flex_none().bg(dotColor));
  }
  el = el.child(div().text_color(t.muted).child(label));
  if (count !== null) {
    el = el.child(div().text_color(t.dim).child(`(${count})`));
  }
  el = el.child(div().flex_1());
  if (right) el = el.child(right);
  return el;
}

function renderArbitratorTrigger(t, vm, ui, handlers, locale) {
  return div()
    .id("yours-arb-toggle")
    .role("button")
    .px(7)
    .py(2)
    .rounded(5)
    .flex_none()
    .text_size(11)
    .font_medium()
    .cursor_pointer()
    .when(ui.arbitrateDrawerOpen, (el) =>
      el.bg(t.selected).text_color(t.foreground),
    )
    .when(!ui.arbitrateDrawerOpen, (el) =>
      el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)),
    )
    .on_click((_e, cx) => {
      cx.stop_propagation();
      handlers.toggleArbitrateDrawer(cx);
    })
    .child(
      vm.arbitrator.active_repos.length > 0
        ? msg(locale, "arbitrator.buttonActive", {
            count: vm.arbitrator.active_repos.length,
          })
        : msg(locale, "arbitrator.prepareProposals"),
    );
}

function renderDecisionRow(t, vm, item, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `yours-dec-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const product = item.product;
  const options = product?.options ?? [];
  const unlocks = product?.unlocks ?? [];
  const affects = product?.affects ?? [];
  const hasScope = unlocks.length > 0 || affects.length > 0;
  const confirm =
    item.canDecideProduct && ui.productConfirm?.fp === item.fingerprint
      ? ui.productConfirm
      : null;
  const isExpanded = Boolean(ui.expandedDecisions?.has?.(item.fingerprint));
  const showDetails = isExpanded || Boolean(confirm) || feedbackOpen;
  const busy = ui.busyAction === `product:${item.fingerprint}`;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const keyText = product?.id ?? "inbox";
  const titleText = formatInterventionTitle(item, keyText);
  const summaryLine = formatDecisionSummaryLine(item, locale);
  const primary = decisionPrimaryAction(item, locale);
  const contextText = extractProductContext(item.body);

  return v_flex()
    .id(rowId)
    .rounded(7)
    .when(showDetails, (el) => el.bg(t.selected))
    .child(
      v_flex()
        .id(`yours-dec-toggle-${item.fingerprint}`)
        .px(10)
        .py(8)
        .gap(3)
        .rounded(7)
        .cursor_pointer()
        .when(!showDetails, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) =>
          handlers.toggleDecisionExpand(item.fingerprint, cx),
        )
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(
              h_flex()
                .flex_1()
                .min_w(0)
                .gap(4)
                .items_center()
                .when(Boolean(product?.id), (row) =>
                  row.child(
                    div()
                      .flex_none()
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child(`${product.id} ·`),
                  ),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .when(!showDetails, (el) => el.truncate())
                    .text_size(12.5)
                    .line_height(1.35)
                    .font_medium()
                    .text_color(t.foreground)
                    .child(titleText),
                ),
            )
            .when(item.canDecideProduct, (row) =>
              row.child(
                actionButton(
                  t,
                  `yours-dec-primary-${item.fingerprint}`,
                  primary.label,
                  busy || anyBusy,
                  (cx) =>
                    handlers.openProductConfirm(
                      item,
                      primary.action,
                      primary.optionKey,
                      cx,
                    ),
                  true,
                  actionBusyReason,
                ),
              ),
            ),
        )
        .when(!showDetails, (card) =>
          card.child(
            div()
              .id(`yours-dec-summary-${item.fingerprint}`)
              .min_w(0)
              .truncate()
              .text_size(11.5)
              .text_color(t.muted)
              .child(summaryLine),
          ),
        ),
    )
    .when(showDetails, (card) =>
      card.child(
        v_flex()
          .id(`yours-dec-details-${item.fingerprint}`)
          .px(10)
          .pb(10)
          .pt(2)
          .gap(8)
          .child(
            h_flex()
              .gap(6)
              .flex_wrap()
              .items_center()
              .child(
                div()
                  .flex_none()
                  .text_size(11.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(keyText),
              )
              .when(Boolean(product?.project), (row) =>
                row.child(
                  div()
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(product.project),
                ),
              )
              .child(div().flex_1())
              .child(
                div()
                  .text_size(11.5)
                  .text_color(t.dim)
                  .child(formatAge(item.observed_at, ui.nowMs, locale)),
              ),
          )
          .when(hasScope, (details) =>
            details.child(
              h_flex()
                .id(`yours-dec-scope-${item.fingerprint}`)
                .gap(6)
                .flex_wrap()
                .items_center()
                .child(
                  div()
                    .text_size(11.5)
                    .font_medium()
                    .text_color(t.dim)
                    .child(msg(locale, "yours.scopeLabel")),
                )
                .when(unlocks.length > 0, (row) =>
                  row.child(
                    div()
                      .flex_none()
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child(
                        msg(locale, "product.unlocks", {
                          items: unlocks.join(", "),
                        }),
                      ),
                  ),
                )
                .when(affects.length > 0, (row) =>
                  row.child(
                    div()
                      .flex_none()
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child(
                        msg(locale, "product.affects", {
                          items: affects.join(", "),
                        }),
                      ),
                  ),
                ),
            ),
          )
          .when(Boolean(contextText), (details) =>
            details.child(
              div()
                .text_size(11.5)
                .line_height(1.4)
                .text_color(t.muted)
                .child(contextText),
            ),
          )
          .when(Boolean(item.proposal), (details) =>
            details.child(renderProposalBlock(t, item.proposal, locale)),
          )
          .when(options.length > 0, (details) =>
            details.child(
              v_flex()
                .id(`yours-dec-options-${item.fingerprint}`)
                .gap(4)
                .children(
                  options.map((opt) => {
                    const selected =
                      confirm?.action === "decide" &&
                      confirm?.optionKey === opt.key;
                    const canSelectOption =
                      item.canDecideProduct &&
                      confirm?.action !== "defer" &&
                      !selected;
                    const datedRec = hasDatedSource(opt);
                    const label = cleanText(opt.label).replace(/`/g, "");
                    return h_flex()
                      .id(`yours-opt-${item.fingerprint}-${opt.key}`)
                      .role("button")
                      .px(8)
                      .py(6)
                      .gap(8)
                      .rounded(6)
                      .items_start()
                      .when(selected, (row) => row.bg(t.selected))
                      .when(canSelectOption, (row) =>
                        row
                          .cursor_pointer()
                          .hover((s) => s.bg(t.hover))
                          .on_click((_e, cx) => {
                            cx.stop_propagation();
                            handlers.selectProductOption(item, opt.key, cx);
                          }),
                      )
                      .child(optionLetterBadge(t, opt.key, selected))
                      .child(
                        v_flex()
                          .flex_1()
                          .min_w(0)
                          .gap(3)
                          .when(datedRec, (col) =>
                            col.child(
                              h_flex()
                                .gap(5)
                                .items_center()
                                .child(
                                  div()
                                    .size(5)
                                    .rounded(3)
                                    .flex_none()
                                    .bg(t.muted),
                                )
                                .child(
                                  div()
                                    .text_size(11.5)
                                    .font_medium()
                                    .text_color(t.muted)
                                    .tooltip(
                                      msg(locale, "product.datedSourceTip", {
                                        date: opt.source_date,
                                      }),
                                    )
                                    .child(
                                      msg(locale, "product.recommended", {
                                        date: opt.source_date,
                                      }),
                                    ),
                                ),
                            ),
                          )
                          .child(
                            div()
                              .text_size(12)
                              .line_height(1.42)
                              .text_color(
                                selected || datedRec ? t.foreground : t.muted,
                              )
                              .child(label),
                          ),
                      );
                  }),
                ),
            ),
          )
          .when(item.canDecideProduct && !confirm, (details) =>
            details.child(
              h_flex()
                .gap(6)
                .items_center()
                .child(
                  discreetLink(
                    t,
                    `yours-dec-defer-${item.fingerprint}`,
                    msg(locale, "product.defer"),
                    busy || anyBusy,
                    (cx) =>
                      handlers.openProductConfirm(item, "defer", null, cx),
                    actionBusyReason,
                  ),
                )
                .child(div().flex_1())
                .child(
                  discreetLink(
                    t,
                    `yours-dec-report-${item.fingerprint}`,
                    msg(locale, "feedback.reportIssue"),
                    anyBusy,
                    (cx) => handlers.openFeedbackForIntervention(item, cx),
                    actionBusyReason,
                  ),
                ),
            ),
          )
          .when(Boolean(confirm), (details) =>
            details.child(
              renderProductConfirmDrawer(t, item, confirm, ui, handlers, busy),
            ),
          )
          .when(feedbackOpen, (details) =>
            details.child(
              renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey),
            ),
          ),
      ),
    );
}

function renderQuestionRow(t, vm, item, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `yours-q-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const draftState = resolveQuestionDraftState(item, ui);
  const isReplying = draftState.isReplying;
  const isRetry = item.delivery === "uncertain";
  const isSending =
    item.delivery === "sending" ||
    ui.busyAction === `reply:${item.fingerprint}`;
  const isResuming = ui.busyAction === `resume:${item.fingerprint}`;
  const isClosing = ui.busyAction === `close:${item.fingerprint}`;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const closeReason = closeActionBlockReason(vm, ui.busyAction, locale);
  const canFocus = Boolean(
    item.terminal_id && !vm.hcDown && !item.terminalMissing,
  );
  const titleText = formatInterventionTitle(item, null);
  const questionText = agentQuestionText(item);
  const agentOptions = agentInterventionOptions(item);
  const metaParts = agentInterventionMeta(item, locale);
  const titleWaiting =
    item.delivery !== "applied" &&
    item.delivery !== "sent" &&
    item.delivery !== "sending";
  const sendLabel = isSending
    ? msg(locale, "intervention.sending")
    : isRetry
      ? msg(locale, "intervention.confirmRetry")
      : msg(locale, "intervention.send");
  const selected = isReplying || feedbackOpen;

  return v_flex()
    .id(rowId)
    .px(10)
    .py(8)
    .gap(8)
    .rounded(7)
    .when(selected, (el) => el.bg(t.selected))
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .child(
      h_flex()
        .gap(8)
        .items_start()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(
              h_flex()
                .gap(6)
                .items_start()
                .when(titleWaiting, (row) =>
                  row.child(
                    div().pt(5).flex_none().child(statusDot(t.blocked)),
                  ),
                )
                .child(
                  div()
                    .id(`yours-q-title-${item.fingerprint}`)
                    .flex_1()
                    .min_w(0)
                    .text_size(12.5)
                    .line_height(1.38)
                    .font_medium()
                    .text_color(titleWaiting ? t.blocked : t.foreground)
                    .child(titleText),
                ),
            )
            .when(metaParts.length > 0, (col) =>
              col.child(
                div()
                  .text_size(11.5)
                  .text_color(t.muted)
                  .truncate()
                  .child(metaParts.join(" · ")),
              ),
            ),
        )
        .child(
          div()
            .flex_none()
            .text_size(11.5)
            .text_color(t.dim)
            .child(formatAge(item.observed_at, ui.nowMs, locale)),
        ),
    )
    .when(questionText.length > 0, (card) =>
      card.child(
        div()
          .id(`yours-q-body-${item.fingerprint}`)
          .w_full()
          .min_w(0)
          .text_size(12)
          .line_height(1.45)
          .text_color(t.foreground)
          .child(questionText),
      ),
    )
    .when(Boolean(item.proposal), (card) =>
      card.child(renderProposalBlock(t, item.proposal, locale)),
    )
    .when(agentOptions.length > 0, (card) =>
      card.child(
        v_flex()
          .id(`yours-q-options-${item.fingerprint}`)
          .w_full()
          .gap(2)
          .children(
            agentOptions.map((opt, index) => {
              const interactive = item.canInlineReply && !isSending && !anyBusy;
              let optionButton = h_flex()
                .id(`yours-q-opt-${item.fingerprint}-${index}`)
                .role("button")
                .w_full()
                .px(8)
                .py(6)
                .gap(8)
                .rounded(6)
                .items_start();
              if (!interactive) {
                optionButton = optionButton.opacity(0.5);
                if (actionBusyReason) {
                  optionButton = optionButton.tooltip(actionBusyReason);
                }
              } else {
                optionButton = optionButton
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    handlers.submitReplyOption(item, opt, isRetry, cx);
                  });
              }
              return optionButton
                .when(Boolean(opt.key), (row) =>
                  row.child(optionLetterBadge(t, opt.key, true)),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .text_size(12)
                    .line_height(1.4)
                    .text_color(t.foreground)
                    .child(opt.label),
                );
            }),
          ),
      ),
    )
    .when(item.canInlineReply && item.delivery !== "sending", (card) =>
      card.child(
        v_flex()
          .id(`yours-q-composer-${item.fingerprint}`)
          .gap(6)
          .when(isReplying, (box) =>
            box.child(
              Textarea.new(ui.replyInput)
                .w_full()
                .h(56)
                .text_size(12)
                .text_color(t.foreground),
            ),
          )
          .when(!isReplying, (box) =>
            box.child(
              div()
                .id(`yours-q-input-preview-${item.fingerprint}`)
                .role("button")
                .w_full()
                .min_h(36)
                .px(8)
                .py(6)
                .rounded(6)
                .bg(t.raised)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  handlers.openReply(
                    item.fingerprint,
                    cx,
                    item.proposal?.suggested_answer ?? "",
                  );
                })
                .text_size(12)
                .line_height(1.4)
                .text_color(draftState.hasDraft ? t.foreground : t.dim)
                .child(
                  draftState.hasDraft
                    ? draftState.storedDraft
                    : msg(locale, "reply.placeholder"),
                ),
            ),
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .when(draftState.hasDraft, (row) =>
                row.child(
                  div()
                    .id(`yours-q-draft-badge-${item.fingerprint}`)
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(msg(locale, "yours.draftPreserved")),
                ),
              )
              .child(div().flex_1())
              .when(isReplying, (row) =>
                row.child(
                  discreetLink(
                    t,
                    `yours-q-cancel-${item.fingerprint}`,
                    msg(locale, "common.cancel"),
                    anyBusy,
                    (cx) => handlers.cancelReply(cx),
                    actionBusyReason,
                  ),
                ),
              )
              .child(
                actionButton(
                  t,
                  `yours-q-send-${item.fingerprint}`,
                  sendLabel,
                  anyBusy || !draftState.canSend,
                  (cx) => {
                    if (isReplying) {
                      handlers.submitReply(item, isRetry, cx);
                    } else if (draftState.hasDraft) {
                      handlers.submitSavedDraft(
                        item,
                        draftState.storedDraft,
                        isRetry,
                        cx,
                      );
                    }
                  },
                  true,
                  actionBusyReason,
                ),
              ),
          ),
      ),
    )
    .child(
      h_flex()
        .gap(6)
        .flex_wrap()
        .items_center()
        .when(canFocus, (row) =>
          row
            .child(
              discreetLink(
                t,
                `yours-q-terminal-${item.fingerprint}`,
                msg(locale, "intervention.terminal"),
                false,
                () => handlers.focusTerminal(item.terminal_id),
              ),
            )
            .child(
              discreetLink(
                t,
                `yours-q-peek-${item.fingerprint}`,
                msg(locale, "intervention.peek"),
                false,
                () => handlers.peekTerminal(item.terminal_id),
              ),
            )
            .child(
              discreetLink(
                t,
                `yours-q-stop-${item.fingerprint}`,
                msg(locale, "intervention.stop"),
                anyBusy,
                (cx) => handlers.interruptTerminal(item, cx),
                actionBusyReason,
              ),
            ),
        )
        .when(Boolean(item.terminal_id), (row) =>
          row
            .child(
              discreetLink(
                t,
                `yours-q-resume-${item.fingerprint}`,
                isResuming
                  ? msg(locale, "intervention.resuming")
                  : msg(locale, "intervention.resume"),
                Boolean(closeReason),
                (cx) =>
                  handlers.closeRun(
                    item.terminal_id,
                    item.fingerprint,
                    cx,
                    "to_resume",
                  ),
                closeReason,
              ),
            )
            .child(
              discreetLink(
                t,
                `yours-q-close-${item.fingerprint}`,
                isClosing
                  ? msg(locale, "intervention.closing")
                  : msg(locale, "intervention.closeRun"),
                Boolean(closeReason),
                (cx) =>
                  handlers.closeRun(
                    item.terminal_id,
                    item.fingerprint,
                    cx,
                    "abandoned",
                  ),
                closeReason,
              ),
            ),
        )
        .child(div().flex_1())
        .child(
          discreetLink(
            t,
            `yours-q-report-${item.fingerprint}`,
            msg(locale, "feedback.reportIssue"),
            anyBusy,
            (cx) => handlers.openFeedbackForIntervention(item, cx),
            actionBusyReason,
          ),
        ),
    )
    .when(feedbackOpen, (card) =>
      card.child(renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey)),
    );
}

function renderPruneFailureRow(t, vm, item, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `yours-prune-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const display = formatPruneFailureDisplay(item, locale);
  const canOpen = Boolean(item.canOpenFolder);
  const isDismissing = ui.busyAction === `dismiss:${item.fingerprint}`;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const selected = isDismissing || feedbackOpen;

  let openButton = actionButton(
    t,
    `yours-open-wt-${item.fingerprint}`,
    msg(locale, "prune.openFolder"),
    !canOpen,
    (cx) => handlers.openFolder(display.path, cx),
    true,
    canOpen ? null : msg(locale, "prune.pathUnavailable"),
  );
  if (canOpen) {
    openButton = openButton.tooltip(
      msg(locale, "prune.openPathTip", { path: display.path }),
    );
  }

  let dismissButton = discreetLink(
    t,
    `yours-dismiss-${item.fingerprint}`,
    isDismissing
      ? msg(locale, "prune.dismissing")
      : msg(locale, "prune.dismiss"),
    anyBusy,
    (cx) => handlers.dismissPruneFailure(item, cx),
    actionBusyReason,
  );
  if (!anyBusy) {
    dismissButton = dismissButton.tooltip(msg(locale, "prune.dismissTip"));
  }

  return v_flex()
    .id(rowId)
    .px(10)
    .py(8)
    .gap(8)
    .rounded(7)
    .when(selected, (el) => el.bg(t.selected))
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .child(
      h_flex()
        .gap(8)
        .items_start()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(3)
            .child(
              div()
                .id(`yours-prune-cause-${item.fingerprint}`)
                .text_size(12.5)
                .line_height(1.4)
                .font_medium()
                .text_color(t.foreground)
                .child(display.headline),
            )
            .when(display.subtitle.length > 0, (col) =>
              col.child(
                div()
                  .id(`yours-prune-meta-${item.fingerprint}`)
                  .text_size(11.5)
                  .text_color(t.muted)
                  .truncate()
                  .tooltip(display.path)
                  .child(display.subtitle),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(8)
            .flex_none()
            .items_center()
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(formatAge(item.observed_at, ui.nowMs, locale)),
            )
            .child(statusDot(t.blocked)),
        ),
    )
    .child(
      h_flex()
        .gap(6)
        .flex_wrap()
        .items_center()
        .child(openButton)
        .child(dismissButton)
        .child(div().flex_1())
        .child(
          discreetLink(
            t,
            `yours-report-${item.fingerprint}`,
            msg(locale, "feedback.reportIssue"),
            anyBusy,
            (cx) => handlers.openFeedbackForIntervention(item, cx),
            actionBusyReason,
          ),
        ),
    )
    .when(feedbackOpen, (card) =>
      card.child(renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey)),
    );
}

function renderToHandleInterventionRow(t, vm, item, ui, handlers) {
  if (item.pruneFailure) {
    return renderPruneFailureRow(t, vm, item, ui, handlers);
  }
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `yours-handle-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const isReplying = ui.replyingFp === item.fingerprint;
  const isRetry = item.delivery === "uncertain";
  const isResuming = ui.busyAction === `resume:${item.fingerprint}`;
  const isClosing = ui.busyAction === `close:${item.fingerprint}`;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const closeReason = closeActionBlockReason(vm, ui.busyAction, locale);
  const canFocus = Boolean(
    item.terminal_id && !vm.hcDown && !item.terminalMissing,
  );
  const titleText = formatInterventionTitle(item, null);
  const bodyText = agentQuestionText(item);
  const metaParts = agentInterventionMeta(item, locale);
  const isAlertOrError = Boolean(
    item.blockedTerminal ||
    item.terminalMissing ||
    item.delivery === "uncertain" ||
    item.delivery === "stale",
  );
  const canReplyNow =
    item.canInlineReply && !isReplying && item.delivery !== "sending";
  const draftState = resolveQuestionDraftState(item, ui);
  const selected = isReplying || isResuming || isClosing || feedbackOpen;
  const primaryIsTerminal =
    !canReplyNow && canFocus && Boolean(item.blockedTerminal);
  const primaryIsResume =
    !canReplyNow && !primaryIsTerminal && Boolean(item.terminal_id);

  return v_flex()
    .id(rowId)
    .px(10)
    .py(8)
    .gap(8)
    .rounded(7)
    .when(selected, (el) => el.bg(t.selected))
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .child(
      h_flex()
        .gap(8)
        .items_start()
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(3)
            .child(
              div()
                .text_size(12.5)
                .line_height(1.38)
                .font_medium()
                .text_color(t.foreground)
                .child(titleText),
            )
            .when(metaParts.length > 0, (col) =>
              col.child(
                div()
                  .text_size(11.5)
                  .text_color(isAlertOrError ? t.blocked : t.muted)
                  .truncate()
                  .child(metaParts.join(" · ")),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(8)
            .flex_none()
            .items_center()
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(formatAge(item.observed_at, ui.nowMs, locale)),
            )
            .child(statusDot(t.blocked)),
        ),
    )
    .when(bodyText.length > 0, (card) =>
      card.child(
        div()
          .text_size(11.5)
          .line_height(1.42)
          .text_color(t.muted)
          .child(bodyText),
      ),
    )
    .when(Boolean(item.proposal), (card) =>
      card.child(renderProposalBlock(t, item.proposal, locale)),
    )
    .child(
      h_flex()
        .gap(5)
        .flex_wrap()
        .items_center()
        .when(canReplyNow, (row) =>
          row.child(
            actionButton(
              t,
              `yours-handle-reply-${item.fingerprint}`,
              isRetry
                ? msg(locale, "intervention.retry")
                : msg(locale, "intervention.reply"),
              anyBusy,
              (cx) =>
                handlers.openReply(
                  item.fingerprint,
                  cx,
                  item.proposal?.suggested_answer ?? "",
                ),
              true,
              actionBusyReason,
            ),
          ),
        )
        .when(canFocus, (row) =>
          row
            .child(
              primaryIsTerminal
                ? actionButton(
                    t,
                    `yours-handle-term-${item.fingerprint}`,
                    msg(locale, "intervention.terminal"),
                    false,
                    () => handlers.focusTerminal(item.terminal_id),
                    true,
                  )
                : discreetLink(
                    t,
                    `yours-handle-term-${item.fingerprint}`,
                    msg(locale, "intervention.terminal"),
                    false,
                    () => handlers.focusTerminal(item.terminal_id),
                  ),
            )
            .child(
              discreetLink(
                t,
                `yours-handle-peek-${item.fingerprint}`,
                msg(locale, "intervention.peek"),
                false,
                () => handlers.peekTerminal(item.terminal_id),
              ),
            )
            .child(
              discreetLink(
                t,
                `yours-handle-stop-${item.fingerprint}`,
                msg(locale, "intervention.stop"),
                anyBusy,
                (cx) => handlers.interruptTerminal(item, cx),
                actionBusyReason,
              ),
            ),
        )
        .when(Boolean(item.terminal_id), (row) =>
          row
            .child(
              primaryIsResume
                ? actionButton(
                    t,
                    `yours-handle-resume-${item.fingerprint}`,
                    isResuming
                      ? msg(locale, "intervention.resuming")
                      : msg(locale, "intervention.resume"),
                    Boolean(closeReason),
                    (cx) =>
                      handlers.closeRun(
                        item.terminal_id,
                        item.fingerprint,
                        cx,
                        "to_resume",
                      ),
                    !closeReason,
                    closeReason,
                  )
                : discreetLink(
                    t,
                    `yours-handle-resume-${item.fingerprint}`,
                    isResuming
                      ? msg(locale, "intervention.resuming")
                      : msg(locale, "intervention.resume"),
                    Boolean(closeReason),
                    (cx) =>
                      handlers.closeRun(
                        item.terminal_id,
                        item.fingerprint,
                        cx,
                        "to_resume",
                      ),
                    closeReason,
                  ),
            )
            .child(
              discreetLink(
                t,
                `yours-handle-close-${item.fingerprint}`,
                isClosing
                  ? msg(locale, "intervention.closing")
                  : msg(locale, "intervention.closeRun"),
                Boolean(closeReason),
                (cx) =>
                  handlers.closeRun(
                    item.terminal_id,
                    item.fingerprint,
                    cx,
                    "abandoned",
                  ),
                closeReason,
              ),
            ),
        )
        .child(div().flex_1())
        .child(
          discreetLink(
            t,
            `yours-handle-report-${item.fingerprint}`,
            msg(locale, "feedback.reportIssue"),
            anyBusy,
            (cx) => handlers.openFeedbackForIntervention(item, cx),
            actionBusyReason,
          ),
        ),
    )
    .when(isReplying && item.canInlineReply, (card) =>
      card.child(
        v_flex()
          .gap(6)
          .child(
            Textarea.new(ui.replyInput)
              .w_full()
              .h(56)
              .text_size(12)
              .text_color(t.foreground),
          )
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .when(draftState.hasDraft, (row) =>
                row.child(
                  div()
                    .text_size(11)
                    .text_color(t.muted)
                    .child(msg(locale, "yours.draftPreserved")),
                ),
              )
              .child(div().flex_1())
              .child(
                discreetLink(
                  t,
                  `yours-handle-cancel-${item.fingerprint}`,
                  msg(locale, "common.cancel"),
                  anyBusy,
                  (cx) => handlers.cancelReply(cx),
                  actionBusyReason,
                ),
              )
              .child(
                actionButton(
                  t,
                  `yours-handle-send-${item.fingerprint}`,
                  ui.busyAction === `reply:${item.fingerprint}`
                    ? msg(locale, "intervention.sending")
                    : isRetry
                      ? msg(locale, "intervention.confirmRetry")
                      : msg(locale, "intervention.send"),
                  anyBusy || !draftState.canSend,
                  (cx) => handlers.submitReply(item, isRetry, cx),
                  true,
                  actionBusyReason,
                ),
              ),
          ),
      ),
    )
    .when(feedbackOpen, (card) =>
      card.child(renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey)),
    );
}

function renderLostRunRow(t, vm, run, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const closing = ui.busyAction === `close:${run.run_id}`;
  const busy = Boolean(ui.busyAction);
  const closeReason = vm.hcDown
    ? msg(locale, "block.hcUnavailable")
    : busy
      ? msg(locale, "block.actionInProgress")
      : !run.terminal_id
        ? msg(locale, "lost.unknownTerminal")
        : null;
  const subParts = [
    run.repo ? shortRepo(run.repo) : null,
    msg(locale, "intervention.terminalMissing"),
    msg(locale, "lost.relaunchable"),
  ].filter(Boolean);

  return h_flex()
    .id(`yours-lost-${run.run_id}`)
    .px(10)
    .py(8)
    .gap(8)
    .rounded(7)
    .items_center()
    .when(closing, (el) => el.bg(t.selected))
    .when(!closing, (el) => el.hover((s) => s.bg(t.hover)))
    .tooltip(`${run.work_id} · ${run.run_id}`)
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          h_flex()
            .gap(4)
            .items_center()
            .min_w(0)
            .child(
              div()
                .flex_none()
                .text_size(11.5)
                .text_color(t.muted)
                .child(run.workTitle ? `${run.workKey} ·` : run.workKey),
            )
            .when(Boolean(run.workTitle), (row) =>
              row.child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(cleanText(run.workTitle)),
              ),
            ),
        )
        .child(
          div()
            .text_size(11.5)
            .text_color(t.blocked)
            .truncate()
            .child(subParts.join(" · ")),
        ),
    )
    .child(
      actionButton(
        t,
        `yours-close-lost-${run.run_id}`,
        closing
          ? msg(locale, "intervention.closing")
          : msg(locale, "intervention.closeRun"),
        Boolean(closeReason),
        (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
        !closeReason,
        closeReason,
      ),
    );
}

function renderTriageItemRow(t, item, ui, handlers, locale) {
  const busyAssign = ui.busyAction === `triage:assign:${item.work_id}`;
  const busyClose = ui.busyAction === `triage:close:${item.work_id}`;
  const busyThis = busyAssign || busyClose;
  const blockReason = triageActionBlockReason(item, ui.busyAction, locale);
  const rowError = ui.triageErrors?.[item.work_id] ?? null;
  const subParts = [
    shortRepo(item.repo),
    item.author ? `@${item.author}` : null,
    ...(item.labels ?? []).slice(0, 3),
  ].filter(Boolean);
  const excerpt = cleanText(item.body_excerpt);

  return v_flex()
    .id(`yours-triage-${item.work_id}`)
    .px(10)
    .py(8)
    .gap(6)
    .rounded(7)
    .when(busyThis, (el) => el.bg(t.selected))
    .when(!busyThis, (el) => el.hover((s) => s.bg(t.hover)))
    .child(
      h_flex()
        .gap(8)
        .items_start()
        .cursor_pointer()
        .on_click((_e, cx) => handlers.openUrl(item.url, cx))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(3)
            .child(
              h_flex()
                .gap(4)
                .items_center()
                .min_w(0)
                .child(
                  div()
                    .flex_none()
                    .text_size(11.5)
                    .text_color(t.muted)
                    .child(`#${item.number} ·`),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(12.5)
                    .font_medium()
                    .text_color(t.foreground)
                    .child(cleanText(item.title)),
                ),
            )
            .child(
              div()
                .text_size(11.5)
                .text_color(t.muted)
                .truncate()
                .child(subParts.join(" · ")),
            )
            .when(Boolean(excerpt), (col) =>
              col.child(
                div()
                  .text_size(11.5)
                  .text_color(t.dim)
                  .truncate()
                  .child(oneLine(excerpt, ui.compact ? 70 : 120)),
              ),
            )
            .when(Boolean(rowError), (col) =>
              col.child(
                div()
                  .text_size(11.5)
                  .text_color(t.blocked)
                  .child(rowError.message),
              ),
            ),
        )
        .child(
          div()
            .flex_none()
            .text_size(11.5)
            .text_color(t.dim)
            .child(formatAge(item.created_at, ui.nowMs, locale)),
        ),
    )
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(
          actionButton(
            t,
            `yours-triage-assign-${item.work_id}`,
            busyAssign
              ? msg(locale, "tickets.triageAssigning")
              : msg(locale, "tickets.triageAssign"),
            Boolean(blockReason),
            (cx) => handlers.triageIssue("assign", item, cx),
            !blockReason,
            blockReason,
          ).when(!blockReason, (btn) =>
            btn.tooltip(msg(locale, "tickets.triageAssignTip")),
          ),
        )
        .child(
          discreetLink(
            t,
            `yours-triage-close-${item.work_id}`,
            busyClose
              ? msg(locale, "tickets.triageClosing")
              : msg(locale, "tickets.triageClose"),
            Boolean(blockReason),
            (cx) => handlers.triageIssue("close", item, cx),
            blockReason,
          ).when(!blockReason, (btn) =>
            btn.tooltip(msg(locale, "tickets.triageCloseTip")),
          ),
        ),
    );
}

export function renderYoursTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const yours = buildYoursViewModel(vm);
  const folded = ui.foldedSections ?? new Set();
  const triageFolded = folded.has(YOURS_TRIAGE_SECTION_ID);
  const feedbackFolded = folded.has(YOURS_FEEDBACK_SECTION_ID);
  const showArbitratorInHeader =
    yours.decisions.length > 0 ||
    vm.arbitrator.active_repos.length > 0 ||
    ui.arbitrateDrawerOpen;
  const questionHeaderLabel =
    yours.questions.length === 1
      ? msg(locale, "yours.question")
      : msg(locale, "yours.questions");

  const toHandleRows = [
    ...yours.toHandleInterventions.map((item) =>
      renderToHandleInterventionRow(t, vm, item, ui, handlers),
    ),
    ...yours.lostRuns.map((run) => renderLostRunRow(t, vm, run, ui, handlers)),
  ];

  return v_flex()
    .id("yours-tab")
    .gap(6)
    .when(yours.decisions.length > 0, (root) =>
      root.child(
        v_flex()
          .id("yours-sec-decisions")
          .gap(2)
          .child(
            sectionHeader(
              t,
              "yours-hdr-decisions",
              msg(locale, "yours.decisions"),
              yours.decisions.length,
              null,
              showArbitratorInHeader
                ? renderArbitratorTrigger(t, vm, ui, handlers, locale)
                : null,
            ),
          )
          .when(ui.arbitrateDrawerOpen, (sec) =>
            sec.child(renderArbitratorDrawer(t, vm, ui, handlers)),
          )
          .children(
            yours.decisions.map((item) =>
              renderDecisionRow(t, vm, item, ui, handlers),
            ),
          ),
      ),
    )
    .when(yours.decisions.length === 0 && showArbitratorInHeader, (root) =>
      root
        .child(
          h_flex()
            .px(2)
            .items_center()
            .justify_end()
            .child(renderArbitratorTrigger(t, vm, ui, handlers, locale)),
        )
        .when(ui.arbitrateDrawerOpen, (col) =>
          col.child(renderArbitratorDrawer(t, vm, ui, handlers)),
        ),
    )
    .when(yours.questions.length > 0, (root) =>
      root.child(
        v_flex()
          .id("yours-sec-questions")
          .gap(2)
          .child(
            sectionHeader(
              t,
              "yours-hdr-questions",
              questionHeaderLabel,
              yours.questions.length,
              t.blocked,
            ),
          )
          .children(
            yours.questions.map((item) =>
              renderQuestionRow(t, vm, item, ui, handlers),
            ),
          ),
      ),
    )
    .when(toHandleRows.length > 0, (root) =>
      root.child(
        v_flex()
          .id("yours-sec-handle")
          .gap(2)
          .child(
            sectionHeader(
              t,
              "yours-hdr-handle",
              msg(locale, "yours.toHandle"),
              yours.toHandleCount,
              t.blocked,
            ),
          )
          .child(rowList(toHandleRows)),
      ),
    )
    .when(yours.totalCount === 0, (root) =>
      root.child(
        div()
          .id("yours-empty")
          .px(10)
          .py(12)
          .text_size(12)
          .text_color(t.muted)
          .child(msg(locale, "yours.empty")),
      ),
    )
    .when(Boolean(ui.lastCreatedFeedback), (root) =>
      root.child(
        renderCreatedFeedbackBanner(
          t,
          ui.lastCreatedFeedback,
          locale,
          handlers,
        ),
      ),
    )
    .when(yours.triage.length > 0, (root) =>
      root.child(
        v_flex()
          .id("yours-sec-triage")
          .gap(2)
          .child(
            sectionHeader(
              t,
              "yours-hdr-triage",
              msg(locale, "tickets.triage"),
              yours.triage.length,
              null,
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(triageFolded ? "▸" : "▾"),
              (cx) => handlers.toggleSection(YOURS_TRIAGE_SECTION_ID, cx),
            ),
          )
          .when(!triageFolded, (sec) =>
            sec.child(
              rowList(
                yours.triage.map((item) =>
                  renderTriageItemRow(t, item, ui, handlers, locale),
                ),
              ),
            ),
          ),
      ),
    )
    .when(yours.feedbackCandidates.length > 0, (root) =>
      root.child(
        v_flex()
          .id("yours-sec-feedback")
          .gap(2)
          .child(
            sectionHeader(
              t,
              "yours-hdr-feedback",
              msg(locale, "yours.feedbackSection"),
              yours.feedbackCandidates.length,
              null,
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(feedbackFolded ? "▸" : "▾"),
              (cx) => handlers.toggleSection(YOURS_FEEDBACK_SECTION_ID, cx),
            ),
          )
          .when(!feedbackFolded, (sec) =>
            sec.child(
              rowList(
                yours.feedbackCandidates.map((candidate) =>
                  renderFeedbackCandidateRow(t, vm, candidate, ui, handlers),
                ),
              ),
            ),
          ),
      ),
    );
}

import { div, svg } from "gpui-kit";
import { Textarea, h_flex, v_flex } from "gpui-base";
import {
  renderFeedbackInlineForm,
  renderFeedbackSection,
} from "./views-feedback.js";
import {
  DEFAULT_LOCALE,
  formatQueueWait,
  getCategoryMeta,
  msg,
} from "./i18n.js";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  SOURCE_ICONS,
  TEMPLATES,
  TRIAGE_SECTION_ID,
  agentInterventionMeta,
  agentInterventionOptions,
  agentQuestionText,
  arbitrateBlockDetail,
  cleanText,
  closeActionBlockReason,
  effectiveTicketPr,
  extractProductContext,
  findActiveRun,
  findLinkedTicketForPr,
  fixLaunchBlockDetail,
  formatAge,
  formatInterventionTitle,
  formatUndoBannerMessage,
  hasDatedSource,
  hasInterventionDraft,
  isLostRun,
  isPrFixable,
  isReviewActionable,
  isRunActive,
  isSourceDown,
  launchConfirmLabel,
  myPrFixLaunchBlockDetail,
  oneLine,
  prFixReasons,
  promptPreviewFallbackLabel,
  resolveQueueLaunch,
  reviewLaunchBlockDetail,
  shortRepo,
  shortSha,
  templateDisplayName,
  ticketLaunchBlockDetail,
  triageActionBlockReason,
} from "./model.js";

export function iconFor(t, key, color = t.dim, size = 13) {
  return svg(SOURCE_ICONS[key] ?? SOURCE_ICONS.hc)
    .size(size)
    .flex_none()
    .text_color(color);
}

export function badge(t, label, color, bg = null) {
  return div()
    .px(6)
    .py(1)
    .rounded(4)
    .flex_none()
    .text_size(10.5)
    .font_medium()
    .text_color(color)
    .bg(bg ?? t.raised)
    .child(label);
}

function pill(t, label, textColor = t.muted, bg = t.raised) {
  return div()
    .px(6)
    .py(1)
    .rounded(4)
    .flex_none()
    .text_size(10.5)
    .font_medium()
    .text_color(textColor)
    .bg(bg)
    .child(label);
}

function statusDot(color, tip = null) {
  const el = div().size(6).rounded(3).flex_none().bg(color);
  return tip ? el.tooltip(tip) : el;
}

function drawerBox(t, id, borderColor = t.border) {
  return v_flex()
    .id(id)
    .p(12)
    .gap(8)
    .rounded(8)
    .bg(t.popover)
    .border_1()
    .border_color(borderColor);
}

function groupCard(t, children) {
  return v_flex()
    .rounded(8)
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .overflow_hidden()
    .children(
      children.map((child, idx) =>
        idx === 0
          ? child
          : div().border_t_1().border_color(t.border).child(child),
      ),
    );
}

function emptyRow(t, text) {
  return div().px(10).py(12).text_size(12).text_color(t.muted).child(text);
}

export function chipButton(t, id, label, active, onClick) {
  return div()
    .id(id)
    .px(8)
    .py(3)
    .rounded(5)
    .flex_none()
    .text_size(11)
    .font_medium()
    .cursor_pointer()
    .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!active, (el) =>
      el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)),
    )
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

export function actionButton(
  t,
  id,
  label,
  disabled,
  onClick,
  primary = false,
  disabledReason = null,
) {
  let el = div()
    .id(id)
    .role("button")
    .h(24)
    .px(8)
    .rounded(5)
    .flex()
    .items_center()
    .justify_center()
    .flex_none()
    .border_1()
    .text_size(11.5)
    .font_medium();
  if (disabled) {
    el = el.border_color(t.border).text_color(t.dim).opacity(0.45);
    if (disabledReason) el = el.tooltip(disabledReason);
  } else if (primary) {
    el = el
      .bg(t.solid)
      .border_color(t.solid)
      .text_color(t.solid_foreground)
      .cursor_pointer()
      .hover((s) => s.opacity(0.88));
  } else {
    el = el
      .bg(t.surface)
      .border_color(t.border)
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) =>
        s.bg(t.raised).border_color(t.input).text_color(t.foreground),
      );
  }
  if (!disabled && onClick) {
    el = el.on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
  }
  return el.child(label);
}

function stepButton(t, id, label, disabled, onClick) {
  let el = div()
    .id(id)
    .role("button")
    .size(22)
    .flex()
    .items_center()
    .justify_center()
    .rounded(5)
    .flex_none()
    .text_size(12)
    .text_color(disabled ? t.dim : t.muted);
  if (!disabled && onClick) {
    el = el
      .cursor_pointer()
      .hover((s) => s.bg(t.raised).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      });
  } else {
    el = el.opacity(0.4);
  }
  return el.child(label);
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
    el = el.child(div().text_color(t.dim).child(String(count)));
  }
  el = el.child(div().flex_1());
  if (right) el = el.child(right);
  return el;
}

function listRow(
  t,
  id,
  { hovered, expanded, onHover, onClick, tooltip = null },
) {
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
  let el = h_flex()
    .id(id)
    .relative()
    .px(12)
    .py(9)
    .gap(10)
    .items_center()
    .bg(rowBg)
    .when(Boolean(onClick), (r) => r.cursor_pointer())
    .on_hover((on, cx) => onHover(id, on, cx));
  if (tooltip) el = el.tooltip(tooltip);
  if (onClick) {
    el = el.on_click((_e, cx) => onClick(cx));
  }
  return el;
}

function hoverActionsOverlay(bg, right = 10) {
  return h_flex()
    .absolute()
    .right(right)
    .top(0)
    .bottom(0)
    .pl(12)
    .gap(4)
    .items_center()
    .bg(bg);
}

function ciDotColor(t, ci) {
  if (ci === "pass") return { label: "CI ✓", color: t.muted };
  if (ci === "fail") return { label: "CI ✕", color: t.blocked };
  if (ci === "pending") return { label: "CI …", color: t.muted };
  return { label: "CI —", color: t.muted };
}

function verdictText(t, verdict, headSha, locale = DEFAULT_LOCALE) {
  if (!verdict) return null;
  const stale = verdict.sha !== headSha;
  const prefix = stale ? msg(locale, "prs.staleShaPrefix") : "";
  if (verdict.value === "changes-needed")
    return {
      label: `${prefix}${msg(locale, "fix.changesRequested")}`,
      color: stale ? t.blocked : t.muted,
    };
  if (verdict.value === "approved") {
    return {
      label: stale
        ? msg(locale, "prs.approvedOldSha")
        : msg(locale, "prs.approved"),
      color: stale ? t.blocked : t.muted,
    };
  }
  return {
    label: `${prefix}${msg(locale, "prs.commented")}`,
    color: stale ? t.blocked : t.muted,
  };
}

function noticeBanner(
  t,
  id,
  tone,
  tag,
  message,
  onDismiss = null,
  tooltip = null,
) {
  let el = h_flex()
    .id(id)
    .px(10)
    .py(7)
    .gap(8)
    .rounded(8)
    .items_center()
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .child(badge(t, tag, tone))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(11.5)
        .text_color(t.foreground)
        .child(message),
    );
  if (tooltip) {
    el = el.tooltip(tooltip);
  }
  if (onDismiss) {
    el = el.child(
      div()
        .id(`${id}-dismiss`)
        .px(5)
        .py(1)
        .rounded(4)
        .cursor_pointer()
        .text_size(12)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => onDismiss(cx))
        .child("×"),
    );
  }
  return el;
}

export function renderBanners(
  t,
  vm,
  nowMs,
  compact,
  actionNotice,
  onDismissNotice = null,
  pendingUndo = null,
  onUndoStop = null,
) {
  const locale = vm?.locale ?? DEFAULT_LOCALE;
  const banners = [];
  if (pendingUndo && pendingUndo.status !== "finalizing") {
    const undoing = pendingUndo.status === "undoing";
    banners.push(
      h_flex()
        .id("banner-undo")
        .px(10)
        .py(7)
        .gap(8)
        .rounded(8)
        .items_center()
        .bg(t.surface)
        .border_1()
        .border_color(t.border)
        .child(badge(t, msg(locale, "undo.badge"), t.muted))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(11.5)
            .text_color(t.foreground)
            .child(formatUndoBannerMessage(pendingUndo, locale)),
        )
        .when(Boolean(onUndoStop), (row) =>
          row.child(
            actionButton(
              t,
              "banner-undo-cancel",
              undoing
                ? msg(locale, "undo.undoing")
                : msg(locale, "undo.button"),
              undoing,
              (cx) => onUndoStop(cx),
              true,
            ),
          ),
        ),
    );
  }
  if (actionNotice) {
    const tone =
      actionNotice.level === "error" || actionNotice.level === "warn"
        ? t.blocked
        : t.muted;
    const tag =
      actionNotice.level === "error"
        ? msg(locale, "banner.error")
        : actionNotice.level === "warn"
          ? msg(locale, "banner.warn")
          : msg(locale, "banner.action");
    banners.push(
      noticeBanner(
        t,
        "banner-notice",
        tone,
        tag,
        actionNotice.text,
        onDismissNotice,
        actionNotice.detail ?? null,
      ),
    );
  }
  if (vm.stale) {
    banners.push(
      noticeBanner(
        t,
        "banner-stale",
        t.blocked,
        msg(locale, "banner.staleTag"),
        msg(locale, "banner.staleBody", { age: vm.ageLabel }),
      ),
    );
  }
  if (vm.failedSources.length > 0) {
    const title = vm.hcDown
      ? msg(locale, "banner.hcDownTitle")
      : msg(locale, "banner.sourceErrorTitle", {
          count: vm.failedSources.length,
        });
    banners.push(
      v_flex()
        .id("banner-sources")
        .p(10)
        .gap(5)
        .rounded(8)
        .bg(t.surface)
        .border_1()
        .border_color(t.border)
        .child(
          div()
            .font_medium()
            .text_size(11.5)
            .text_color(t.blocked)
            .child(title),
        )
        .children(
          vm.failedSources.slice(0, 4).map((src) =>
            h_flex()
              .gap(6)
              .items_center()
              .child(iconFor(t, src.iconKey, t.blocked, 11))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .text_size(11)
                  .text_color(t.muted)
                  .child(
                    `${src.label} (${formatAge(src.observed_at, nowMs, locale)}): ${oneLine(src.error ?? msg(locale, "banner.unavailable"), compact ? 64 : 110)}`,
                  ),
              ),
          ),
        ),
    );
  }
  return banners;
}

export function renderLaunchDrawer(t, drawer, ui, handlers) {
  if (!drawer) return null;
  const locale = ui?.locale ?? DEFAULT_LOCALE;
  const blocked = Boolean(drawer.blockReason);
  const busy = ui.busyAction === drawer.actionKey;
  const promptExpanded = Boolean(drawer.promptExpanded);
  const isFallback = drawer.previewStatus === "fallback";
  const isLoadingPreview = drawer.previewStatus === "loading";
  return drawerBox(t, "launch-drawer", t.input)
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(
          div()
            .text_size(12)
            .font_medium()
            .text_color(t.foreground)
            .truncate()
            .flex_1()
            .child(`${drawer.kind} · ${shortRepo(drawer.repo)}`),
        )
        .child(
          actionButton(
            t,
            "drawer-cancel",
            msg(locale, "common.close"),
            busy,
            (cx) => handlers.closeDrawer(cx),
          ),
        ),
    )
    .child(
      div().text_size(12).text_color(t.muted).child(cleanText(drawer.title)),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_wrap()
        .items_center()
        .child(
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(msg(locale, "launch.profile")),
        )
        .children(
          TEMPLATES.map((tpl) =>
            chipButton(
              t,
              `tpl-${tpl}`,
              templateDisplayName(tpl),
              drawer.template === tpl,
              (cx) => handlers.setDrawerTemplate(tpl, cx),
            ),
          ),
        ),
    )
    .child(
      v_flex()
        .p(9)
        .gap(6)
        .rounded(6)
        .bg(t.background)
        .border_1()
        .border_color(t.border)
        .child(
          h_flex()
            .id("drawer-prompt-toggle")
            .gap(6)
            .items_center()
            .cursor_pointer()
            .on_click((_e, cx) => handlers.toggleDrawerPrompt(cx))
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .flex_none()
                .child(promptExpanded ? "▾" : "▸"),
            )
            .child(
              div()
                .text_size(11)
                .font_medium()
                .text_color(t.muted)
                .child(msg(locale, "launch.prompt")),
            )
            .child(div().flex_1())
            .child(
              actionButton(
                t,
                "drawer-edit-prompt",
                msg(locale, "common.edit"),
                false,
                () => handlers.editPrompt(drawer.promptPath),
              ),
            ),
        )
        .when(isFallback, (box) =>
          box.child(
            div()
              .text_size(10.5)
              .text_color(t.blocked)
              .child(promptPreviewFallbackLabel(locale)),
          ),
        )
        .when(promptExpanded, (box) =>
          box
            .child(
              div()
                .text_size(10.5)
                .text_color(t.dim)
                .truncate()
                .child(drawer.promptPath),
            )
            .child(
              div()
                .text_size(11.5)
                .line_height(1.4)
                .text_color(isLoadingPreview ? t.dim : t.muted)
                .child(
                  isLoadingPreview
                    ? msg(locale, "launch.promptLoading")
                    : (drawer.preview ?? ""),
                ),
            ),
        ),
    )
    .when(blocked, (el) =>
      el.child(
        div()
          .text_size(11)
          .text_color((drawer.blockAttention ?? true) ? t.blocked : t.muted)
          .child(msg(locale, "launch.blocked", { reason: drawer.blockReason })),
      ),
    )
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .justify_end()
        .child(
          actionButton(
            t,
            "drawer-confirm",
            launchConfirmLabel(drawer.template, busy, locale),
            blocked || busy,
            (cx) => handlers.confirmLaunch(cx),
            true,
            drawer.blockReason,
          ),
        ),
    );
}

function renderProposalBlock(t, proposal, locale) {
  const sources = (proposal.sources ?? [])
    .filter((src) => src?.label && src?.date)
    .map((src) => `${src.label} (${src.date})`)
    .join(" · ");
  return v_flex()
    .p(9)
    .gap(4)
    .rounded(6)
    .bg(t.background)
    .border_1()
    .border_color(t.border)
    .child(
      h_flex()
        .gap(6)
        .flex_wrap()
        .items_center()
        .child(
          div()
            .text_size(11)
            .font_medium()
            .text_color(t.foreground)
            .child(msg(locale, "proposal.title")),
        )
        .when(Boolean(proposal.option_key), (row) =>
          row.child(
            pill(
              t,
              msg(locale, "proposal.option", { key: proposal.option_key }),
              t.foreground,
              t.raised,
            ),
          ),
        )
        .when(Boolean(sources), (row) =>
          row.child(
            div().text_size(10.5).text_color(t.dim).child(cleanText(sources)),
          ),
        ),
    )
    .when(Boolean(proposal.rationale), (el) =>
      el.child(
        div()
          .text_size(11.5)
          .line_height(1.4)
          .text_color(t.muted)
          .child(cleanText(proposal.rationale)),
      ),
    )
    .when(Boolean(proposal.suggested_answer), (el) =>
      el.child(
        div()
          .text_size(11.5)
          .line_height(1.4)
          .text_color(t.foreground)
          .child(
            msg(locale, "proposal.draft", {
              text: cleanText(proposal.suggested_answer),
            }),
          ),
      ),
    );
}

function renderProductConfirmDrawer(t, item, confirm, ui, handlers, busy) {
  const locale = ui?.locale ?? DEFAULT_LOCALE;
  const product = item.product;
  const noteEmpty = ui.replyDraft.trim().length === 0;
  return drawerBox(t, `prod-drawer-${item.fingerprint}`, t.input)
    .child(
      div()
        .font_medium()
        .text_size(12)
        .text_color(t.foreground)
        .child(
          confirm.action === "defer"
            ? msg(locale, "product.deferInInbox", { id: product.id })
            : msg(locale, "product.decideInInbox", {
                id: product.id,
                option: confirm.optionKey
                  ? ` · ${msg(locale, "proposal.option", { key: confirm.optionKey })}`
                  : "",
              }),
        ),
    )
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
        .justify_end()
        .child(
          actionButton(
            t,
            `prod-cancel-${item.fingerprint}`,
            msg(locale, "common.cancel"),
            busy,
            (cx) => handlers.cancelProductConfirm(cx),
          ),
        )
        .child(
          actionButton(
            t,
            `prod-confirm-${item.fingerprint}`,
            busy
              ? msg(locale, "product.writing")
              : confirm.action === "defer"
                ? msg(locale, "product.confirmDefer")
                : msg(locale, "product.confirmDecide"),
            busy || noteEmpty,
            (cx) => handlers.submitProductDecision(item, cx),
            true,
          ),
        ),
    );
}

function renderProductCard(t, vm, item, ui, handlers) {
  const locale = ui?.locale ?? DEFAULT_LOCALE;
  const rowId = `int-${item.fingerprint}`;
  const product = item.product;
  const options = product?.options ?? [];
  const unlocks = product?.unlocks ?? [];
  const affects = product?.affects ?? [];
  const confirm =
    item.canDecideProduct && ui.productConfirm?.fp === item.fingerprint
      ? ui.productConfirm
      : null;
  const hovered = ui.hoveredRow === rowId;
  const expanded = Boolean(confirm);
  const busy = ui.busyAction === `product:${item.fingerprint}`;
  const keyText = product?.id ?? "inbox";
  const titleText = formatInterventionTitle(item, keyText);
  const contextText = extractProductContext(item.body);

  const showCardActions = hovered && item.canDecideProduct && !expanded;
  const isWaiting = item.delivery !== "applied";

  return v_flex()
    .id(rowId)
    .p(12)
    .gap(9)
    .rounded(8)
    .bg(t.surface)
    .border_1()
    .border_color(expanded ? t.input : t.border)
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .child(
      h_flex()
        .relative()
        .h(24)
        .gap(6)
        .items_center()
        .child(pill(t, keyText, t.foreground, t.raised))
        .when(Boolean(product?.project), (row) =>
          row.child(
            div().text_size(11.5).text_color(t.muted).child(product.project),
          ),
        )
        .when(unlocks.length > 0, (row) =>
          row.child(
            div()
              .px(6)
              .py(1)
              .rounded(4)
              .flex_none()
              .text_size(10.5)
              .text_color(t.muted)
              .border_1()
              .border_color(t.border)
              .child(
                msg(locale, "product.unlocks", { items: unlocks.join(", ") }),
              ),
          ),
        )
        .when(unlocks.length === 0 && affects.length > 0, (row) =>
          row.child(
            div()
              .px(6)
              .py(1)
              .rounded(4)
              .flex_none()
              .text_size(10.5)
              .text_color(t.muted)
              .border_1()
              .border_color(t.border)
              .child(
                msg(locale, "product.affects", { items: affects.join(", ") }),
              ),
          ),
        )
        .child(div().flex_1())
        .child(
          h_flex()
            .gap(8)
            .flex_none()
            .items_center()
            .when(showCardActions, (el) => el.opacity(0))
            .child(
              div()
                .text_size(11)
                .text_color(t.muted)
                .child(formatAge(item.observed_at, ui.nowMs, locale)),
            )
            .when(isWaiting, (row) => row.child(statusDot(t.blocked))),
        )
        .when(showCardActions, (row) =>
          row.child(
            hoverActionsOverlay(t.surface, 0)
              .child(
                actionButton(
                  t,
                  `prod-report-${item.fingerprint}`,
                  msg(locale, "feedback.reportIssue"),
                  busy,
                  (cx) => handlers.openFeedbackForIntervention(item, cx),
                ),
              )
              .child(
                actionButton(
                  t,
                  `prod-defer-${item.fingerprint}`,
                  msg(locale, "product.defer"),
                  busy,
                  (cx) => handlers.openProductConfirm(item, "defer", null, cx),
                ),
              )
              .child(
                actionButton(
                  t,
                  `prod-decide-${item.fingerprint}`,
                  item.proposal
                    ? msg(locale, "product.approve")
                    : msg(locale, "product.decide"),
                  busy,
                  (cx) =>
                    handlers.openProductConfirm(
                      item,
                      "decide",
                      item.proposal?.option_key ?? null,
                      cx,
                    ),
                  true,
                ),
              ),
          ),
        ),
    )
    .child(
      v_flex()
        .gap(4)
        .child(
          div()
            .text_size(13.5)
            .line_height(1.38)
            .font_medium()
            .text_color(t.foreground)
            .child(titleText),
        )
        .when(Boolean(contextText), (el) =>
          el.child(
            div()
              .text_size(11.5)
              .line_height(1.4)
              .text_color(t.muted)
              .child(contextText),
          ),
        ),
    )
    .when(Boolean(item.proposal), (el) =>
      el.child(renderProposalBlock(t, item.proposal, locale)),
    )
    .when(options.length > 0, (el) =>
      el.child(
        v_flex()
          .gap(6)
          .children(
            options.map((opt) => {
              const selected =
                confirm?.action === "decide" && confirm?.optionKey === opt.key;
              const canSelectOption =
                item.canDecideProduct &&
                confirm?.action !== "defer" &&
                !selected;
              const datedRec = hasDatedSource(opt);
              const label = cleanText(opt.label).replace(/`/g, "");
              return h_flex()
                .id(`opt-${item.fingerprint}-${opt.key}`)
                .px(10)
                .py(8)
                .gap(10)
                .rounded(6)
                .items_start()
                .bg(selected ? t.selected : t.background)
                .border_1()
                .border_color(selected ? t.foreground : t.border)
                .when(canSelectOption, (row) =>
                  row
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover).border_color(t.input))
                    .on_click((_e, cx) =>
                      handlers.selectProductOption(item, opt.key, cx),
                    ),
                )
                .child(
                  div()
                    .size(20)
                    .mt(1)
                    .rounded(4)
                    .flex()
                    .items_center()
                    .justify_center()
                    .flex_none()
                    .text_size(11)
                    .font_medium()
                    .bg(selected ? t.solid : t.raised)
                    .text_color(selected ? t.solid_foreground : t.muted)
                    .child(opt.key),
                )
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(4)
                    .when(datedRec, (col) =>
                      col.child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .child(
                            div().size(5).rounded(3).flex_none().bg(t.muted),
                          )
                          .child(
                            div()
                              .text_size(10.5)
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
    .when(Boolean(confirm), (el) =>
      el.child(
        renderProductConfirmDrawer(t, item, confirm, ui, handlers, busy),
      ),
    )
    .when(ui.feedbackDraft?.key === `int:${item.fingerprint}`, (el) =>
      el.child(
        renderFeedbackInlineForm(
          t,
          vm,
          ui,
          handlers,
          `int:${item.fingerprint}`,
        ),
      ),
    );
}

function renderArbitratorDrawer(t, vm, ui, handlers) {
  if (!ui.arbitrateDrawerOpen) return null;
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const repo = ui.arbitrateRepo;
  const blockDetail = arbitrateBlockDetail(vm, repo, locale);
  const blockReason = blockDetail?.reason ?? null;
  const blockAttention = Boolean(blockDetail?.attention);
  const busy = ui.busyAction === "arbitrate";
  return drawerBox(t, "arbitrator-bar", t.input)
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .justify_between()
        .child(
          div()
            .font_medium()
            .text_size(12)
            .text_color(t.foreground)
            .child(msg(locale, "arbitrator.drawerTitle")),
        )
        .child(
          actionButton(
            t,
            "arb-close",
            msg(locale, "common.close"),
            false,
            (cx) => handlers.toggleArbitrateDrawer(cx),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_wrap()
        .items_center()
        .child(
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(msg(locale, "arbitrator.repo")),
        )
        .children(
          vm.arbitratableRepos.map((candidate) =>
            chipButton(
              t,
              `arb-repo-${candidate}`,
              shortRepo(candidate),
              repo === candidate,
              (cx) => handlers.setArbitrateRepo(candidate, cx),
            ),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(6)
        .flex_wrap()
        .items_center()
        .child(
          actionButton(
            t,
            "arb-run-prepare",
            busy
              ? msg(locale, "arbitrator.preparing")
              : msg(locale, "arbitrator.prepareProposals"),
            Boolean(blockReason) || busy,
            (cx) => handlers.runArbitrate(repo, cx),
            !blockReason,
            blockReason,
          ),
        ),
    )
    .when(Boolean(blockReason), (panel) =>
      panel.child(
        div()
          .text_size(11)
          .line_height(1.4)
          .text_color(blockAttention ? t.blocked : t.muted)
          .child(
            msg(locale, "arbitrator.disabledReason", { reason: blockReason }),
          ),
      ),
    );
}

function renderPruneFailureRow(t, vm, item, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `int-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const prune = item.pruneFailure;
  const canOpen = Boolean(item.canOpenFolder);
  const isDismissing = ui.busyAction === `dismiss:${item.fingerprint}`;
  const hovered = ui.hoveredRow === rowId;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const titleText = formatInterventionTitle(item, null);
  const rowBg =
    isDismissing || feedbackOpen ? t.selected : hovered ? t.hover : t.surface;

  const headerRow = h_flex()
    .px(12)
    .pt(9)
    .pb(6)
    .gap(10)
    .items_center()
    .when(canOpen, (row) =>
      row
        .cursor_pointer()
        .on_click((_e, cx) => handlers.openFolder(prune.path, cx)),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(12.5)
            .font_medium()
            .text_color(t.foreground)
            .child(titleText),
        )
        .when(Boolean(item.repo), (el) =>
          el.child(
            div()
              .text_size(11.5)
              .text_color(t.muted)
              .truncate()
              .child(shortRepo(item.repo)),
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
            .text_color(t.muted)
            .child(formatAge(item.observed_at, ui.nowMs, locale)),
        )
        .child(statusDot(t.blocked)),
    );

  let openButton = actionButton(
    t,
    `open-wt-${item.fingerprint}`,
    msg(locale, "prune.openFolder"),
    !canOpen,
    (cx) => handlers.openFolder(prune.path, cx),
    true,
    canOpen ? null : msg(locale, "prune.pathUnavailable"),
  );
  if (canOpen) {
    openButton = openButton.tooltip(
      msg(locale, "prune.openPathTip", { path: prune.path }),
    );
  }

  let dismissButton = actionButton(
    t,
    `dismiss-${item.fingerprint}`,
    isDismissing
      ? msg(locale, "prune.dismissing")
      : msg(locale, "prune.dismiss"),
    anyBusy,
    (cx) => handlers.dismissPruneFailure(item, cx),
    false,
    actionBusyReason,
  );
  if (!anyBusy) {
    dismissButton = dismissButton.tooltip(msg(locale, "prune.dismissTip"));
  }

  return v_flex()
    .id(rowId)
    .bg(rowBg)
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .child(headerRow)
    .child(
      v_flex()
        .id(`body-${item.fingerprint}`)
        .w_full()
        .min_w(0)
        .px(12)
        .pb(8)
        .gap(4)
        .child(
          div()
            .text_size(11.5)
            .line_height(1.42)
            .text_color(t.foreground)
            .child(prune.reason),
        )
        .child(
          div()
            .text_size(11)
            .line_height(1.35)
            .text_color(t.muted)
            .child(prune.path),
        ),
    )
    .child(
      h_flex()
        .px(12)
        .pb(feedbackOpen ? 8 : 10)
        .gap(5)
        .flex_wrap()
        .items_center()
        .child(openButton)
        .child(dismissButton)
        .child(div().flex_1())
        .child(
          actionButton(
            t,
            `report-${item.fingerprint}`,
            msg(locale, "feedback.reportIssue"),
            anyBusy,
            (cx) => handlers.openFeedbackForIntervention(item, cx),
            false,
            actionBusyReason,
          ),
        ),
    )
    .when(feedbackOpen, (el) =>
      el.child(renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey)),
    );
}

function renderAgentInterventionRow(t, vm, item, ui, handlers) {
  if (item.pruneFailure) {
    return renderPruneFailureRow(t, vm, item, ui, handlers);
  }
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `int-${item.fingerprint}`;
  const feedbackKey = `int:${item.fingerprint}`;
  const feedbackOpen = ui.feedbackDraft?.key === feedbackKey;
  const canFocus = Boolean(
    item.terminal_id && !vm.hcDown && !item.terminalMissing,
  );
  const isReplying = ui.replyingFp === item.fingerprint;
  const hasDraft = hasInterventionDraft(ui.lastDraftByFp, item.fingerprint);
  const isResuming = ui.busyAction === `resume:${item.fingerprint}`;
  const isClosing = ui.busyAction === `close:${item.fingerprint}`;
  const hovered = ui.hoveredRow === rowId;
  const expanded = isReplying || isResuming || isClosing || feedbackOpen;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy
    ? msg(locale, "block.actionInProgress")
    : null;
  const closeReason = closeActionBlockReason(vm, ui.busyAction, locale);
  const draftEmpty = ui.replyDraft.trim().length === 0;
  const titleText = formatInterventionTitle(item, null);
  const questionText = agentQuestionText(item);
  const showBody = questionText.length > 0 && !isReplying;
  const agentOptions = agentInterventionOptions(item);
  const showStaticOptions =
    !isReplying && !item.canInlineReply && agentOptions.length > 0;
  const metaParts = agentInterventionMeta(item, locale);
  const isAlertOrError = Boolean(
    item.blockedTerminal ||
    item.terminalMissing ||
    item.delivery === "uncertain" ||
    item.delivery === "stale",
  );
  const isWaitingForUser =
    Boolean(CATEGORY_META[item.category]?.actionable) &&
    item.delivery !== "applied" &&
    item.delivery !== "sent" &&
    item.delivery !== "sending";
  const dotColor = isAlertOrError || isWaitingForUser ? t.blocked : t.dim;
  const canReplyNow =
    item.canInlineReply && !isReplying && item.delivery !== "sending";
  const canClickHeader = canReplyNow || canFocus;
  const hasActions = true;
  const showResumePrimary =
    !canReplyNow && !(canFocus && item.blockedTerminal) && !closeReason;
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

  let resumeButton = actionButton(
    t,
    `resume-${item.fingerprint}`,
    isResuming
      ? msg(locale, "intervention.resuming")
      : msg(locale, "intervention.resume"),
    Boolean(closeReason),
    (cx) =>
      handlers.closeRun(item.terminal_id, item.fingerprint, cx, "to_resume"),
    showResumePrimary,
    closeReason,
  );
  if (!closeReason) {
    resumeButton = resumeButton.tooltip(msg(locale, "intervention.resumeTip"));
  }

  let closeButton = actionButton(
    t,
    `close-${item.fingerprint}`,
    isClosing
      ? msg(locale, "intervention.closing")
      : msg(locale, "intervention.closeRun"),
    Boolean(closeReason),
    (cx) =>
      handlers.closeRun(item.terminal_id, item.fingerprint, cx, "abandoned"),
    false,
    closeReason,
  );
  if (!closeReason) {
    closeButton = closeButton.tooltip(msg(locale, "intervention.closeRunTip"));
  }

  let headerRow = h_flex()
    .px(12)
    .pt(9)
    .pb(showBody || hasActions || Boolean(item.proposal) || isReplying ? 6 : 9)
    .gap(10)
    .items_center()
    .when(canClickHeader, (row) =>
      row.cursor_pointer().on_click((_e, cx) => {
        if (canReplyNow) {
          handlers.openReply(
            item.fingerprint,
            cx,
            item.proposal?.suggested_answer ?? "",
          );
        } else if (canFocus) {
          handlers.focusTerminal(item.terminal_id);
        }
      }),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(12.5)
            .font_medium()
            .text_color(t.foreground)
            .child(titleText),
        )
        .when(metaParts.length > 0, (el) =>
          el.child(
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
            .text_color(t.muted)
            .child(formatAge(item.observed_at, ui.nowMs, locale)),
        )
        .child(statusDot(dotColor)),
    );
  if (!showBody && item.body) {
    headerRow = headerRow.tooltip(cleanText(item.body));
  }

  return v_flex()
    .id(rowId)
    .bg(rowBg)
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .child(headerRow)
    .when(showBody, (el) =>
      el.child(
        div()
          .id(`body-${item.fingerprint}`)
          .w_full()
          .min_w(0)
          .px(12)
          .pb(
            hasActions || Boolean(item.proposal) || showStaticOptions ? 8 : 10,
          )
          .child(
            div()
              .text_size(11.5)
              .line_height(1.42)
              .text_color(t.muted)
              .child(questionText),
          ),
      ),
    )
    .when(showStaticOptions, (el) =>
      el.child(
        v_flex()
          .id(`options-${item.fingerprint}`)
          .px(12)
          .pb(hasActions || Boolean(item.proposal) ? 8 : 10)
          .gap(5)
          .children(
            agentOptions.map((opt, index) =>
              h_flex()
                .id(`static-opt-${item.fingerprint}-${index}`)
                .px(9)
                .py(6)
                .gap(8)
                .rounded(6)
                .items_start()
                .bg(t.background)
                .border_1()
                .border_color(t.border)
                .when(Boolean(opt.key), (row) =>
                  row.child(pill(t, opt.key, t.muted, t.raised)),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .text_size(11.5)
                    .line_height(1.4)
                    .text_color(t.muted)
                    .child(opt.label),
                ),
            ),
          ),
      ),
    )
    .when(Boolean(item.proposal), (el) =>
      el.child(
        div()
          .px(12)
          .pb(hasActions || isReplying ? 8 : 10)
          .child(renderProposalBlock(t, item.proposal, locale)),
      ),
    )
    .when(hasActions, (el) =>
      el.child(
        h_flex()
          .px(12)
          .pb(isReplying ? 8 : 10)
          .gap(5)
          .flex_wrap()
          .items_center()
          .when(canReplyNow && item.delivery !== "uncertain", (acts) =>
            acts.child(
              actionButton(
                t,
                `reply-${item.fingerprint}`,
                item.proposal && !hasDraft
                  ? msg(locale, "intervention.prefill")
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
          .when(canReplyNow && item.delivery === "uncertain", (acts) =>
            acts.child(
              actionButton(
                t,
                `retry-${item.fingerprint}`,
                msg(locale, "intervention.retry"),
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
          .when(Boolean(item.terminal_id), (acts) =>
            acts
              .when(canFocus, (liveActs) =>
                liveActs
                  .child(
                    actionButton(
                      t,
                      `focus-${item.fingerprint}`,
                      msg(locale, "intervention.terminal"),
                      false,
                      () => handlers.focusTerminal(item.terminal_id),
                      item.blockedTerminal,
                    ),
                  )
                  .child(
                    actionButton(
                      t,
                      `peek-${item.fingerprint}`,
                      msg(locale, "intervention.peek"),
                      false,
                      () => handlers.peekTerminal(item.terminal_id),
                    ),
                  )
                  .child(
                    actionButton(
                      t,
                      `int-stop-${item.fingerprint}`,
                      msg(locale, "intervention.stop"),
                      anyBusy,
                      (cx) => handlers.interruptTerminal(item, cx),
                      false,
                      actionBusyReason,
                    ).when(!anyBusy, (btn) =>
                      btn.tooltip(msg(locale, "undo.stopTip")),
                    ),
                  ),
              )
              .child(resumeButton)
              .child(closeButton),
          )
          .child(div().flex_1())
          .child(
            actionButton(
              t,
              `report-${item.fingerprint}`,
              msg(locale, "feedback.reportIssue"),
              anyBusy,
              (cx) => handlers.openFeedbackForIntervention(item, cx),
              false,
              actionBusyReason,
            ),
          ),
      ),
    )
    .when(feedbackOpen, (el) =>
      el.child(renderFeedbackInlineForm(t, vm, ui, handlers, feedbackKey)),
    )
    .when(isReplying && item.canInlineReply, (el) => {
      const isRetry = item.delivery === "uncertain";
      return el.child(
        div()
          .px(12)
          .pb(10)
          .child(
            drawerBox(t, `reply-box-${item.fingerprint}`, t.input)
              .when(questionText.length > 0, (box) =>
                box.child(
                  div()
                    .id(`reply-question-${item.fingerprint}`)
                    .w_full()
                    .min_w(0)
                    .text_size(12)
                    .line_height(1.45)
                    .text_color(t.foreground)
                    .child(questionText),
                ),
              )
              .when(agentOptions.length > 0, (box) =>
                box.child(
                  v_flex()
                    .id(`reply-options-${item.fingerprint}`)
                    .w_full()
                    .gap(6)
                    .children(
                      agentOptions.map((opt, index) => {
                        let optionButton = h_flex()
                          .id(`reply-opt-${item.fingerprint}-${index}`)
                          .role("button")
                          .w_full()
                          .px(10)
                          .py(7)
                          .gap(8)
                          .rounded(6)
                          .items_start()
                          .bg(t.background)
                          .border_1()
                          .border_color(t.border);
                        if (anyBusy) {
                          optionButton = optionButton.opacity(0.45);
                          if (actionBusyReason) {
                            optionButton =
                              optionButton.tooltip(actionBusyReason);
                          }
                        } else {
                          optionButton = optionButton
                            .cursor_pointer()
                            .hover((s) => s.bg(t.hover).border_color(t.input))
                            .on_click((_e, cx) => {
                              cx.stop_propagation();
                              handlers.submitReplyOption(
                                item,
                                opt,
                                isRetry,
                                cx,
                              );
                            });
                        }
                        return optionButton
                          .when(Boolean(opt.key), (row) =>
                            row.child(pill(t, opt.key, t.foreground, t.raised)),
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
                  .justify_end()
                  .child(
                    actionButton(
                      t,
                      `cancel-reply-${item.fingerprint}`,
                      msg(locale, "common.cancel"),
                      anyBusy,
                      (cx) => handlers.cancelReply(cx),
                      false,
                      actionBusyReason,
                    ),
                  )
                  .child(
                    actionButton(
                      t,
                      `send-${item.fingerprint}`,
                      ui.busyAction === `reply:${item.fingerprint}`
                        ? msg(locale, "intervention.sending")
                        : isRetry
                          ? msg(locale, "intervention.confirmRetry")
                          : msg(locale, "intervention.send"),
                      anyBusy || draftEmpty,
                      (cx) => handlers.submitReply(item, isRetry, cx),
                      true,
                      actionBusyReason,
                    ),
                  ),
              ),
          ),
      );
    });
}

function renderLostRunRow(t, vm, run, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `lost-${run.run_id}`;
  const hovered = ui.hoveredRow === rowId;
  const closing = ui.busyAction === `close:${run.run_id}`;
  const busy = Boolean(ui.busyAction);
  const showActions = hovered || closing;
  const closeReason = vm.hcDown
    ? msg(locale, "block.hcUnavailable")
    : busy
      ? msg(locale, "block.actionInProgress")
      : !run.terminal_id
        ? msg(locale, "lost.unknownTerminal")
        : null;
  const subParts = [
    run.repo ? shortRepo(run.repo) : null,
    run.terminal_id ?? null,
    run.kind ?? null,
    msg(locale, "lost.relaunchable"),
  ].filter(Boolean);

  const rowBg = closing ? t.selected : hovered ? t.hover : t.surface;

  return listRow(t, rowId, {
    hovered,
    expanded: closing,
    onHover: handlers.setHoveredRow,
    onClick: null,
    tooltip: `${run.work_id} · ${run.run_id}`,
  })
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          h_flex()
            .gap(7)
            .items_center()
            .min_w(0)
            .when(Boolean(run.workTitle), (row) =>
              row
                .child(pill(t, run.workKey, t.muted, t.raised))
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(12.5)
                    .font_medium()
                    .text_color(t.foreground)
                    .child(cleanText(run.workTitle)),
                ),
            )
            .when(!run.workTitle, (row) =>
              row.child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(run.workKey),
              ),
            ),
        )
        .child(
          div()
            .text_size(11.5)
            .text_color(t.muted)
            .truncate()
            .child(subParts.join(" · ")),
        ),
    )
    .child(
      h_flex()
        .gap(8)
        .flex_none()
        .items_center()
        .when(showActions, (el) => el.opacity(0))
        .child(
          div()
            .text_size(11)
            .text_color(t.muted)
            .child(
              formatAge(run.updated_at ?? run.started_at, ui.nowMs, locale),
            ),
        )
        .child(statusDot(t.blocked, msg(locale, "lost.tooltip"))),
    )
    .when(showActions, (row) =>
      row.child(
        hoverActionsOverlay(rowBg).child(
          actionButton(
            t,
            `close-lost-${run.run_id}`,
            closing
              ? msg(locale, "intervention.closing")
              : msg(locale, "intervention.closeRun"),
            Boolean(closeReason),
            (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
            false,
            closeReason,
          ),
        ),
      ),
    );
}

export function renderArbitrerTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const { originFilter, foldedSections } = ui;
  const categoryMeta = getCategoryMeta(locale);
  const items = vm.interventions.filter(
    (item) => originFilter === "all" || item.origin === originFilter,
  );
  const sections = CATEGORY_ORDER.map((id) => ({
    ...categoryMeta[id],
    items: items.filter((item) => item.category === id),
  }));

  return v_flex()
    .gap(6)
    .child(
      h_flex()
        .pb(2)
        .gap(8)
        .items_center()
        .child(
          h_flex()
            .p(2)
            .gap(2)
            .rounded(7)
            .bg(t.surface)
            .border_1()
            .border_color(t.border)
            .items_center()
            .child(
              chipButton(
                t,
                "flt-all",
                msg(locale, "arbitrer.filterAll"),
                originFilter === "all",
                (cx) => handlers.setOrigin("all", cx),
              ),
            )
            .child(
              chipButton(
                t,
                "flt-agent",
                msg(locale, "arbitrer.filterAgents"),
                originFilter === "agent",
                (cx) => handlers.setOrigin("agent", cx),
              ),
            )
            .child(
              chipButton(
                t,
                "flt-product",
                msg(locale, "arbitrer.filterProduct"),
                originFilter === "product",
                (cx) => handlers.setOrigin("product", cx),
              ),
            ),
        )
        .child(div().flex_1())
        .child(
          div()
            .id("arb-toggle")
            .px(9)
            .py(4)
            .rounded(6)
            .flex_none()
            .text_size(11)
            .font_medium()
            .cursor_pointer()
            .border_1()
            .border_color(ui.arbitrateDrawerOpen ? t.input : t.border)
            .bg(ui.arbitrateDrawerOpen ? t.selected : t.surface)
            .text_color(ui.arbitrateDrawerOpen ? t.foreground : t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => handlers.toggleArbitrateDrawer(cx))
            .child(
              vm.arbitrator.active_repos.length > 0
                ? msg(locale, "arbitrator.buttonActive", {
                    count: vm.arbitrator.active_repos.length,
                  })
                : msg(locale, "arbitrator.button"),
            ),
        ),
    )
    .when(ui.arbitrateDrawerOpen, (el) =>
      el.child(renderArbitratorDrawer(t, vm, ui, handlers)),
    )
    .when(vm.lostRuns.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-lost",
              msg(locale, "arbitrer.lostSection"),
              vm.lostRuns.length,
              t.blocked,
            ),
          )
          .child(
            groupCard(
              t,
              vm.lostRuns.map((run) =>
                renderLostRunRow(t, vm, run, ui, handlers),
              ),
            ),
          ),
      ),
    )
    .children(
      sections
        .filter((section) => section.items.length > 0)
        .map((section) => {
          const folded = foldedSections.has(section.id);
          const hasWaitingItem = section.items.some(
            (item) =>
              item.blockedTerminal ||
              item.terminalMissing ||
              item.delivery === "uncertain" ||
              item.delivery === "stale" ||
              (item.delivery !== "applied" &&
                item.delivery !== "sent" &&
                item.delivery !== "sending"),
          );
          const dotColor =
            section.id === "human_action" || section.id === "validation"
              ? hasWaitingItem
                ? t.blocked
                : t.muted
              : null;
          const productItems = section.items.filter(
            (item) => item.origin === "product",
          );
          const agentItems = section.items.filter(
            (item) => item.origin !== "product",
          );
          return v_flex()
            .child(
              sectionHeader(
                t,
                `sec-${section.id}`,
                section.label,
                section.items.length,
                dotColor,
                folded
                  ? div().text_size(11).text_color(t.dim).child("▸")
                  : null,
                (cx) => handlers.toggleSection(section.id, cx),
              ),
            )
            .when(!folded, (el) =>
              el.child(
                v_flex()
                  .gap(8)
                  .children(
                    productItems.map((item) =>
                      renderProductCard(t, vm, item, ui, handlers),
                    ),
                  )
                  .when(agentItems.length > 0, (col) =>
                    col.child(
                      groupCard(
                        t,
                        agentItems.map((item) =>
                          renderAgentInterventionRow(t, vm, item, ui, handlers),
                        ),
                      ),
                    ),
                  ),
              ),
            );
        }),
    )
    .when(items.length === 0 && vm.lostRuns.length === 0, (el) =>
      el.child(emptyRow(t, msg(locale, "arbitrer.empty"))),
    )
    .when(
      (vm.feedback?.candidates?.length ?? 0) > 0 ||
        Boolean(ui.lastCreatedFeedback),
      (el) => el.child(renderFeedbackSection(t, vm, ui, handlers)),
    );
}

export function renderFileTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const { capacity, queue } = vm.state;
  const repoEntries = Object.entries(capacity?.repos ?? {});
  const maxActive = capacity?.max_active ?? 0;
  const busyCfg = Boolean(ui.busyConfig);

  return v_flex()
    .gap(6)
    .child(
      v_flex()
        .child(
          sectionHeader(
            t,
            "sec-cap",
            msg(locale, "queue.capacity"),
            null,
            null,
            h_flex()
              .gap(4)
              .items_center()
              .child(
                div()
                  .text_size(11)
                  .text_color(t.dim)
                  .child(`${capacity?.active ?? 0}/${maxActive}`),
              )
              .child(
                stepButton(
                  t,
                  "cap-mac-dec",
                  "−",
                  busyCfg || maxActive <= 0,
                  (cx) =>
                    handlers.setConfig(
                      "max_active",
                      Math.max(0, maxActive - 1),
                      cx,
                    ),
                ),
              )
              .child(
                stepButton(t, "cap-mac-inc", "+", busyCfg, (cx) =>
                  handlers.setConfig("max_active", maxActive + 1, cx),
                ),
              ),
          ),
        )
        .when(repoEntries.length > 0, (el) =>
          el.child(
            groupCard(
              t,
              repoEntries.map(([repo, cap]) => {
                const pendingTkt =
                  ui.busyConfig === `cfg:repo.${repo}.auto_tickets`;
                const pendingRev =
                  ui.busyConfig === `cfg:repo.${repo}.auto_review`;
                return h_flex()
                  .id(`cap-repo-${repo}`)
                  .h(34)
                  .px(12)
                  .gap(8)
                  .items_center()
                  .hover((s) => s.bg(t.hover))
                  .child(
                    h_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(6)
                      .items_center()
                      .child(
                        div()
                          .text_size(12.5)
                          .font_medium()
                          .text_color(t.foreground)
                          .truncate()
                          .child(shortRepo(repo)),
                      )
                      .when(cap.public, (row) =>
                        row.child(
                          div()
                            .text_size(11)
                            .text_color(t.dim)
                            .child(msg(locale, "common.public")),
                        ),
                      ),
                  )
                  .child(
                    div()
                      .id(`auto-tkt-${repo}`)
                      .role("button")
                      .px(6)
                      .py(2)
                      .rounded(5)
                      .flex_none()
                      .text_size(11)
                      .text_color(
                        pendingTkt || cap.auto_tickets ? t.muted : t.dim,
                      )
                      .when(busyCfg, (item) =>
                        item
                          .opacity(0.55)
                          .tooltip(
                            pendingTkt
                              ? msg(locale, "header.confirming")
                              : msg(locale, "header.configUpdating"),
                          ),
                      )
                      .when(!busyCfg, (item) =>
                        item
                          .cursor_pointer()
                          .hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip(msg(locale, "queue.autoTicketsTip"))
                          .on_click((_e, cx) =>
                            handlers.setConfig(
                              `repo.${repo}.auto_tickets`,
                              !cap.auto_tickets,
                              cx,
                            ),
                          ),
                      )
                      .child(
                        pendingTkt
                          ? `Tickets ${cap.auto_tickets ? "ON…" : "OFF…"}`
                          : `Tickets ${cap.auto_tickets ? "ON" : "OFF"}`,
                      ),
                  )
                  .child(
                    div()
                      .id(`auto-rev-${repo}`)
                      .role("button")
                      .px(6)
                      .py(2)
                      .rounded(5)
                      .flex_none()
                      .text_size(11)
                      .text_color(
                        cap.public
                          ? t.dim
                          : pendingRev || cap.auto_review
                            ? t.muted
                            : t.dim,
                      )
                      .when(cap.public, (item) =>
                        item
                          .opacity(0.45)
                          .tooltip(msg(locale, "queue.autoReviewLockedTip")),
                      )
                      .when(!cap.public && busyCfg, (item) =>
                        item
                          .opacity(0.55)
                          .tooltip(
                            pendingRev
                              ? msg(locale, "header.confirming")
                              : msg(locale, "header.configUpdating"),
                          ),
                      )
                      .when(!cap.public && !busyCfg, (item) =>
                        item
                          .cursor_pointer()
                          .hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip(msg(locale, "queue.autoReviewTip"))
                          .on_click((_e, cx) =>
                            handlers.setConfig(
                              `repo.${repo}.auto_review`,
                              !cap.auto_review,
                              cx,
                            ),
                          ),
                      )
                      .child(
                        cap.public
                          ? "PR"
                          : pendingRev
                            ? `PR ${cap.auto_review ? "ON…" : "OFF…"}`
                            : `PR ${cap.auto_review ? "ON" : "OFF"}`,
                      ),
                  )
                  .child(
                    div()
                      .id(`auto-merge-${repo}`)
                      .role("button")
                      .px(6)
                      .py(2)
                      .rounded(5)
                      .flex_none()
                      .text_size(11)
                      .text_color(
                        cap.forge === "bitbucket"
                          ? t.dim
                          : cap.auto_merge
                            ? t.muted
                            : t.dim,
                      )
                      .when(cap.forge === "bitbucket", (item) =>
                        item
                          .opacity(0.45)
                          .tooltip(msg(locale, "queue.autoMergeBitbucketTip")),
                      )
                      .when(cap.forge !== "bitbucket", (item) =>
                        item
                          .cursor_pointer()
                          .hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip(msg(locale, "queue.autoMergeTip"))
                          .on_click((_e, cx) => {
                            if (!busyCfg)
                              handlers.setConfig(
                                `repo.${repo}.auto_merge`,
                                !cap.auto_merge,
                                cx,
                              );
                          }),
                      )
                      .child(
                        cap.forge === "bitbucket"
                          ? "Merge"
                          : `Merge ${cap.auto_merge ? "ON" : "OFF"}`,
                      ),
                  )
                  .child(
                    div()
                      .text_size(11)
                      .text_color(t.dim)
                      .child(`${cap.active}/${cap.max_active}`),
                  )
                  .child(
                    stepButton(
                      t,
                      `cap-${repo}-dec`,
                      "−",
                      busyCfg || cap.max_active <= 0,
                      (cx) =>
                        handlers.setConfig(
                          `repo.${repo}.max_active`,
                          Math.max(0, cap.max_active - 1),
                          cx,
                        ),
                    ),
                  )
                  .child(
                    stepButton(t, `cap-${repo}-inc`, "+", busyCfg, (cx) =>
                      handlers.setConfig(
                        `repo.${repo}.max_active`,
                        cap.max_active + 1,
                        cx,
                      ),
                    ),
                  );
              }),
            ),
          ),
        ),
    )
    .child(
      v_flex()
        .child(
          sectionHeader(
            t,
            "sec-queue",
            msg(locale, "queue.section"),
            queue.length,
          ),
        )
        .when(queue.length === 0, (el) =>
          el.child(emptyRow(t, msg(locale, "queue.empty"))),
        )
        .when(queue.length > 0, (el) =>
          el.child(
            groupCard(
              t,
              queue.map((entry) => {
                const rowId = `q-${entry.rank}-${entry.work_id}`;
                const resolved = resolveQueueLaunch(vm, entry, locale);
                const manualBlock = resolved.blockReason;
                const manualBlockAttention =
                  Boolean(manualBlock) && Boolean(resolved.blockAttention);
                const repoCap = capacity?.repos?.[entry.repo];
                const autoOff =
                  entry.kind === "review"
                    ? repoCap?.public
                      ? msg(locale, "queue.autoReviewLocked")
                      : !repoCap?.auto_review
                        ? msg(locale, "queue.autoReviewOff")
                        : null
                    : entry.kind === "ticket" && !repoCap?.auto_tickets
                      ? msg(locale, "queue.autoTicketsOff")
                      : null;
                const pendingPin = ui.busyConfig === `cfg:pin:${entry.work_id}`;
                const statusText = manualBlock
                  ? msg(locale, "queue.launchDisabled", { reason: manualBlock })
                  : vm.state.paused
                    ? msg(locale, "queue.autoPaused")
                    : autoOff
                      ? autoOff
                      : !entry.launchable
                        ? entry.wait?.code === "paused" &&
                          ui.busyConfig === "cfg:paused"
                          ? msg(locale, "header.confirming")
                          : formatQueueWait(entry, locale)
                        : msg(locale, "queue.readyAuto");
                const autoReady =
                  !manualBlock &&
                  !vm.state.paused &&
                  !autoOff &&
                  entry.launchable;
                const hovered = ui.hoveredRow === rowId;
                const expanded =
                  ui.drawer?.workId === entry.work_id ||
                  (resolved.kind === "fix" &&
                    Boolean(resolved.target) &&
                    ui.drawer?.actionKey === `fix:${resolved.target.work_id}`);
                const showActions = hovered || expanded;
                const rowBg = expanded
                  ? t.selected
                  : hovered
                    ? t.hover
                    : t.surface;

                return listRow(t, rowId, {
                  hovered,
                  expanded,
                  onHover: handlers.setHoveredRow,
                  onClick: (cx) => {
                    if (!manualBlock) handlers.openQueueLaunch(entry, cx);
                  },
                })
                  .child(
                    div()
                      .text_size(11.5)
                      .text_color(entry.pinned ? t.foreground : t.muted)
                      .flex_none()
                      .child(`${entry.rank}.`),
                  )
                  .child(
                    v_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(2)
                      .child(
                        div()
                          .text_size(12.5)
                          .font_medium()
                          .text_color(t.foreground)
                          .truncate()
                          .child(cleanText(entry.title)),
                      )
                      .child(
                        div()
                          .text_size(11.5)
                          .text_color(
                            manualBlockAttention ? t.blocked : t.muted,
                          )
                          .truncate()
                          .child(`${shortRepo(entry.repo)} · ${statusText}`),
                      ),
                  )
                  .child(
                    h_flex()
                      .flex_none()
                      .items_center()
                      .when(showActions, (el) => el.opacity(0))
                      .child(
                        statusDot(
                          manualBlockAttention
                            ? t.blocked
                            : autoReady
                              ? t.muted
                              : t.dim,
                          statusText,
                        ),
                      ),
                  )
                  .when(showActions, (row) =>
                    row.child(
                      hoverActionsOverlay(rowBg)
                        .child(
                          actionButton(
                            t,
                            `pin-q-${entry.rank}`,
                            pendingPin
                              ? entry.pinned
                                ? "↑ #1…"
                                : "↑…"
                              : entry.pinned
                                ? "↑ #1"
                                : "↑",
                            busyCfg,
                            (cx) =>
                              handlers.togglePin(
                                entry.work_id,
                                !entry.pinned,
                                cx,
                              ),
                          ).tooltip(
                            pendingPin
                              ? msg(locale, "header.confirming")
                              : busyCfg
                                ? msg(locale, "header.configUpdating")
                                : entry.pinned
                                  ? msg(locale, "queue.unpinTip")
                                  : msg(locale, "queue.pinTip"),
                          ),
                        )
                        .child(
                          actionButton(
                            t,
                            `launch-q-${entry.rank}`,
                            msg(locale, "queue.launch"),
                            Boolean(manualBlock),
                            (cx) => handlers.openQueueLaunch(entry, cx),
                            !manualBlock,
                            manualBlock,
                          ),
                        ),
                    ),
                  );
              }),
            ),
          ),
        ),
    );
}

export function renderTicketsTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const { tickets } = vm.state;
  const triageItems = vm.triage ?? [];
  const triageFolded = ui.foldedSections?.has(TRIAGE_SECTION_ID) ?? true;
  const busyCfg = Boolean(ui.busyConfig);

  const enriched = tickets.map((ticket) => {
    const down = isSourceDown(vm.state, ticket.repo, "tracker");
    const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = isRunActive(run, vm.liveIds, !vm.hcDown);
    const pinned = vm.pinnedIds.has(ticket.work_id);
    const blockDetail = ticketLaunchBlockDetail(vm, ticket, locale);
    const blockReason = blockDetail?.reason ?? null;
    const blockAttention = Boolean(blockDetail?.attention);
    const effectivePr = effectiveTicketPr(vm.state, ticket);
    const fixReasons = prFixReasons(effectivePr, locale);
    const canFix = fixReasons.length > 0;
    const fixDetail = canFix ? fixLaunchBlockDetail(vm, ticket, locale) : null;
    const fixReason = fixDetail?.reason ?? null;
    const fixAttention = Boolean(fixDetail?.attention);
    return {
      ticket,
      effectivePr,
      down,
      run,
      lost,
      active,
      pinned,
      blockReason,
      blockAttention,
      fixReasons,
      canFix,
      fixReason,
      fixAttention,
    };
  });

  const ready = enriched.filter(
    (e) => e.ticket.state === "ready" && !e.down && !e.active,
  );
  const running = enriched.filter((e) => e.active);
  const others = enriched.filter(
    (e) => !e.active && (e.ticket.state !== "ready" || e.down),
  );

  const drawRow = ({
    ticket,
    effectivePr,
    down,
    run,
    lost,
    active,
    pinned,
    blockReason,
    blockAttention,
    fixReasons,
    canFix,
    fixReason,
    fixAttention,
  }) => {
    const rowId = `tkt-${ticket.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded =
      ui.drawer?.actionKey === `launch:${ticket.work_id}` ||
      ui.drawer?.actionKey === `fix:${ticket.work_id}`;
    const showActions = hovered || expanded;
    const prCi = effectivePr ? ciDotColor(t, effectivePr.ci) : null;
    const extraFixReasons = fixReasons.filter((reason) => reason !== "CI ✕");
    const subError = down
      ? msg(locale, "block.sourceError")
      : ticket.state === "ready" && !active && blockReason
        ? msg(locale, "queue.launchDisabled", { reason: blockReason })
        : null;
    const fixDisabledLine =
      !subError && canFix && fixReason
        ? msg(locale, "tickets.fixDisabled", { reason: fixReason })
        : null;
    const subParts = [
      shortRepo(ticket.repo),
      ticket.priority,
      pinned && !active ? "↑ #1" : null,
      effectivePr ? `PR #${effectivePr.number} · ${prCi.label}` : null,
      ...extraFixReasons,
      lost ? msg(locale, "intervention.terminalMissing") : null,
      ticket.blocked_by.length > 0
        ? msg(locale, "tickets.blockedCount", {
            count: ticket.blocked_by.length,
          })
        : null,
    ].filter(Boolean);
    const subNeedsAttention =
      down ||
      (!active &&
        (ticket.state === "blocked" ||
          canFix ||
          lost ||
          (Boolean(subError) && blockAttention)));
    const dot = down
      ? statusDot(t.blocked, msg(locale, "block.sourceError"))
      : active
        ? statusDot(
            t.muted,
            canFix
              ? msg(locale, "tickets.runningWithReason", {
                  reason: fixReasons.join(" · "),
                })
              : msg(locale, "tickets.running"),
          )
        : ticket.state === "blocked" ||
            canFix ||
            lost ||
            (Boolean(subError) && blockAttention)
          ? statusDot(
              t.blocked,
              (Boolean(subError) && blockAttention ? subError : null) ??
                (fixDisabledLine
                  ? `${fixReasons.join(" · ")} · ${fixDisabledLine}`
                  : canFix
                    ? fixReasons.join(" · ")
                    : lost
                      ? msg(locale, "intervention.terminalMissing")
                      : msg(locale, "tickets.blocked")),
            )
          : subError
            ? statusDot(t.dim, subError)
            : null;

    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
    const pendingPin = ui.busyConfig === `cfg:pin:${ticket.work_id}`;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      tooltip: canFix
        ? `${ticket.repo} · PR #${effectivePr.number} · ${fixReasons.join(" · ")}${fixReason ? ` · ${msg(locale, "tickets.fixDisabled", { reason: fixReason })}` : ""}`
        : null,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (ticket.state === "ready" && !active && !blockReason) {
          handlers.openTicketLaunch(ticket, cx);
        } else if (canFix && !fixReason) {
          handlers.openFixLaunch(ticket, cx);
        }
      },
    })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .min_w(0)
              .child(pill(t, ticket.key, t.muted, t.raised))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(active ? t.muted : t.foreground)
                  .child(cleanText(ticket.title)),
              ),
          )
          .child(
            div()
              .text_size(11.5)
              .text_color(subNeedsAttention ? t.blocked : t.muted)
              .truncate()
              .child(subError ?? subParts.join(" · ")),
          )
          .when(Boolean(fixDisabledLine), (col) =>
            col.child(
              div()
                .text_size(11)
                .text_color(fixAttention ? t.blocked : t.muted)
                .truncate()
                .child(fixDisabledLine),
            ),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .flex_none()
          .items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(
            div()
              .text_size(11)
              .text_color(t.muted)
              .child(formatAge(ticket.updated_at, ui.nowMs, locale)),
          )
          .when(Boolean(dot), (r) => r.child(dot)),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(ticket.state === "ready" && !active, (acts) =>
              acts
                .child(
                  actionButton(
                    t,
                    `pin-tkt-${ticket.work_id}`,
                    pendingPin
                      ? pinned
                        ? "↑ #1…"
                        : "↑…"
                      : pinned
                        ? "↑ #1"
                        : "↑",
                    busyCfg,
                    (cx) => handlers.togglePin(ticket.work_id, !pinned, cx),
                  ).tooltip(
                    pendingPin
                      ? msg(locale, "header.confirming")
                      : busyCfg
                        ? msg(locale, "header.configUpdating")
                        : pinned
                          ? msg(locale, "queue.unpinTip")
                          : msg(locale, "queue.pinTip"),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `launch-tkt-${ticket.work_id}`,
                    msg(locale, "queue.launch"),
                    Boolean(blockReason),
                    (cx) => handlers.openTicketLaunch(ticket, cx),
                    !blockReason,
                    blockReason,
                  ),
                ),
            )
            .when(canFix, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `fix-tkt-${ticket.work_id}`,
                  msg(locale, "tickets.fix"),
                  Boolean(fixReason),
                  (cx) => handlers.openFixLaunch(ticket, cx),
                  !fixReason,
                  fixReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(
                  actionButton(
                    t,
                    `open-tkt-${ticket.work_id}`,
                    msg(locale, "tickets.terminal"),
                    false,
                    () => handlers.focusTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `peek-tkt-${ticket.work_id}`,
                    msg(locale, "intervention.peek"),
                    false,
                    () => handlers.peekTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `close-tkt-${ticket.work_id}`,
                    msg(locale, "intervention.closeRun"),
                    false,
                    (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
                  ),
                ),
            ),
        ),
      );
  };

  const drawTriageRow = (item) => {
    const rowId = `triage-${item.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const busyAssign = ui.busyAction === `triage:assign:${item.work_id}`;
    const busyClose = ui.busyAction === `triage:close:${item.work_id}`;
    const busyThis = busyAssign || busyClose;
    const showActions = hovered || busyThis;
    const blockReason = triageActionBlockReason(item, ui.busyAction, locale);
    const rowError = ui.triageErrors?.[item.work_id] ?? null;
    const rowBg = busyThis ? t.selected : hovered ? t.hover : t.surface;
    const subParts = [
      shortRepo(item.repo),
      item.author ? `@${item.author}` : null,
      ...(item.labels ?? []).slice(0, 3),
    ].filter(Boolean);
    const excerpt = cleanText(item.body_excerpt);
    const dot = rowError ? statusDot(t.blocked, rowError.message) : null;

    return listRow(t, rowId, {
      hovered,
      expanded: busyThis,
      onHover: handlers.setHoveredRow,
      tooltip: `${item.repo} #${item.number}`,
      onClick: (cx) => handlers.openUrl(item.url, cx),
    })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .min_w(0)
              .child(pill(t, `#${item.number}`, t.muted, t.raised))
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
                .text_size(11)
                .text_color(t.muted)
                .truncate()
                .child(oneLine(excerpt, ui.compact ? 70 : 120)),
            ),
          )
          .when(Boolean(rowError), (col) =>
            col.child(
              div().text_size(11).text_color(t.blocked).child(rowError.message),
            ),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .flex_none()
          .items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(
            div()
              .text_size(11)
              .text_color(t.muted)
              .child(formatAge(item.created_at, ui.nowMs, locale)),
          )
          .when(Boolean(dot), (r) => r.child(dot)),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .child(
              actionButton(
                t,
                `triage-assign-${item.work_id}`,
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
              actionButton(
                t,
                `triage-close-${item.work_id}`,
                busyClose
                  ? msg(locale, "tickets.triageClosing")
                  : msg(locale, "tickets.triageClose"),
                Boolean(blockReason),
                (cx) => handlers.triageIssue("close", item, cx),
                false,
                blockReason,
              ).when(!blockReason, (btn) =>
                btn.tooltip(msg(locale, "tickets.triageCloseTip")),
              ),
            ),
        ),
      );
  };

  const toggleAll =
    others.length > 0
      ? div()
          .id("tkt-toggle-all")
          .px(6)
          .py(2)
          .rounded(5)
          .cursor_pointer()
          .text_size(11)
          .text_color(ui.actionableOnly ? t.dim : t.foreground)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) =>
            handlers.setActionableOnly(!ui.actionableOnly, cx),
          )
          .child(
            ui.actionableOnly
              ? msg(locale, "tickets.showAll", { count: tickets.length })
              : msg(locale, "tickets.hideOthers"),
          )
      : null;

  return v_flex()
    .gap(6)
    .child(
      v_flex()
        .child(
          sectionHeader(
            t,
            "sec-tkt-ready",
            msg(locale, "tickets.ready"),
            ready.length,
            null,
            toggleAll,
          ),
        )
        .when(ready.length === 0, (el) =>
          el.child(emptyRow(t, msg(locale, "tickets.emptyReady"))),
        )
        .when(ready.length > 0, (el) =>
          el.child(groupCard(t, ready.map(drawRow))),
        ),
    )
    .when(running.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-tkt-running",
              msg(locale, "tickets.running"),
              running.length,
              t.muted,
            ),
          )
          .child(groupCard(t, running.map(drawRow))),
      ),
    )
    .when(triageItems.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-tkt-triage",
              msg(locale, "tickets.triage"),
              triageItems.length,
              null,
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(triageFolded ? "▸" : "▾"),
              (cx) => handlers.toggleSection(TRIAGE_SECTION_ID, cx),
            ),
          )
          .when(!triageFolded, (sec) =>
            sec.child(groupCard(t, triageItems.map(drawTriageRow))),
          ),
      ),
    )
    .when(!ui.actionableOnly && others.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-tkt-others",
              msg(locale, "tickets.others"),
              others.length,
              null,
            ),
          )
          .child(groupCard(t, others.map(drawRow))),
      ),
    );
}

export function renderPrsTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const { reviews, capacity } = vm.state;
  const myPullRequests = vm.state.my_pull_requests ?? [];
  const autoMergedPullRequests = vm.state.auto_merged_pull_requests ?? [];

  const enrichedMyPrs = myPullRequests.map((pr) => {
    const down = isSourceDown(vm.state, pr.repo, "forge");
    const linkedTicket = findLinkedTicketForPr(vm.state, pr.work_id);
    const activeRun = findActiveRun(
      vm,
      [pr.work_id, linkedTicket?.work_id],
      pr.run_id ?? linkedTicket?.run_id ?? null,
    );
    const directRun =
      (pr.run_id ? vm.runs.get(pr.run_id) : null) ??
      (linkedTicket?.run_id ? vm.runs.get(linkedTicket.run_id) : null);
    const run = activeRun ?? directRun;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = Boolean(activeRun);
    const reasons = prFixReasons(pr, locale);
    const fixable = isPrFixable(pr);
    const blockDetail = fixable
      ? myPrFixLaunchBlockDetail(vm, pr, locale)
      : null;
    const blockReason = blockDetail?.reason ?? null;
    const blockAttention = Boolean(blockDetail?.attention);
    return {
      pr,
      down,
      run,
      lost,
      active,
      reasons,
      fixable,
      blockReason,
      blockAttention,
    };
  });

  const enrichedReviews = reviews.map((review) => {
    const down = isSourceDown(vm.state, review.repo, "forge");
    const repoCap = capacity?.repos?.[review.repo];
    const activeRun = findActiveRun(vm, [review.work_id], review.run_id);
    const directRun = review.run_id ? vm.runs.get(review.run_id) : null;
    const run = activeRun ?? directRun;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = Boolean(activeRun);
    const blockDetail = reviewLaunchBlockDetail(vm, review, locale);
    const blockReason = blockDetail?.reason ?? null;
    const blockAttention = Boolean(blockDetail?.attention);
    const actionable = isReviewActionable(review);
    return {
      review,
      down,
      repoCap,
      run,
      lost,
      active,
      blockReason,
      blockAttention,
      actionable,
    };
  });

  const toFix = enrichedMyPrs.filter((e) => e.fixable);
  const runningMyPrs = enrichedMyPrs.filter((e) => !e.fixable && e.active);
  const otherMyPrs = enrichedMyPrs.filter((e) => !e.fixable && !e.active);

  const todo = enrichedReviews.filter(
    (e) => e.actionable && !e.down && !e.active,
  );
  const runningReviews = enrichedReviews.filter((e) => e.active);
  const otherReviews = enrichedReviews.filter(
    (e) => !e.active && (!e.actionable || e.down),
  );

  const drawMyPrRow = ({
    pr,
    down,
    run,
    lost,
    active,
    reasons,
    fixable,
    blockReason,
    blockAttention,
  }) => {
    const rowId = `fix-pr-${pr.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `fix:${pr.work_id}`;
    const showActions = hovered || expanded;
    const ci = ciDotColor(t, pr.ci);
    const reasonSummary = reasons.join(" · ");
    const reviewDecision = pr.review_decision ?? pr.review;
    const subText = fixable
      ? [
          shortRepo(pr.repo),
          reasonSummary,
          pr.is_draft ? msg(locale, "prs.draft") : null,
          lost ? msg(locale, "intervention.terminalMissing") : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : [
          shortRepo(pr.repo),
          shortSha(pr.head_sha),
          pr.is_draft ? msg(locale, "prs.draft") : null,
          ci.label,
          reviewDecision === "approved" ? msg(locale, "prs.approved") : null,
          lost ? msg(locale, "intervention.terminalMissing") : null,
          down ? msg(locale, "block.sourceError") : null,
        ]
          .filter(Boolean)
          .join(" · ");
    const fixDisabledLine =
      fixable && blockReason
        ? msg(locale, "tickets.fixDisabled", { reason: blockReason })
        : null;
    const dot = down
      ? statusDot(t.blocked, msg(locale, "block.sourceError"))
      : active
        ? statusDot(
            t.muted,
            fixable
              ? msg(locale, "tickets.runningWithReason", {
                  reason: reasonSummary,
                })
              : msg(locale, "tickets.running"),
          )
        : fixable
          ? statusDot(
              t.blocked,
              blockReason ? `${reasonSummary} · ${blockReason}` : reasonSummary,
            )
          : lost
            ? statusDot(t.blocked, msg(locale, "intervention.terminalMissing"))
            : statusDot(ci.color, ci.label);
    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
    const tooltip = fixable
      ? `${pr.repo} #${pr.number} (${shortSha(pr.head_sha)}) · ${reasonSummary}${blockReason ? ` · ${msg(locale, "tickets.fixDisabled", { reason: blockReason })}` : ""}`
      : `${pr.repo} #${pr.number} (${shortSha(pr.head_sha)})`;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      tooltip,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (fixable && !blockReason) {
          handlers.openPrFixLaunch(pr, cx);
        }
      },
    })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .min_w(0)
              .child(pill(t, `#${pr.number}`, t.muted, t.raised))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(active ? t.muted : t.foreground)
                  .child(cleanText(pr.title)),
              ),
          )
          .child(
            div()
              .text_size(11.5)
              .text_color(
                down || (!active && (fixable || lost)) ? t.blocked : t.muted,
              )
              .truncate()
              .child(subText),
          )
          .when(Boolean(fixDisabledLine), (col) =>
            col.child(
              div()
                .text_size(11)
                .text_color(blockAttention ? t.blocked : t.muted)
                .truncate()
                .child(fixDisabledLine),
            ),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .flex_none()
          .items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(
            div()
              .text_size(11)
              .text_color(t.muted)
              .child(formatAge(pr.updated_at, ui.nowMs, locale)),
          )
          .child(dot),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(fixable, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `launch-fix-pr-${pr.work_id}`,
                  msg(locale, "tickets.fix"),
                  Boolean(blockReason),
                  (cx) => handlers.openPrFixLaunch(pr, cx),
                  !blockReason,
                  blockReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(
                  actionButton(
                    t,
                    `open-fix-pr-${pr.work_id}`,
                    msg(locale, "tickets.terminal"),
                    false,
                    () => handlers.focusTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `peek-fix-pr-${pr.work_id}`,
                    msg(locale, "intervention.peek"),
                    false,
                    () => handlers.peekTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `close-fix-pr-${pr.work_id}`,
                    msg(locale, "intervention.closeRun"),
                    false,
                    (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
                  ),
                ),
            ),
        ),
      );
  };

  const drawReviewRow = ({
    review,
    down,
    repoCap,
    run,
    lost,
    active,
    blockReason,
    blockAttention,
    actionable,
  }) => {
    const rowId = `pr-${review.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `launch:${review.work_id}`;
    const showActions = hovered || expanded;
    const ci = ciDotColor(t, review.ci);
    const verdict = verdictText(t, review.verdict, review.head_sha, locale);
    const subError = down
      ? msg(locale, "block.sourceError")
      : actionable && !active && blockReason
        ? msg(locale, "prs.reviewDisabled", { reason: blockReason })
        : null;
    const subParts = [
      shortRepo(review.repo),
      review.author,
      shortSha(review.head_sha),
      review.is_draft ? msg(locale, "prs.draft") : null,
      repoCap?.public ? msg(locale, "common.public") : null,
      verdict ? verdict.label : null,
      lost ? msg(locale, "intervention.terminalMissing") : null,
    ].filter(Boolean);
    const dot = down
      ? statusDot(t.blocked, msg(locale, "block.sourceError"))
      : active
        ? statusDot(t.muted, msg(locale, "tickets.running"))
        : lost
          ? statusDot(t.blocked, msg(locale, "intervention.terminalMissing"))
          : review.ci === "fail" ||
              actionable ||
              (Boolean(subError) && blockAttention)
            ? statusDot(
                t.blocked,
                subError ??
                  (actionable ? msg(locale, "prs.toReview") : ci.label),
              )
            : statusDot(ci.color, ci.label);
    const subColor = down
      ? t.blocked
      : active
        ? t.muted
        : lost || (Boolean(subError) && blockAttention)
          ? t.blocked
          : subError
            ? t.muted
            : actionable && verdict
              ? verdict.color
              : t.muted;

    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (actionable && !active && !blockReason) {
          handlers.openReviewLaunch(review, cx);
        }
      },
    })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .min_w(0)
              .child(pill(t, `#${review.number}`, t.muted, t.raised))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(active ? t.muted : t.foreground)
                  .child(cleanText(review.title)),
              ),
          )
          .child(
            div()
              .text_size(11.5)
              .text_color(subColor)
              .truncate()
              .child(subError ?? subParts.join(" · ")),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .flex_none()
          .items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(
            div()
              .text_size(11)
              .text_color(t.muted)
              .child(formatAge(review.updated_at, ui.nowMs, locale)),
          )
          .child(dot),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(actionable && !active, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `launch-pr-${review.work_id}`,
                  msg(locale, "prs.review"),
                  Boolean(blockReason),
                  (cx) => handlers.openReviewLaunch(review, cx),
                  !blockReason,
                  blockReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(
                  actionButton(
                    t,
                    `open-pr-${review.work_id}`,
                    msg(locale, "tickets.terminal"),
                    false,
                    () => handlers.focusTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `peek-pr-${review.work_id}`,
                    msg(locale, "intervention.peek"),
                    false,
                    () => handlers.peekTerminal(run.terminal_id),
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `close-pr-${review.work_id}`,
                    msg(locale, "intervention.closeRun"),
                    false,
                    (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
                  ),
                ),
            ),
        ),
      );
  };

  const drawAutoMergedRow = (pr) => {
    const rowId = `auto-merged-pr-${pr.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const rowBg = hovered ? t.hover : t.surface;
    const autoMergedLabel = msg(locale, "prs.autoMerged");
    const tooltip = `${pr.repo} #${pr.number} · ${autoMergedLabel} · ${pr.url}`;
    return listRow(t, rowId, {
      hovered,
      expanded: false,
      onHover: handlers.setHoveredRow,
      tooltip,
      onClick: (cx) => handlers.openUrl(pr.url, cx),
    })
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(3)
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .min_w(0)
              .child(pill(t, `#${pr.number}`, t.muted, t.raised))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .truncate()
                  .text_size(12.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(cleanText(pr.title)),
              ),
          )
          .child(
            div()
              .text_size(11.5)
              .text_color(t.muted)
              .truncate()
              .child(`${shortRepo(pr.repo)} · ${autoMergedLabel}`),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .flex_none()
          .items_center()
          .when(hovered, (el) => el.opacity(0))
          .child(
            div()
              .text_size(11)
              .text_color(t.muted)
              .child(formatAge(pr.merged_at, ui.nowMs, locale)),
          )
          .child(statusDot(t.muted, autoMergedLabel)),
      )
      .when(hovered, (row) =>
        row.child(
          hoverActionsOverlay(rowBg).child(
            actionButton(
              t,
              `open-url-auto-merged-${pr.work_id}`,
              msg(locale, "common.open"),
              false,
              (cx) => handlers.openUrl(pr.url, cx),
              true,
              pr.url,
            ),
          ),
        ),
      );
  };

  const runningRows = [
    ...runningMyPrs.map(drawMyPrRow),
    ...runningReviews.map(drawReviewRow),
  ];
  const otherRows = [
    ...otherMyPrs.map(drawMyPrRow),
    ...otherReviews.map(drawReviewRow),
  ];
  const totalPrCount = reviews.length + myPullRequests.length;

  const toggleAll =
    otherRows.length > 0
      ? div()
          .id("pr-toggle-all")
          .px(6)
          .py(2)
          .rounded(5)
          .cursor_pointer()
          .text_size(11)
          .text_color(ui.actionableOnly ? t.dim : t.foreground)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) =>
            handlers.setActionableOnly(!ui.actionableOnly, cx),
          )
          .child(
            ui.actionableOnly
              ? msg(locale, "tickets.showAll", { count: totalPrCount })
              : msg(locale, "tickets.hideOthers"),
          )
      : null;

  const toFixNeedsAttention = toFix.some((e) => !e.active || e.down || e.lost);

  return v_flex()
    .gap(6)
    .when(toFix.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-pr-fix",
              msg(locale, "prs.toFix"),
              toFix.length,
              toFixNeedsAttention ? t.blocked : t.muted,
              toggleAll,
            ),
          )
          .child(groupCard(t, toFix.map(drawMyPrRow))),
      ),
    )
    .child(
      v_flex()
        .child(
          sectionHeader(
            t,
            "sec-pr-todo",
            msg(locale, "prs.toReview"),
            todo.length,
            null,
            toFix.length === 0 ? toggleAll : null,
          ),
        )
        .when(todo.length === 0, (el) =>
          el.child(emptyRow(t, msg(locale, "prs.emptyToReview"))),
        )
        .when(todo.length > 0, (el) =>
          el.child(groupCard(t, todo.map(drawReviewRow))),
        ),
    )
    .when(runningRows.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-pr-running",
              msg(locale, "tickets.running"),
              runningRows.length,
              t.muted,
            ),
          )
          .child(groupCard(t, runningRows)),
      ),
    )
    .when(autoMergedPullRequests.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-pr-auto-merged",
              msg(locale, "prs.autoMergedSection"),
              autoMergedPullRequests.length,
              t.muted,
            ),
          )
          .child(groupCard(t, autoMergedPullRequests.map(drawAutoMergedRow))),
      ),
    )
    .when(!ui.actionableOnly && otherRows.length > 0, (el) =>
      el.child(
        v_flex()
          .child(
            sectionHeader(
              t,
              "sec-pr-others",
              msg(locale, "tickets.others"),
              otherRows.length,
              null,
            ),
          )
          .child(groupCard(t, otherRows)),
      ),
    );
}

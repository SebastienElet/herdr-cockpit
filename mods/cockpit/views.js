import { div, svg } from "gpui-kit";
import {
  Button,
  Collapsible,
  Input,
  Link,
  Textarea,
  h_flex,
  v_flex,
} from "gpui-base";
import { DEFAULT_LOCALE, msg } from "./i18n.js";
import {
  SOURCE_ICONS,
  TEMPLATES,
  TRIAGE_VISIBLE_LIMIT,
  arbitrateBlockDetail,
  buildTriageGithubUrl,
  cleanText,
  formatAge,
  formatUndoBannerMessage,
  launchConfirmLabel,
  oneLine,
  promptPreviewFallbackLabel,
  selectVisibleTriageItems,
  shortRepo,
  templateDisplayName,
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
    .text_size(11.5)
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
    .text_size(11.5)
    .font_medium()
    .text_color(textColor)
    .bg(bg)
    .child(label);
}

function drawerBox(t, id) {
  return v_flex().id(id).p(10).gap(8).rounded(7).bg(t.popover);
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
  let el = Button.new(id)
    .h(24)
    .px(8)
    .rounded(5)
    .flex()
    .items_center()
    .justify_center()
    .flex_none()
    .text_size(11.5);
  if (disabled) {
    el = el.disabled(true).text_color(t.dim).opacity(0.45);
    if (disabledReason) el = el.tooltip(disabledReason);
  } else if (primary) {
    el = el
      .font_medium()
      .text_color(t.foreground)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover));
  } else {
    el = el
      .text_color(t.muted)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground));
  }
  if (!disabled && onClick) {
    el = el.on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
  }
  return el.child(label);
}

export function discreetLink(
  t,
  id,
  label,
  disabled,
  onClick,
  disabledReason = null,
) {
  let el = Button.new(id)
    .h(24)
    .px(6)
    .rounded(5)
    .flex()
    .items_center()
    .justify_center()
    .flex_none()
    .text_size(11.5)
    .text_color(t.dim);
  if (disabled) {
    el = el.disabled(true).opacity(0.45);
    if (disabledReason) el = el.tooltip(disabledReason);
  } else {
    el = el
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      });
  }
  return el.child(label);
}

function renderTriageRow(t, prefix, item, ui, handlers, locale) {
  const rowId = `${prefix}-triage-${item.work_id}`;
  const hovered = ui?.hoveredRow === rowId;
  const busyAssign = ui?.busyAction === `triage:assign:${item.work_id}`;
  const busyClose = ui?.busyAction === `triage:close:${item.work_id}`;
  const busyThis = busyAssign || busyClose;
  const blockReason = triageActionBlockReason(item, ui?.busyAction, locale);
  const rowError = ui?.triageErrors?.[item.work_id] ?? null;
  const canOpenUrl =
    typeof item.url === "string" && item.url.startsWith("https://");
  const nowMs = typeof ui?.nowMs === "number" ? ui.nowMs : Date.now();
  const ageLabel = item.created_at
    ? formatAge(item.created_at, nowMs, locale)
    : null;
  const subtitle = [shortRepo(item.repo), ageLabel].filter(Boolean).join(" · ");
  const titleLine = `#${item.number} · ${cleanText(item.title)}`;

  return h_flex()
    .id(rowId)
    .px(10)
    .py(8)
    .gap(8)
    .rounded(7)
    .items_center()
    .when(busyThis, (el) => el.bg(t.selected))
    .when(!busyThis && hovered, (el) => el.bg(t.hover))
    .when(!busyThis, (el) => el.hover((s) => s.bg(t.hover)))
    .when(canOpenUrl, (el) => el.cursor_pointer())
    .on_hover((on, cx) => handlers.setHoveredRow?.(rowId, on, cx))
    .when(canOpenUrl, (el) =>
      el.on_click((_e, cx) => handlers.openUrl(item.url, cx)),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(
          div()
            .truncate()
            .text_size(12.5)
            .font_medium()
            .text_color(t.foreground)
            .child(titleLine),
        )
        .child(
          div().text_size(11.5).text_color(t.muted).truncate().child(subtitle),
        )
        .when(Boolean(rowError), (col) =>
          col.child(
            div()
              .id(`${prefix}-triage-error-${item.work_id}`)
              .text_size(11.5)
              .text_color(t.blocked)
              .truncate()
              .child(rowError.message),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(2)
        .flex_none()
        .items_center()
        .child(
          actionButton(
            t,
            `${prefix}-triage-assign-${item.work_id}`,
            busyAssign
              ? msg(locale, "tickets.triageAssigning")
              : msg(locale, "tickets.triageAssign"),
            Boolean(blockReason),
            (cx) => handlers.triageIssue("assign", item, cx),
            false,
            blockReason,
          ).when(!blockReason, (btn) =>
            btn.tooltip(msg(locale, "tickets.triageAssignTip")),
          ),
        )
        .child(
          actionButton(
            t,
            `${prefix}-triage-close-${item.work_id}`,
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
    );
}

export function renderTriageSection(
  t,
  { handlers, headerId, items, locale, prefix, sectionId, toggleId, ui },
) {
  const rawQuery =
    typeof ui?.triageSearchQuery === "string"
      ? ui.triageSearchQuery
      : (ui?.triageSearchInput?.value?.() ?? "");
  const selection = selectVisibleTriageItems(
    items,
    rawQuery,
    TRIAGE_VISIBLE_LIMIT,
  );
  if (selection.totalCount === 0) return null;

  const folded = ui?.foldedSections ? ui.foldedSections.has(toggleId) : true;
  const isOpen = !folded;
  const githubUrl = buildTriageGithubUrl(items);
  const headerLabel = `${msg(locale, "tickets.triage")} · ${selection.totalCount}`;
  const hasQuery = rawQuery.trim().length > 0;
  const searchFocused = Boolean(ui?.triageSearchFocused);
  const githubLinkLabel =
    selection.totalCount === 1
      ? msg(locale, "tickets.triageViewOneOnGitHub")
      : msg(locale, "tickets.triageViewAllOnGitHub", {
          count: selection.totalCount,
        });

  const searchBar = h_flex()
    .id(`${prefix}-triage-search`)
    .h(28)
    .px(8)
    .gap(6)
    .items_center()
    .rounded(6)
    .bg(t.background)
    .border_1()
    .border_color(searchFocused ? t.muted : t.border)
    .cursor_text()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      svg("mods/workspace-chrome/search.svg")
        .size(12)
        .flex_none()
        .text_color(t.muted),
    )
    .when(Boolean(ui?.triageSearchInput), (bar) =>
      bar.child(
        div()
          .flex_1()
          .min_w(0)
          .h_full()
          .flex()
          .items_center()
          .child(
            Input.new(ui.triageSearchInput)
              .h_full()
              .text_size(12)
              .text_color(t.foreground),
          ),
      ),
    )
    .when(hasQuery && Boolean(handlers?.clearTriageSearch), (bar) =>
      bar.child(
        Button.new(`${prefix}-triage-search-clear`)
          .size(18)
          .flex()
          .items_center()
          .justify_center()
          .rounded(4)
          .flex_none()
          .cursor_pointer()
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(msg(locale, "sidebar.clearSearch"))
          .accessibility_label(msg(locale, "sidebar.clearSearch"))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            handlers.clearTriageSearch(cx);
          })
          .child(svg("mods/workspace-chrome/x.svg").size(10)),
      ),
    );

  return Collapsible.new()
    .id(sectionId)
    .flex()
    .flex_col()
    .open(isOpen)
    .child(
      h_flex()
        .id(headerId)
        .px(2)
        .pt(8)
        .pb(4)
        .gap(6)
        .flex_none()
        .items_center()
        .text_size(11.5)
        .font_medium()
        .cursor_pointer()
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => handlers.toggleSection(toggleId, cx))
        .child(div().flex_1().min_w(0).truncate().child(headerLabel))
        .child(
          svg(
            isOpen
              ? "mods/workspace-chrome/chevron-down.svg"
              : "mods/workspace-chrome/chevron-right.svg",
          )
            .size(12)
            .flex_none()
            .text_color(t.dim),
        ),
    )
    .when(isOpen, (section) =>
      section.content(
        v_flex()
          .id(`${prefix}-triage-content`)
          .pt(4)
          .gap(6)
          .child(searchBar)
          .when(selection.items.length === 0, (body) =>
            body.child(
              div()
                .id(`${prefix}-triage-empty`)
                .px(6)
                .py(6)
                .text_size(11.5)
                .text_color(t.muted)
                .child(msg(locale, "tickets.triageSearchEmpty")),
            ),
          )
          .when(selection.items.length > 0, (body) =>
            body.child(
              v_flex()
                .id(`${prefix}-triage-list`)
                .gap(2)
                .children(
                  selection.items.map((item) =>
                    renderTriageRow(t, prefix, item, ui, handlers, locale),
                  ),
                ),
            ),
          )
          .when(Boolean(githubUrl), (body) =>
            body.child(
              h_flex()
                .px(10)
                .pt(2)
                .items_center()
                .child(
                  Link.new(`${prefix}-triage-github-link`)
                    .href(githubUrl)
                    .text_size(11.5)
                    .text_color(t.muted)
                    .cursor_pointer()
                    .hover((s) => s.text_color(t.foreground))
                    .child(githubLinkLabel),
                ),
            ),
          ),
      ),
    );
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

function drawerTypeLabel(drawer, locale) {
  if (typeof drawer?.typeLabel === "string" && drawer.typeLabel.length > 0) {
    return drawer.typeLabel;
  }
  if (drawer?.kind === "review") return msg(locale, "launch.type.review");
  if (drawer?.kind === "fix") return msg(locale, "launch.type.fix");
  return msg(locale, "launch.type.ticket");
}

export function renderLaunchDrawer(t, drawer, ui, handlers) {
  if (!drawer) return null;
  const locale = ui?.locale ?? DEFAULT_LOCALE;
  const blocked = Boolean(drawer.blockReason);
  const busy = ui.busyAction === drawer.actionKey;
  const promptExpanded = Boolean(drawer.promptExpanded);
  const isFallback = drawer.previewStatus === "fallback";
  const isLoadingPreview = drawer.previewStatus === "loading";
  const metaParts = [
    shortRepo(drawer.repo),
    drawerTypeLabel(drawer, locale),
    drawer.modeLabel || null,
  ].filter(Boolean);
  const branchText =
    typeof drawer.branch === "string" && drawer.branch.length > 0
      ? drawer.branch
      : null;
  return drawerBox(t, "launch-drawer")
    .child(
      v_flex()
        .gap(2)
        .child(
          div()
            .text_size(12.5)
            .font_medium()
            .text_color(t.foreground)
            .child(cleanText(drawer.title)),
        )
        .child(
          div()
            .text_size(11.5)
            .text_color(t.muted)
            .truncate()
            .child(metaParts.join(" · ")),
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
    .when(Boolean(branchText), (el) =>
      el.child(
        h_flex()
          .id("drawer-branch")
          .gap(6)
          .items_center()
          .child(
            div()
              .text_size(11)
              .text_color(t.dim)
              .flex_none()
              .child(msg(locale, "launch.branch")),
          )
          .child(
            div()
              .text_size(11.5)
              .text_color(t.muted)
              .truncate()
              .child(branchText),
          ),
      ),
    )
    .child(
      v_flex()
        .p(9)
        .gap(6)
        .rounded(6)
        .bg(t.background)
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
              discreetLink(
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
              .text_size(11.5)
              .text_color(t.blocked)
              .child(promptPreviewFallbackLabel(locale)),
          ),
        )
        .when(promptExpanded, (box) =>
          box
            .child(
              div()
                .text_size(11.5)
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
            "drawer-cancel",
            msg(locale, "common.cancel"),
            busy,
            (cx) => handlers.closeDrawer(cx),
          ),
        )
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

export function renderProposalBlock(t, proposal, locale) {
  const sources = (proposal.sources ?? [])
    .filter((src) => src?.label && src?.date)
    .map((src) => `${src.label} (${src.date})`)
    .join(" · ");
  return v_flex()
    .p(9)
    .gap(4)
    .rounded(6)
    .bg(t.background)
    .child(
      h_flex()
        .gap(6)
        .flex_wrap()
        .items_center()
        .child(
          div()
            .text_size(11.5)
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
            div().text_size(11.5).text_color(t.dim).child(cleanText(sources)),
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

export function renderProductConfirmDrawer(
  t,
  item,
  confirm,
  ui,
  handlers,
  busy,
) {
  const locale = ui?.locale ?? DEFAULT_LOCALE;
  const product = item.product;
  const noteEmpty = ui.replyDraft.trim().length === 0;
  return drawerBox(t, `prod-drawer-${item.fingerprint}`)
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

export function renderArbitratorDrawer(t, vm, ui, handlers) {
  if (!ui.arbitrateDrawerOpen) return null;
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const repo = ui.arbitrateRepo;
  const blockDetail = arbitrateBlockDetail(vm, repo, locale);
  const blockReason = blockDetail?.reason ?? null;
  const blockAttention = Boolean(blockDetail?.attention);
  const busy = ui.busyAction === "arbitrate";
  return drawerBox(t, "arbitrator-bar")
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

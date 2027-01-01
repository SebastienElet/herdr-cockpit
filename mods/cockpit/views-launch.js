import { DEFAULT_LOCALE, msg } from "./i18n.js";
import {
  LAUNCH_TRIAGE_SECTION_ID,
  buildLaunchTabModel,
} from "./launch-model.js";
import { cleanText, shortRepo, triageActionBlockReason } from "./model.js";
import { actionButton } from "./views.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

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

function groupCard(t, id, children) {
  return v_flex()
    .id(id)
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

function sectionHeader(t, id, label, count, right = null, onClick = null) {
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
  el = el.child(div().text_color(t.muted).child(label));
  if (count !== null && count !== undefined) {
    el = el.child(div().text_color(t.dim).child(String(count)));
  }
  el = el.child(div().flex_1());
  if (right) el = el.child(right);
  return el;
}

function renderCapacityBanner(t, banner) {
  return h_flex()
    .id("launch-capacity-banner")
    .px(10)
    .py(7)
    .gap(8)
    .rounded(8)
    .items_center()
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .text_size(11.5)
        .text_color(t.muted)
        .child(banner.text),
    );
}

function renderOverflowMenu(t, item, ui, handlers, locale) {
  const busyCfg = Boolean(ui.busyConfig);
  const pendingPin = ui.busyConfig === `cfg:pin:${item.workId}`;
  const canOpenUrl =
    typeof item.url === "string" && item.url.startsWith("https://");
  const pinLabel = pendingPin
    ? msg(locale, "header.confirming")
    : item.pinned
      ? msg(locale, "queue.unpinTip")
      : msg(locale, "queue.pinTip");

  return h_flex()
    .id(`launch-menu-${item.workId}`)
    .role("menu")
    .px(12)
    .py(6)
    .gap(6)
    .items_center()
    .justify_end()
    .bg(t.popover)
    .border_t_1()
    .border_color(t.border)
    .child(
      actionButton(
        t,
        `launch-menu-pin-${item.workId}`,
        pinLabel,
        busyCfg,
        (cx) => {
          handlers.toggleLaunchMenu(null, cx);
          handlers.togglePin(item.workId, !item.pinned, cx);
        },
        false,
        busyCfg ? msg(locale, "header.configUpdating") : null,
      ).role("menu_item"),
    )
    .when(canOpenUrl, (menu) =>
      menu.child(
        actionButton(
          t,
          `launch-menu-open-${item.workId}`,
          msg(locale, "common.open"),
          false,
          (cx) => {
            handlers.toggleLaunchMenu(null, cx);
            handlers.openUrl(item.url, cx);
          },
          false,
          item.url,
        ).role("menu_item"),
      ),
    );
}

function renderLaunchRow(t, item, ui, handlers, locale) {
  const hovered = ui.hoveredRow === item.id;
  const expanded = ui.drawer?.actionKey === item.actionKey;
  const menuOpen = ui.openLaunchMenuId === item.id;
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
  const launchDisabled = Boolean(item.blockReason);
  const canOpenRow = !launchDisabled;

  const mainRow = h_flex()
    .id(item.id)
    .px(12)
    .py(9)
    .gap(10)
    .items_center()
    .bg(rowBg)
    .when(canOpenRow, (el) => el.cursor_pointer())
    .on_hover((on, cx) => handlers.setHoveredRow(item.id, on, cx))
    .when(canOpenRow, (el) =>
      el.on_click((_e, cx) => handlers.openLaunchItem(item, cx)),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .min_w(0)
            .child(pill(t, item.key, t.muted, t.raised))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12.5)
                .font_medium()
                .text_color(t.foreground)
                .child(item.title),
            )
            .when(item.pinned, (row) =>
              row.child(pill(t, "↑ #1", t.muted, t.raised)),
            ),
        )
        .child(
          div()
            .id(`launch-subtitle-${item.workId}`)
            .text_size(11.5)
            .text_color(t.muted)
            .truncate()
            .when(Boolean(item.statusTooltip), (el) =>
              el.tooltip(item.statusTooltip),
            )
            .child(item.subtitle),
        )
        .when(Boolean(item.rowError), (col) =>
          col.child(
            div()
              .id(`launch-row-error-${item.workId}`)
              .text_size(11)
              .text_color(t.blocked)
              .truncate()
              .child(item.rowError),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_none()
        .items_center()
        .child(
          actionButton(
            t,
            `launch-btn-${item.workId}`,
            msg(locale, "launch.launch"),
            launchDisabled,
            (cx) => handlers.openLaunchItem(item, cx),
            !launchDisabled,
            item.blockReason,
          ),
        )
        .child(
          div()
            .id(`launch-menu-btn-${item.workId}`)
            .role("button")
            .h(24)
            .px(6)
            .rounded(5)
            .flex()
            .items_center()
            .justify_center()
            .flex_none()
            .border_1()
            .border_color(menuOpen ? t.input : t.border)
            .bg(menuOpen ? t.selected : t.surface)
            .text_size(12)
            .text_color(menuOpen ? t.foreground : t.muted)
            .cursor_pointer()
            .hover((s) =>
              s.bg(t.raised).border_color(t.input).text_color(t.foreground),
            )
            .tooltip(msg(locale, "launch.moreActions"))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              handlers.toggleLaunchMenu(item.id, cx);
            })
            .child("…"),
        ),
    );

  return v_flex()
    .child(mainRow)
    .when(menuOpen, (el) =>
      el.child(renderOverflowMenu(t, item, ui, handlers, locale)),
    );
}

function renderTriageRow(t, item, ui, handlers, locale) {
  const rowId = `launch-triage-${item.work_id}`;
  const hovered = ui.hoveredRow === rowId;
  const rowBg = hovered ? t.hover : t.surface;
  const busyAssign = ui.busyAction === `triage:assign:${item.work_id}`;
  const busyClose = ui.busyAction === `triage:close:${item.work_id}`;
  const blockReason = triageActionBlockReason(item, ui.busyAction, locale);
  const rowError = ui.triageErrors?.[item.work_id] ?? null;
  const canOpenUrl =
    typeof item.url === "string" && item.url.startsWith("https://");
  const subtitle = `${shortRepo(item.repo)} · ${msg(locale, "launch.unassigned")}`;

  return h_flex()
    .id(rowId)
    .px(12)
    .py(9)
    .gap(10)
    .items_center()
    .bg(rowBg)
    .when(canOpenUrl, (el) => el.cursor_pointer())
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .when(canOpenUrl, (el) =>
      el.on_click((_e, cx) => handlers.openUrl(item.url, cx)),
    )
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(3)
        .child(
          h_flex()
            .gap(6)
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
          div().text_size(11.5).text_color(t.muted).truncate().child(subtitle),
        )
        .when(Boolean(rowError), (col) =>
          col.child(
            div()
              .id(`launch-triage-error-${item.work_id}`)
              .text_size(11)
              .text_color(t.blocked)
              .child(rowError.message),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_none()
        .items_center()
        .child(
          actionButton(
            t,
            `launch-triage-assign-${item.work_id}`,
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
            `launch-triage-close-${item.work_id}`,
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

export function renderLaunchTab(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const model = buildLaunchTabModel(vm, locale, ui?.busyConfig ?? null);
  const triageFolded =
    ui.foldedSections?.has(LAUNCH_TRIAGE_SECTION_ID) ?? false;

  return v_flex()
    .id("launch-tab")
    .gap(8)
    .when(Boolean(model.capacityBanner), (el) =>
      el.child(renderCapacityBanner(t, model.capacityBanner)),
    )
    .when(model.items.length === 0, (el) =>
      el.child(
        div()
          .id("launch-empty")
          .px(10)
          .py(12)
          .text_size(12)
          .text_color(t.muted)
          .child(msg(locale, "launch.empty")),
      ),
    )
    .when(model.items.length > 0, (el) =>
      el.child(
        groupCard(
          t,
          "launch-items-list",
          model.items.map((item) =>
            renderLaunchRow(t, item, ui, handlers, locale),
          ),
        ),
      ),
    )
    .when(model.triage.length > 0, (el) =>
      el.child(
        v_flex()
          .id("launch-triage-section")
          .child(
            sectionHeader(
              t,
              "sec-launch-triage",
              msg(locale, "tickets.triage"),
              model.triage.length,
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(triageFolded ? "▸" : "▾"),
              (cx) => handlers.toggleSection(LAUNCH_TRIAGE_SECTION_ID, cx),
            ),
          )
          .when(!triageFolded, (sec) =>
            sec.child(
              groupCard(
                t,
                "launch-triage-list",
                model.triage.map((item) =>
                  renderTriageRow(t, item, ui, handlers, locale),
                ),
              ),
            ),
          ),
      ),
    );
}

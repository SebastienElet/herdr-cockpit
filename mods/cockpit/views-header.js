import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { iconFor } from "./views.js";

function toneColor(t, tone) {
  if (tone === "blocked") return t.blocked;
  if (tone === "dim") return t.dim;
  return t.muted;
}

function renderCapacity(t, capacity, compact, handlers) {
  const color = toneColor(t, capacity.tone);
  let el = div()
    .id("header-capacity")
    .px(compact ? 4 : 5)
    .py(2)
    .rounded(5)
    .flex_none()
    .text_size(11)
    .text_color(color)
    .when(capacity.atCap, (node) => node.font_medium())
    .tooltip(capacity.tooltip)
    .child(capacity.label);
  if (capacity.clickable) {
    el = el
      .role("button")
      .cursor_pointer()
      .hover((s) =>
        s.bg(t.hover).text_color(capacity.atCap ? t.blocked : t.foreground),
      )
      .on_click((_e, cx) => handlers.openSecondary("settings", cx));
  }
  return el;
}

function renderAutoToggle(t, auto, compact, handlers) {
  const color = toneColor(t, auto.tone);
  const dotColor = toneColor(t, auto.dotTone);
  return h_flex()
    .id("header-toggle-pause")
    .role("button")
    .px(compact ? 5 : 6)
    .py(2)
    .gap(compact ? 4 : 5)
    .rounded(5)
    .flex_none()
    .items_center()
    .text_size(11)
    .text_color(color)
    .when(auto.busy, (el) => el.opacity(0.55).tooltip(auto.tooltip))
    .when(!auto.busy, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(auto.tooltip)
        .on_click((_e, cx) => handlers.togglePause(auto.nextPaused, cx)),
    )
    .child(div().size(5).rounded(3).flex_none().bg(dotColor))
    .child(auto.label);
}

function renderSecondaryAction(t, action, compact, handlers) {
  if (action.kind === "icon") {
    const buttonSize = compact ? 22 : 24;
    return div()
      .id(`header-secondary-${action.id}`)
      .role("button")
      .size(buttonSize)
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .flex_none()
      .cursor_pointer()
      .tooltip(action.tooltip)
      .when(action.active, (el) => el.bg(t.selected))
      .when(!action.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => handlers.toggleSecondary(action.id, cx))
      .child(
        iconFor(
          t,
          action.icon ?? "settings",
          action.active ? t.foreground : t.dim,
          13,
        ),
      );
  }
  return div()
    .id(`header-secondary-${action.id}`)
    .role("button")
    .px(compact ? 5 : 7)
    .py(2)
    .rounded(5)
    .min_w(0)
    .truncate()
    .cursor_pointer()
    .text_size(11)
    .font_medium()
    .tooltip(action.tooltip)
    .when(action.active, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!action.active, (el) =>
      el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)),
    )
    .on_click((_e, cx) => handlers.toggleSecondary(action.id, cx))
    .child(action.label);
}

export function renderHeader(t, headerModel, handlers) {
  const compact = headerModel.compact;
  const buttonSize = compact ? 22 : 24;
  return h_flex()
    .id("cockpit-header")
    .h(36)
    .pl(compact ? 8 : 12)
    .pr(compact ? 6 : 8)
    .gap(compact ? 4 : 6)
    .flex_none()
    .items_center()
    .overflow_hidden()
    .child(
      h_flex()
        .gap(compact ? 4 : 6)
        .flex_none()
        .items_center()
        .child(
          div()
            .flex_none()
            .font_medium()
            .text_size(compact ? 11.5 : 12)
            .text_color(t.foreground)
            .child(headerModel.title),
        )
        .when(Boolean(headerModel.capacity), (left) =>
          left.child(
            renderCapacity(t, headerModel.capacity, compact, handlers),
          ),
        )
        .when(Boolean(headerModel.auto), (left) =>
          left.child(renderAutoToggle(t, headerModel.auto, compact, handlers)),
        ),
    )
    .child(div().flex_1().min_w(4))
    .child(
      h_flex()
        .gap(compact ? 2 : 4)
        .min_w(0)
        .items_center()
        .children(
          headerModel.secondaryActions.map((action) =>
            renderSecondaryAction(t, action, compact, handlers),
          ),
        )
        .child(
          div()
            .id("cockpit-refresh")
            .role("button")
            .size(buttonSize)
            .flex()
            .items_center()
            .justify_center()
            .rounded(6)
            .flex_none()
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(headerModel.refresh.tooltip)
            .on_click((_e, cx) => handlers.refresh(cx))
            .child(
              headerModel.refresh.refreshing
                ? iconFor(t, "refresh", t.foreground, 13).spin(900)
                : iconFor(t, "refresh", t.dim, 13),
            ),
        )
        .when(headerModel.showClose, (right) =>
          right.child(
            div()
              .id("cockpit-close")
              .role("button")
              .size(buttonSize)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .flex_none()
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => handlers.close(cx))
              .child(svg("mods/workspace-chrome/x.svg").size(13)),
          ),
        ),
    );
}

export function renderSecondaryBackBar(
  t,
  { locale = DEFAULT_LOCALE, title = null, onBack },
) {
  return h_flex()
    .id("secondary-back-bar")
    .pb(6)
    .gap(8)
    .flex_none()
    .items_center()
    .border_b_1()
    .border_color(t.border)
    .child(
      div()
        .id("secondary-back")
        .role("button")
        .px(6)
        .py(2)
        .rounded(5)
        .flex_none()
        .cursor_pointer()
        .text_size(11.5)
        .font_medium()
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => onBack(cx))
        .child(msg(locale, "nav.backToCockpit")),
    )
    .when(Boolean(title), (row) =>
      row.child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12)
          .font_medium()
          .text_color(t.foreground)
          .child(title),
      ),
    );
}

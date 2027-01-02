import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { iconFor } from "./views.js";

const TAB_BAR_INNER_HEIGHT = 35;
const FOOTER_ICON_BUTTON_SIZE = 26;

function toneColor(t, tone) {
  if (tone === "blocked") return t.blocked;
  if (tone === "dim") return t.dim;
  return t.muted;
}

function stopPropagation(_e, cx) {
  cx.stop_propagation();
}

function renderRefreshLoader(t, id, tooltip) {
  return svg("mods/workspace-chrome/spinner.svg")
    .id(id)
    .size(12)
    .flex_none()
    .text_color(t.muted)
    .spin(900)
    .tooltip(tooltip);
}

function renderTabButton(t, tab, onPress, isTab = false) {
  return h_flex()
    .id(`cockpit-tab-btn-${tab.id}`)
    .role(isTab ? "tab" : "button")
    .when(isTab, (el) => el.aria_selected(tab.active))
    .h(28)
    .px(9)
    .gap(6)
    .flex_none()
    .items_center()
    .rounded(7)
    .cursor_pointer()
    .accessibility_label(
      tab.count > 0 ? `${tab.label} ${tab.count}` : tab.label,
    )
    .text_size(12.5)
    .when(tab.active, (el) => el.bg(t.selected))
    .text_color(tab.active ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", stopPropagation)
    .on_click((_e, cx) => onPress(tab.id, cx))
    .child(div().child(tab.label))
    .when(tab.count > 0, (el) =>
      el.child(
        div()
          .id(`cockpit-tab-count-${tab.id}`)
          .text_size(11.5)
          .text_color(tab.active ? t.muted : t.dim)
          .child(String(tab.count)),
      ),
    );
}

export function renderTabButtons(t, model, handlers) {
  return h_flex()
    .id("cockpit-tab-buttons-row")
    .size_full()
    .items_end()
    .justify_end()
    .pr(12)
    .bg(t.chrome)
    .child(
      h_flex()
        .h(TAB_BAR_INNER_HEIGHT)
        .self_end()
        .flex_none()
        .items_center()
        .gap(4)
        .when(model.refreshing, (row) =>
          row.child(
            div()
              .pr(4)
              .flex_none()
              .flex()
              .items_center()
              .child(
                renderRefreshLoader(
                  t,
                  "tabs-refresh-loader",
                  model.refreshingLabel,
                ),
              ),
          ),
        )
        .children(
          model.buttons.map((tab) =>
            renderTabButton(t, tab, handlers.toggleTab),
          ),
        ),
    );
}

export function renderStandaloneTabBar(t, model, handlers, compact = false) {
  return h_flex()
    .id("cockpit-tablist")
    .role("tab_list")
    .w_full()
    .flex_none()
    .items_center()
    .gap(4)
    .px(compact ? 8 : 12)
    .py(6)
    .bg(t.chrome)
    .border_b_1()
    .border_color(t.border)
    .children(
      model.buttons.map((tab) =>
        renderTabButton(t, tab, handlers.selectTab, true),
      ),
    );
}

function renderCapacityGauge(t, capacity, handlers) {
  const vivid = capacity.atCap;
  const gaugeColor = vivid ? t.blocked : t.muted;
  const labelColor = vivid ? t.blocked : t.muted;
  const valueColor = vivid ? t.blocked : t.muted;

  let row = v_flex()
    .id("footer-capacity")
    .px(6)
    .py(4)
    .gap(4)
    .rounded(6)
    .tooltip(capacity.tooltip)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(6)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(5)
            .items_center()
            .child(
              div()
                .id("footer-capacity-dot")
                .size(5)
                .rounded_full()
                .flex_none()
                .bg(gaugeColor),
            )
            .child(
              div()
                .id("footer-capacity-label")
                .text_size(11)
                .font_medium()
                .text_color(labelColor)
                .truncate()
                .child(capacity.title),
            ),
        )
        .child(
          div()
            .id("footer-capacity-value")
            .flex_none()
            .text_size(11)
            .font_semibold()
            .text_color(valueColor)
            .child(capacity.label),
        ),
    )
    .child(
      h_flex()
        .id("footer-capacity-track")
        .w_full()
        .h(5)
        .rounded_full()
        .bg(t.border)
        .overflow_hidden()
        .when(capacity.pct > 0, (track) =>
          track.child(
            div()
              .id("footer-capacity-fill")
              .h_full()
              .w(`${capacity.pct}%`)
              .rounded_full()
              .bg(gaugeColor),
          ),
        ),
    );

  if (capacity.clickable) {
    row = row
      .role("button")
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => handlers.openSecondary("settings", cx));
  }
  return row;
}

function renderAutoToggle(t, auto, handlers) {
  const color = toneColor(t, auto.tone);
  const dotColor = toneColor(t, auto.dotTone);
  return h_flex()
    .id("footer-toggle-pause")
    .role("button")
    .px(6)
    .py(3)
    .gap(5)
    .rounded(6)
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
    .child(div().size(5).rounded_full().flex_none().bg(dotColor))
    .child(auto.label);
}

function renderSecondaryIconButton(t, action, handlers) {
  return div()
    .id(`footer-secondary-${action.id}`)
    .role("button")
    .size(FOOTER_ICON_BUTTON_SIZE)
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .flex_none()
    .cursor_pointer()
    .accessibility_label(action.label)
    .tooltip(action.tooltip)
    .when(action.active, (el) => el.bg(t.selected))
    .when(!action.active, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => handlers.toggleSecondary(action.id, cx))
    .child(
      iconFor(
        t,
        action.icon ?? "settings",
        action.active ? t.foreground : t.dim,
        14,
      ),
    );
}

export function renderFooter(t, footerModel, handlers) {
  const hasCapacity = Boolean(footerModel.capacity);
  const hasControls =
    Boolean(footerModel.auto) ||
    footerModel.secondaryActions.length > 0 ||
    footerModel.refreshing;
  if (!hasCapacity && !hasControls) return null;

  return v_flex()
    .id("cockpit-footer")
    .w_full()
    .flex_none()
    .px(10)
    .pt(8)
    .pb(6)
    .gap(4)
    .bg(t.chrome)
    .border_t_1()
    .border_color(t.border)
    .when(hasCapacity, (el) =>
      el.child(renderCapacityGauge(t, footerModel.capacity, handlers)),
    )
    .when(hasControls, (el) =>
      el.child(
        h_flex()
          .id("footer-controls")
          .items_center()
          .gap(4)
          .when(Boolean(footerModel.auto), (row) =>
            row.child(renderAutoToggle(t, footerModel.auto, handlers)),
          )
          .child(div().flex_1())
          .when(footerModel.refreshing, (row) =>
            row.child(
              div()
                .pr(4)
                .flex_none()
                .flex()
                .items_center()
                .child(
                  renderRefreshLoader(
                    t,
                    "footer-refresh-loader",
                    footerModel.refreshingLabel,
                  ),
                ),
            ),
          )
          .children(
            footerModel.secondaryActions.map((action) =>
              renderSecondaryIconButton(t, action, handlers),
            ),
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

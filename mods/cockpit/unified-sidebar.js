import { Input, h_flex, v_flex } from "gpui-base";
import { div, svg } from "gpui-kit";
import { msg } from "./i18n.js";

function renderPreviewHeader(t, vm, ui, handlers) {
  return h_flex()
    .h(34)
    .px(10)
    .gap(6)
    .flex_none()
    .items_center()
    .border_b_1()
    .border_color(t.border)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .font_medium()
        .text_size(12)
        .text_color(t.foreground)
        .child(msg(vm.locale, "sidebar.previewTitle")),
    )
    .child(
      div()
        .id("sidebar-refresh")
        .role("button")
        .size(22)
        .flex()
        .items_center()
        .justify_center()
        .rounded(5)
        .flex_none()
        .cursor_pointer()
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(msg(vm.locale, "header.refresh"))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => handlers.refresh(cx))
        .child(
          ui.refreshing
            ? svg("mods/cockpit/icons/refresh.svg")
                .size(12)
                .text_color(t.foreground)
                .spin(900)
            : svg("mods/cockpit/icons/refresh.svg")
                .size(12)
                .text_color(t.muted),
        ),
    )
    .when(Boolean(ui.overlay), (header) =>
      header.child(
        div()
          .id("sidebar-close")
          .role("button")
          .size(22)
          .flex()
          .items_center()
          .justify_center()
          .rounded(5)
          .flex_none()
          .cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(msg(vm.locale, "common.close"))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => handlers.closeOverlay(cx))
          .child(svg("mods/workspace-chrome/x.svg").size(12)),
      ),
    );
}

function renderSearchBar(t, vm, ui, handlers) {
  const hasQuery = vm.query.length > 0;
  return h_flex()
    .id("sidebar-search-bar")
    .h(30)
    .px(8)
    .gap(6)
    .flex_none()
    .items_center()
    .rounded(7)
    .bg(t.background)
    .border_1()
    .border_color(ui.searchFocused ? t.muted : t.border)
    .cursor_text()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(
      svg("mods/workspace-chrome/search.svg")
        .size(13)
        .flex_none()
        .text_color(t.muted),
    )
    .child(
      div()
        .flex_1()
        .min_w(0)
        .h_full()
        .flex()
        .items_center()
        .child(
          Input.new(ui.searchInput)
            .h_full()
            .text_size(12)
            .text_color(t.foreground),
        ),
    )
    .when(hasQuery, (bar) =>
      bar.child(
        div()
          .id("sidebar-search-clear")
          .role("button")
          .size(18)
          .flex()
          .items_center()
          .justify_center()
          .rounded(4)
          .flex_none()
          .cursor_pointer()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip(msg(vm.locale, "sidebar.clearSearch"))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => handlers.clearSearch(cx))
          .child(svg("mods/workspace-chrome/x.svg").size(11)),
      ),
    );
}

function renderSearchRow(t, vm, ui, handlers) {
  return h_flex()
    .gap(5)
    .items_center()
    .flex_none()
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(renderSearchBar(t, vm, ui, handlers)),
    )
    .when(typeof handlers.openQuickLaunch === "function", (row) =>
      row.child(
        div()
          .id("sidebar-quick-launch")
          .role("button")
          .size(30)
          .flex()
          .items_center()
          .justify_center()
          .rounded(7)
          .flex_none()
          .bg(t.background)
          .border_1()
          .border_color(t.border)
          .cursor_pointer()
          .text_size(14)
          .font_medium()
          .text_color(t.muted)
          .hover((s) =>
            s.bg(t.hover).border_color(t.input).text_color(t.foreground),
          )
          .tooltip(msg(vm.locale, "quickLaunch.openTip"))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            handlers.openQuickLaunch(cx);
          })
          .child("+"),
      ),
    );
}

function renderAlerts(t, vm) {
  if (vm.alerts.length === 0) return [];
  return vm.alerts.map((alert) =>
    div()
      .id(`sidebar-alert-${alert.id}`)
      .px(8)
      .py(5)
      .rounded(6)
      .flex_none()
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .text_size(11)
      .font_medium()
      .text_color(t.blocked)
      .child(alert.text),
  );
}

function renderGroupHeader(t, group) {
  const color = group.colorToken === "blocked" ? t.blocked : t.muted;
  return h_flex()
    .id(`sidebar-group-${group.id}`)
    .pt(6)
    .pb(2)
    .px(8)
    .gap(4)
    .flex_none()
    .items_center()
    .text_size(11.5)
    .font_medium()
    .text_color(color)
    .child(div().min_w(0).truncate().child(group.heading));
}

function renderWorkRow(t, row, handlers) {
  const statusColor = row.colorToken === "blocked" ? t.blocked : t.muted;
  let el = v_flex()
    .id(`sidebar-work-${row.id}`)
    .px(8)
    .py(6)
    .gap(2)
    .rounded(7)
    .flex_none()
    .overflow_hidden()
    .tooltip(row.tooltip);

  if (row.active) {
    el = el.bg(t.selected);
  }
  if (row.clickable) {
    el = el
      .role("button")
      .cursor_pointer()
      .hover((s) => s.bg(row.active ? t.selected : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => handlers.activateWorkItem(row, cx));
  } else {
    el = el.opacity(0.75);
  }

  return el
    .child(
      div()
        .min_w(0)
        .truncate()
        .text_size(12.5)
        .font_medium()
        .text_color(t.foreground)
        .child(row.title),
    )
    .child(
      h_flex()
        .min_w(0)
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .items_center()
            .when(Boolean(row.project), (detail) =>
              detail.child(
                div()
                  .min_w(0)
                  .truncate()
                  .text_size(11.5)
                  .text_color(t.muted)
                  .child(`${row.project} · `),
              ),
            )
            .child(
              div()
                .flex_none()
                .text_size(11.5)
                .text_color(statusColor)
                .when(row.attention, (label) => label.font_medium())
                .child(row.statusText),
            ),
        )
        .when(Boolean(row.ageText), (meta) =>
          meta.child(
            div()
              .flex_none()
              .text_size(11)
              .text_color(t.muted)
              .child(row.ageText),
          ),
        ),
    );
}

function renderOtherSpaceRow(t, row, vm, ui, handlers) {
  const canQuickLaunch =
    !row.machine && typeof handlers.openQuickLaunchForSpace === "function";
  const showQuickLaunch = canQuickLaunch && ui?.hoveredSpaceId === row.id;
  let el = h_flex()
    .id(`sidebar-space-${row.id}`)
    .px(8)
    .py(5)
    .gap(6)
    .rounded(7)
    .flex_none()
    .items_center()
    .justify_between()
    .overflow_hidden()
    .tooltip(row.tooltip)
    .role("button")
    .cursor_pointer()
    .hover((s) => s.bg(row.active ? t.selected : t.hover))
    .on_hover((on, cx) => handlers.setHoveredSpace?.(row.id, on, cx))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => handlers.activateOtherSpace(row, cx));

  if (row.active) {
    el = el.bg(t.selected);
  }

  return el
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(12.5)
        .font_medium()
        .text_color(t.foreground)
        .child(row.name),
    )
    .when(!showQuickLaunch && Boolean(row.detailText), (meta) =>
      meta.child(
        div()
          .flex_none()
          .text_size(11)
          .text_color(t.muted)
          .child(row.detailText),
      ),
    )
    .when(showQuickLaunch, (meta) =>
      meta.child(
        div()
          .id(`sidebar-space-quick-launch-${row.id}`)
          .role("button")
          .size(20)
          .flex()
          .items_center()
          .justify_center()
          .rounded(5)
          .flex_none()
          .cursor_pointer()
          .text_size(13)
          .font_medium()
          .text_color(t.muted)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .tooltip(
            msg(vm.locale, "quickLaunch.openForProject", {
              project: row.name,
            }),
          )
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            handlers.openQuickLaunchForSpace(row, cx);
          })
          .child("+"),
      ),
    );
}

function renderOtherSpacesSection(t, vm, ui, handlers) {
  const { otherSpaces } = vm;
  let header = v_flex()
    .id("sidebar-other-spaces-toggle")
    .px(8)
    .py(5)
    .gap(2)
    .rounded(7)
    .flex_none()
    .overflow_hidden();

  if (otherSpaces.toggleable) {
    header = header
      .role("button")
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(
        msg(
          vm.locale,
          otherSpaces.expanded
            ? "sidebar.otherSpacesCollapseTip"
            : "sidebar.otherSpacesExpandTip",
        ),
      )
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => handlers.toggleOtherSpaces(cx));
  }

  header = header
    .child(
      h_flex()
        .min_w(0)
        .items_center()
        .gap(5)
        .child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t.muted)
            .child(otherSpaces.arrow),
        )
        .child(
          div()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(t.muted)
            .child(otherSpaces.heading),
        ),
    )
    .when(!otherSpaces.expanded && Boolean(otherSpaces.summary), (el) =>
      el.child(
        div()
          .id("sidebar-other-spaces-summary")
          .min_w(0)
          .pl(14)
          .truncate()
          .text_size(11.5)
          .text_color(t.muted)
          .child(otherSpaces.summary),
      ),
    );

  return v_flex()
    .id("sidebar-other-spaces")
    .pt(6)
    .gap(2)
    .flex_none()
    .child(header)
    .when(otherSpaces.expanded, (sec) =>
      sec.children(
        otherSpaces.rows.map((row) =>
          renderOtherSpaceRow(t, row, vm, ui, handlers),
        ),
      ),
    );
}

function renderEmptyState(t, vm, ui, handlers) {
  if (vm.emptyKind === "no_matches") {
    return v_flex()
      .id("sidebar-empty-search")
      .px(8)
      .py(12)
      .gap(8)
      .items_start()
      .child(
        div()
          .text_size(12)
          .text_color(t.muted)
          .child(msg(vm.locale, "sidebar.noMatches")),
      )
      .child(
        div()
          .id("sidebar-clear-empty")
          .role("button")
          .px(8)
          .py(4)
          .rounded(5)
          .border_1()
          .border_color(t.border)
          .bg(t.surface)
          .text_size(11.5)
          .font_medium()
          .text_color(t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => handlers.clearSearch(cx))
          .child(msg(vm.locale, "sidebar.clearSearch")),
      );
  }

  const isMissing = vm.parsedKind === "missing" || vm.parsedKind === "loading";
  return v_flex()
    .id("sidebar-empty")
    .px(8)
    .py(12)
    .gap(8)
    .items_start()
    .child(
      div()
        .text_size(12)
        .text_color(t.muted)
        .child(msg(vm.locale, isMissing ? "sidebar.noState" : "sidebar.empty")),
    )
    .when(isMissing, (box) =>
      box.child(
        div()
          .id("sidebar-empty-refresh")
          .role("button")
          .px(8)
          .py(4)
          .rounded(5)
          .border_1()
          .border_color(t.border)
          .bg(t.surface)
          .text_size(11.5)
          .font_medium()
          .text_color(t.muted)
          .when(!ui.refreshing, (btn) =>
            btn
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => handlers.refresh(cx)),
          )
          .when(ui.refreshing, (btn) => btn.opacity(0.55))
          .child(
            msg(
              vm.locale,
              ui.refreshing ? "empty.refreshing" : "empty.refreshReadOnly",
            ),
          ),
      ),
    );
}

function railCell(content) {
  return h_flex().flex_none().justify_center().child(content);
}

function renderRailDivider(t, id) {
  return railCell(div().id(id).w(20).h(1).my(2).flex_none().bg(t.border));
}

function renderRailAlerts(t, vm) {
  if (vm.alerts.length === 0) return null;
  const tip = vm.alerts.map((alert) => alert.text).join(" · ");
  return railCell(
    h_flex()
      .id("sidebar-rail-alerts")
      .w(38)
      .h(24)
      .gap(4)
      .rounded(6)
      .flex_none()
      .items_center()
      .justify_center()
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .tooltip(tip)
      .child(div().size(5).rounded_full().flex_none().bg(t.blocked))
      .child(
        div().text_size(11).font_semibold().text_color(t.blocked).child("!"),
      ),
  );
}

function renderRailWorkItem(t, row, handlers) {
  const labelColor = row.attention
    ? t.blocked
    : row.active
      ? t.foreground
      : t.muted;
  let cell = h_flex()
    .id(`sidebar-rail-work-${row.id}`)
    .relative()
    .w(38)
    .h(28)
    .px(3)
    .rounded(6)
    .flex_none()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .tooltip(row.tooltip);

  if (row.active) {
    cell = cell.bg(t.selected);
  }
  if (row.clickable) {
    cell = cell
      .role("button")
      .cursor_pointer()
      .hover((s) => s.bg(row.active ? t.selected : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => handlers.activateWorkItem(row, cx));
  } else {
    cell = cell.opacity(0.65);
  }

  cell = cell
    .child(
      div()
        .min_w(0)
        .truncate()
        .text_size(10.5)
        .text_color(labelColor)
        .when(row.attention || row.active, (label) => label.font_semibold())
        .child(row.railLabel),
    )
    .when(row.attention, (el) =>
      el.child(
        div()
          .id(`sidebar-rail-attention-${row.id}`)
          .absolute()
          .top(2)
          .right(2)
          .size(5)
          .rounded_full()
          .bg(t.blocked),
      ),
    );

  return railCell(cell);
}

function renderRailOtherSpaceItem(t, row, handlers) {
  let cell = h_flex()
    .id(`sidebar-rail-space-${row.id}`)
    .w(38)
    .h(26)
    .px(3)
    .rounded(6)
    .flex_none()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .tooltip(row.tooltip)
    .role("button")
    .cursor_pointer()
    .hover((s) => s.bg(row.active ? t.selected : t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => handlers.activateOtherSpace(row, cx));

  if (row.active) {
    cell = cell.bg(t.selected);
  }

  return railCell(
    cell.child(
      div()
        .min_w(0)
        .truncate()
        .text_size(10.5)
        .text_color(row.active ? t.foreground : t.muted)
        .when(row.active, (label) => label.font_semibold())
        .child(row.railLabel),
    ),
  );
}

function renderRailOtherSpaces(t, vm, handlers) {
  const { otherSpaces } = vm;
  const hasActiveCollapsedSpace =
    !otherSpaces.expanded && otherSpaces.rows.some((row) => row.active);
  const tip = [otherSpaces.heading, otherSpaces.summary]
    .filter(Boolean)
    .join(" · ");
  let toggle = h_flex()
    .id("sidebar-rail-other-spaces-toggle")
    .w(38)
    .h(26)
    .px(3)
    .rounded(6)
    .flex_none()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .tooltip(tip);

  if (hasActiveCollapsedSpace) {
    toggle = toggle.bg(t.selected);
  }
  if (otherSpaces.toggleable) {
    toggle = toggle
      .role("button")
      .cursor_pointer()
      .hover((s) => s.bg(hasActiveCollapsedSpace ? t.selected : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => handlers.toggleOtherSpaces(cx));
  }

  toggle = toggle.child(
    div()
      .min_w(0)
      .truncate()
      .text_size(10.5)
      .text_color(hasActiveCollapsedSpace ? t.foreground : t.muted)
      .child(`${otherSpaces.arrow}${otherSpaces.count}`),
  );

  const items = [railCell(toggle)];
  if (otherSpaces.expanded) {
    for (const row of otherSpaces.rows) {
      items.push(renderRailOtherSpaceItem(t, row, handlers));
    }
  }
  return items;
}

function renderRailEmptyState(t, vm, ui, handlers) {
  const isMissing = vm.parsedKind === "missing" || vm.parsedKind === "loading";
  if (isMissing) {
    let btn = h_flex()
      .id("sidebar-rail-refresh")
      .role("button")
      .size(28)
      .rounded(6)
      .flex_none()
      .items_center()
      .justify_center()
      .tooltip(msg(vm.locale, "sidebar.noState"));

    if (!ui.refreshing) {
      btn = btn
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => handlers.refresh(cx));
    } else {
      btn = btn.opacity(0.55);
    }

    return railCell(
      btn.child(
        ui.refreshing
          ? svg("mods/cockpit/icons/refresh.svg")
              .size(12)
              .text_color(t.foreground)
              .spin(900)
          : svg("mods/cockpit/icons/refresh.svg").size(12).text_color(t.muted),
      ),
    );
  }
  return railCell(
    h_flex()
      .id("sidebar-rail-empty")
      .w(38)
      .h(26)
      .items_center()
      .justify_center()
      .text_size(12)
      .text_color(t.muted)
      .tooltip(msg(vm.locale, "sidebar.empty"))
      .child("–"),
  );
}

function renderRailExpandButton(t, vm, handlers) {
  return h_flex()
    .h(28)
    .flex_none()
    .items_center()
    .justify_center()
    .child(
      h_flex()
        .id("sidebar-rail-expand")
        .role("button")
        .w(32)
        .h(24)
        .rounded(6)
        .flex_none()
        .items_center()
        .justify_center()
        .cursor_pointer()
        .text_size(14)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(msg(vm.locale, "sidebar.expandSidebar"))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => handlers.expandSidebar?.(cx))
        .child("»"),
    );
}

function renderFoldedRail(t, vm, ui, handlers) {
  const railItems = [];
  for (let i = 0; i < vm.visibleGroups.length; i += 1) {
    const group = vm.visibleGroups[i];
    if (i > 0) {
      railItems.push(renderRailDivider(t, `sidebar-rail-divider-${group.id}`));
    }
    for (const row of group.rows) {
      railItems.push(renderRailWorkItem(t, row, handlers));
    }
  }
  if (vm.otherSpaces.visible) {
    if (vm.visibleGroups.length > 0) {
      railItems.push(renderRailDivider(t, "sidebar-rail-divider-other-spaces"));
    }
    railItems.push(...renderRailOtherSpaces(t, vm, handlers));
  }
  if (railItems.length === 0 && vm.emptyKind !== "none") {
    railItems.push(renderRailEmptyState(t, vm, ui, handlers));
  }

  return v_flex()
    .id("cockpit-unified-sidebar")
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .text_color(t.foreground)
    .text_size(13)
    .track_focus(ui.handle)
    .on_key_down((event, nextCx) => handlers.onKeyDown(event, nextCx))
    .when(typeof handlers.onSizeChange === "function", (root) =>
      root.on_size_change((size, nextCx) =>
        handlers.onSizeChange(size, nextCx),
      ),
    )
    .when(Boolean(ui.showHeader && ui.overlay), (root) =>
      root.child(
        h_flex()
          .h(28)
          .flex_none()
          .items_center()
          .justify_center()
          .child(
            div()
              .id("sidebar-close")
              .role("button")
              .size(22)
              .flex()
              .items_center()
              .justify_center()
              .rounded(5)
              .flex_none()
              .cursor_pointer()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(msg(vm.locale, "common.close"))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => handlers.closeOverlay(cx))
              .child(svg("mods/workspace-chrome/x.svg").size(12)),
          ),
      ),
    )
    .when(vm.alerts.length > 0, (root) =>
      root.child(
        v_flex().flex_none().pt(4).pb(2).child(renderRailAlerts(t, vm)),
      ),
    )
    .child(
      v_flex()
        .id("sidebar-rail-list")
        .flex_1()
        .min_h(0)
        .py(4)
        .gap(4)
        .overflow_y_scrollbar()
        .mode("hover")
        .track_scroll(ui.scroll)
        .children(railItems),
    )
    .when(Boolean(ui.canExpand), (root) =>
      root.child(renderRailExpandButton(t, vm, handlers)),
    );
}

export function renderUnifiedSidebar(t, vm, ui, handlers) {
  if (ui?.narrow) {
    return renderFoldedRail(t, vm, ui, handlers);
  }
  return v_flex()
    .id("cockpit-unified-sidebar")
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .text_color(t.foreground)
    .text_size(13)
    .track_focus(ui.handle)
    .on_key_down((event, nextCx) => handlers.onKeyDown(event, nextCx))
    .when(typeof handlers.onSizeChange === "function", (root) =>
      root.on_size_change((size, nextCx) =>
        handlers.onSizeChange(size, nextCx),
      ),
    )
    .when(ui.showHeader, (root) =>
      root.child(renderPreviewHeader(t, vm, ui, handlers)),
    )
    .child(
      v_flex()
        .flex_none()
        .px(8)
        .pt(8)
        .pb(4)
        .gap(6)
        .child(renderSearchRow(t, vm, ui, handlers))
        .children(renderAlerts(t, vm)),
    )
    .child(
      v_flex()
        .id("sidebar-work-list")
        .flex_1()
        .min_h(0)
        .px(8)
        .pb(10)
        .gap(2)
        .overflow_y_scrollbar()
        .mode("hover")
        .track_scroll(ui.scroll)
        .when(vm.emptyKind !== "none", (list) =>
          list.child(renderEmptyState(t, vm, ui, handlers)),
        )
        .when(vm.visibleGroups.length > 0, (list) =>
          list.children(
            vm.visibleGroups.flatMap((group) => [
              renderGroupHeader(t, group),
              ...group.rows.map((row) => renderWorkRow(t, row, handlers)),
            ]),
          ),
        )
        .when(vm.otherSpaces.visible, (list) =>
          list.child(renderOtherSpacesSection(t, vm, ui, handlers)),
        ),
    );
}

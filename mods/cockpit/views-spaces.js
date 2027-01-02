import { h_flex, v_flex } from "gpui-base";
import { div, svg } from "gpui-kit";
import {
  STRONG_COLORS,
  markFill,
  readSpaceMarksOption,
} from "./spaces-controller.js";
import { leadingEmoji } from "./spaces-model.js";
import { msg } from "./i18n.js";

const RAIL_CELL = 32;
const SIDE_MIN = 48;

const railCell = (el) => h_flex().flex_none().justify_center().child(el);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function letterMark(name, fill, size, textSize) {
  const emoji = leadingEmoji(name);
  const glyph = emoji ?? [...String(name ?? "")][0]?.toUpperCase() ?? "?";
  const isCustomBright =
    /^#[0-9a-f]{6}$/i.test(fill) &&
    !Object.values(STRONG_COLORS).includes(fill) &&
    luminance(fill) > 0.18;
  return h_flex()
    .size(size)
    .flex_none()
    .rounded(5)
    .bg(fill)
    .items_center()
    .justify_center()
    .text_size(textSize)
    .font_bold()
    .text_color(isCustomBright ? "#1b1b1b" : "#ffffff")
    .child(glyph);
}

function headerButton(t, id, glyph, label, action) {
  return h_flex()
    .id(id)
    .role("button")
    .size(26)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(7)
    .text_color(t.dim)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .cursor_pointer()
    .tooltip(label)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => action(cx))
    .child(svg(`mods/workspace-chrome/${glyph}.svg`).size(15).flex_none());
}

function buildAlerts(vm, ui) {
  const alerts = [];
  if (ui.parsedKind === "invalid") {
    const base = msg(vm.locale, "sidebar.unreadableState");
    const detail =
      typeof ui.parseError === "string" && ui.parseError.trim()
        ? ui.parseError.trim()
        : null;
    alerts.push({
      id: "invalid_state",
      text: detail ? `${base} : ${detail}` : base,
    });
  }
  if (vm.hcDown) {
    alerts.push({
      id: "hc_down",
      text: msg(vm.locale, "sidebar.hcDown"),
    });
  }
  if (ui.parsedKind === "ready" && vm.stale) {
    alerts.push({
      id: "stale",
      text: msg(vm.locale, "sidebar.stale"),
    });
  }
  return alerts;
}

function renderAlerts(t, alerts) {
  if (alerts.length === 0) return [];
  return alerts.map((alert) =>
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

function renderIndicator(t, row, locale) {
  if (row.indicator === "waiting") {
    return h_flex()
      .id(`spaces-indicator-waiting-${row.id}`)
      .w(14)
      .flex_none()
      .items_center()
      .justify_center()
      .tooltip(msg(locale, "spaces.indicatorWaiting"))
      .child(div().size(7).rounded_full().bg(t.blocked));
  }
  if (row.indicator === "working") {
    return h_flex()
      .id(`spaces-indicator-working-${row.id}`)
      .w(14)
      .flex_none()
      .items_center()
      .justify_center()
      .tooltip(msg(locale, "spaces.indicatorWorking"))
      .child(
        svg("mods/workspace-chrome/spinner.svg")
          .size(12)
          .flex_none()
          .text_color(t.muted)
          .spin(900),
      );
  }
  return null;
}

function renderGitTail(row, t, locale) {
  const g = row.git;
  if (!g) return null;
  const rawBranch = g.branch ?? msg(locale, "spaces.detached");
  const fullName = String(row.title ?? "").toLowerCase();
  const same = (value) => String(value ?? "").toLowerCase() === fullName;
  const hasExplicitWorkTitle = Boolean(row.ticket || row.pr);
  const branch =
    hasExplicitWorkTitle ||
    same(rawBranch) ||
    rawBranch === "master" ||
    rawBranch === "main"
      ? ""
      : rawBranch;
  const repo = row.tree || same(g.name) ? "" : g.name;
  const where = [repo, branch].filter(Boolean).join(" · ");
  if (!where && !(g.ahead > 0) && !(g.behind > 0)) return null;
  return h_flex()
    .flex_auto()
    .min_w(where ? SIDE_MIN : 0)
    .gap(5)
    .justify_end()
    .items_center()
    .text_size(11.5)
    .text_color(t.dim)
    .when(Boolean(where), (el) =>
      el.child(
        div().min_w(0).max_w(110).truncate().tooltip(where).child(where),
      ),
    )
    .when(g.ahead > 0, (el) => el.child(div().flex_none().child(`↑${g.ahead}`)))
    .when(g.behind > 0, (el) =>
      el.child(div().flex_none().child(`↓${g.behind}`)),
    );
}

function buildRowTooltip(row, locale) {
  const parts = [row.title];
  if (row.pr && row.ticket) parts.push(`PR #${row.pr.number}`);
  if (row.indicator === "waiting") {
    parts.push(msg(locale, "spaces.indicatorWaiting"));
  } else if (row.indicator === "working") {
    parts.push(msg(locale, "spaces.indicatorWorking"));
  }
  return parts.filter(Boolean).join(" · ");
}

function renderExpandedRow(t, row, vm, ui, handlers) {
  const spaceMarks = ui.spaceMarks ?? readSpaceMarksOption();
  const letters = spaceMarks === "letter";
  const fill = markFill(t, ui.colors?.[row.spaceId], spaceMarks);
  const isHovered = ui.hoveredRowId === row.id;
  const showQuickLaunch =
    row.canQuickLaunch &&
    isHovered &&
    typeof handlers.openQuickLaunchForProject === "function";
  const indicator = renderIndicator(t, row, vm.locale);
  const gitTail = showQuickLaunch ? null : renderGitTail(row, t, vm.locale);
  const isDragSource = Boolean(
    row.spaceId &&
    ui.pressedSpaceId === row.spaceId &&
    ui.overSpaceId !== row.spaceId,
  );
  const isDropTarget = Boolean(
    row.spaceId &&
    ui.pressedSpaceId !== null &&
    ui.overSpaceId === row.spaceId &&
    ui.pressedSpaceId !== row.spaceId,
  );
  const dropBelow =
    isDropTarget &&
    typeof ui.fromIndex === "number" &&
    typeof row.orderIndex === "number" &&
    ui.fromIndex < row.orderIndex;

  let el = v_flex()
    .relative()
    .id(`spaces-row-${row.id}`)
    .px(8)
    .h(row.tree ? 28 : 30)
    .flex_none()
    .justify_center()
    .rounded(7)
    .tooltip(buildRowTooltip(row, vm.locale))
    .when(row.active, (node) => node.bg(t.selected))
    .when(
      !row.active && (row.clickAction !== null || row.canQuickLaunch),
      (node) => node.hover((s) => s.bg(t.hover)),
    )
    .when(isDragSource, (node) => node.opacity(0.5))
    .when(isDropTarget, (node) =>
      node.child(
        div()
          .absolute()
          .left(0)
          .right(0)
          .h(2)
          .bg(t.muted)
          .when(dropBelow, (line) => line.bottom(0))
          .when(!dropBelow, (line) => line.top(0)),
      ),
    );

  if (row.canQuickLaunch && typeof handlers.setHoveredRow === "function") {
    el = el.on_hover((on, cx) => handlers.setHoveredRow(row.id, on, cx));
  }

  if (row.spaceId) {
    el = el
      .on_mouse_down("left", () => handlers.onRowMouseDown?.(row))
      .on_mouse_move((_e, cx) => handlers.onRowMouseMove?.(row, cx))
      .on_mouse_up("left", (_e, cx) => handlers.onRowMouseUp?.(row, cx))
      .on_mouse_down("right", () => handlers.openSpaceMenu?.(row));
  }

  if (row.clickAction) {
    el = el
      .role("button")
      .cursor_pointer()
      .on_click((_e, cx) => handlers.activateRow?.(row, cx));
  }

  return el.child(
    h_flex()
      .gap(8)
      .items_center()
      .when(row.tree, (content) =>
        content
          .pl(20)
          .child(
            svg("mods/workspace-chrome/branch.svg")
              .size(13)
              .flex_none()
              .text_color(t.dim),
          ),
      )
      .when(!row.tree && letters, (content) =>
        content.child(letterMark(row.title, fill, 18, 10.5)),
      )
      .when(!row.tree && !letters, (content) =>
        content.child(
          h_flex()
            .w(15)
            .flex_none()
            .items_center()
            .justify_center()
            .child(
              row.emoji
                ? div().text_size(13).child(row.emoji)
                : div().size(9).rounded(3).bg(fill),
            ),
        ),
      )
      .child(
        div()
          .flex_1()
          .min_w(SIDE_MIN)
          .truncate()
          .text_color(row.active ? t.foreground : t.muted)
          .child(row.title),
      )
      .when(Boolean(gitTail), (content) => content.child(gitTail))
      .when(showQuickLaunch, (content) =>
        content.child(
          div()
            .id(`spaces-project-quick-launch-${row.id}`)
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
                project: row.projectName,
              }),
            )
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation();
              handlers.openQuickLaunchForProject(row, cx);
            })
            .child("+"),
        ),
      )
      .when(Boolean(indicator), (content) => content.child(indicator)),
  );
}

function renderCompactRow(t, row, vm, ui, handlers) {
  const spaceMarks = ui.spaceMarks ?? readSpaceMarksOption();
  const letters = spaceMarks === "letter";
  const fill = markFill(t, ui.colors?.[row.spaceId], spaceMarks);

  let cell = h_flex()
    .id(`spaces-rail-row-${row.id}`)
    .relative()
    .w(RAIL_CELL)
    .h(26)
    .rounded(6)
    .justify_center()
    .items_center()
    .when(row.active, (node) => node.bg(t.selected))
    .when(!row.active && row.clickAction !== null, (node) =>
      node.hover((s) => s.bg(t.hover)),
    )
    .tooltip(buildRowTooltip(row, vm.locale))
    .child(
      letters
        ? letterMark(row.title, fill, 18, 10.5)
        : row.emoji
          ? div().text_size(14).child(row.emoji)
          : div()
              .size(row.tree ? 8 : 12)
              .rounded(row.tree ? 2 : 4)
              .bg(fill)
              .opacity(row.active ? 1 : 0.75),
    );

  if (row.indicator === "waiting") {
    cell = cell.child(
      div()
        .id(`spaces-rail-indicator-waiting-${row.id}`)
        .absolute()
        .top(2)
        .right(2)
        .size(6)
        .rounded_full()
        .bg(t.blocked),
    );
  } else if (row.indicator === "working") {
    cell = cell.child(
      div()
        .id(`spaces-rail-indicator-working-${row.id}`)
        .absolute()
        .top(1)
        .right(1)
        .child(
          svg("mods/workspace-chrome/spinner.svg")
            .size(9)
            .text_color(t.muted)
            .spin(900),
        ),
    );
  }

  if (row.clickAction) {
    cell = cell
      .role("button")
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => handlers.activateRow?.(row, cx));
  }
  if (row.spaceId) {
    cell = cell.on_mouse_down("right", () => handlers.openSpaceMenu?.(row));
  }

  return railCell(cell);
}

function renderGroupedRows(t, vm, ui, handlers) {
  const collapsed = Boolean(ui.narrow);
  const drawRow = (row) =>
    collapsed
      ? renderCompactRow(t, row, vm, ui, handlers)
      : renderExpandedRow(t, row, vm, ui, handlers);
  const machineList = Array.isArray(ui.machines) ? ui.machines : [];
  const coreMachineList = Array.isArray(ui.coreMachines) ? ui.coreMachines : [];
  const reconnecting = ui.reconnecting ?? {};
  const foldedMachines = ui.foldedMachines ?? new Set();
  const shownSpaceIds = ui.shownSpaceIds ?? null;
  const visibleRows = shownSpaceIds
    ? vm.rows.filter(
        (row) =>
          !row.spaceId ||
          shownSpaceIds.has(row.spaceId) ||
          (Array.isArray(row.spaceIds) &&
            row.spaceIds.some((id) => shownSpaceIds.has(id))),
      )
    : vm.rows;
  const rawSpaces = Array.isArray(ui.rawSpaces) ? ui.rawSpaces : [];

  const remote = [
    ...new Set([
      ...visibleRows.map((row) => row.machine).filter(Boolean),
      ...coreMachineList.map((m) => m.name).filter(Boolean),
      ...Object.keys(reconnecting),
    ]),
  ];
  remote.sort();

  const isLoading = (machineName) => {
    const layoutState = machineList.find(
      (entry) => entry.name === machineName,
    )?.layout;
    return Boolean(
      layoutState === "loading" ||
      (!layoutState &&
        coreMachineList.some(
          (entry) => entry.name === machineName && entry.state === "connected",
        )) ||
      (shownSpaceIds &&
        rawSpaces.some(
          (space) =>
            (space.machine ?? null) === machineName &&
            !shownSpaceIds.has(space.id),
        )),
    );
  };

  const loadingRow = (machineName) =>
    h_flex()
      .id(`machine-loading-${machineName ?? "local"}`)
      .h(28)
      .flex_none()
      .px(collapsed ? 0 : 8)
      .items_center()
      .when(collapsed, (el) => el.justify_center())
      .text_size(12)
      .text_color(t.dim)
      .child(collapsed ? "…" : msg(vm.locale, "spaces.loading"));

  if (remote.length === 0) {
    if (isLoading(null) && visibleRows.length === 0) {
      return { activeAt: -1, items: [loadingRow(null)] };
    }
    if (visibleRows.length === 0) {
      return {
        activeAt: -1,
        items: [
          h_flex()
            .id("spaces-empty")
            .h(28)
            .flex_none()
            .px(collapsed ? 0 : 8)
            .items_center()
            .when(collapsed, (el) => el.justify_center())
            .text_size(12)
            .text_color(t.dim)
            .child(collapsed ? "–" : msg(vm.locale, "spaces.empty")),
        ],
      };
    }
    return {
      activeAt: visibleRows.findIndex((row) => row.active),
      items: visibleRows.map(drawRow),
    };
  }

  let activeAt = -1;
  let before = 0;
  const machineNames = [null, ...remote];
  const items = machineNames.flatMap((machineName) => {
    const mine = visibleRows.filter(
      (row) => (row.machine ?? null) === machineName,
    );
    const repair = reconnecting[machineName];
    const machine =
      coreMachineList.find((entry) => entry.name === machineName) ??
      repair?.machine;
    const connected = !machineName || machine?.state === "connected";
    const rebuilt =
      Boolean(handlers.isMachineRebuilt?.(machine)) || Boolean(repair);
    const login =
      machine?.state === "needs_login"
        ? `hc machine login ${machineName}`
        : null;
    const folded = foldedMachines.has(machineName);
    const icon = svg(
      `mods/workspace-chrome/${machineName ? "server" : "monitor"}.svg`,
    )
      .size(13)
      .flex_none();
    const badge = div()
      .absolute()
      .right(-3)
      .bottom(-2)
      .size(6)
      .rounded(3)
      .border_1()
      .border_color(t.chrome)
      .bg(connected ? t.muted : t.dim);
    const stateLabel = connected
      ? msg(vm.locale, "spaces.connected")
      : machine?.state
        ? String(machine.state).replace(/_/g, " ")
        : msg(vm.locale, "spaces.asleep");
    const machineDisplay = machineName ?? msg(vm.locale, "spaces.thisComputer");

    const head = h_flex()
      .id(`machine-${machineName ?? "local"}`)
      .h(26)
      .flex_none()
      .px(collapsed ? 0 : 8)
      .gap(7)
      .items_center()
      .text_size(11)
      .text_color(t.dim)
      .when(collapsed, (el) =>
        el
          .mt(4)
          .w(RAIL_CELL)
          .justify_center()
          .rounded(6)
          .tooltip(
            login
              ? msg(vm.locale, "spaces.needsLoginTip", {
                  command: login,
                  machine: machineName,
                })
              : machineName
                ? `${machineName} · ${stateLabel}`
                : msg(vm.locale, "spaces.thisComputer"),
          ),
      )
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (collapsed && login) {
          handlers.openMachineSettings?.();
          return;
        }
        handlers.toggleMachineFold?.(machineName, cx);
      })
      .when(machine?.keeps_running_after_logout === false, (el) =>
        el.child(
          div()
            .id(`machine-logout-${machineName}`)
            .flex_none()
            .text_color(t.blocked)
            .tooltip(msg(vm.locale, "spaces.logoutWarning"))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              handlers.openMachineLogoutHelp?.();
            })
            .child("⚠"),
        ),
      )
      .when(!collapsed, (el) => el.child(icon))
      .when(collapsed, (el) =>
        el.child(
          div()
            .relative()
            .flex_none()
            .child(icon)
            .when(Boolean(machineName), (inner) => inner.child(badge)),
        ),
      )
      .when(!collapsed, (el) =>
        el
          .child(div().flex_1().truncate().child(machineDisplay))
          .when(!connected && !rebuilt && !login, (inner) =>
            inner.child(div().flex_none().child(stateLabel)),
          )
          .when(rebuilt, (inner) =>
            inner.child(
              h_flex()
                .flex_none()
                .gap(3)
                .items_center()
                .child(
                  div()
                    .max_w(140)
                    .truncate()
                    .child(repair?.error || msg(vm.locale, "spaces.rebuilt")),
                )
                .child(
                  div()
                    .id(`machine-connect-${machineName}`)
                    .text_color(repair?.error ? t.blocked : t.muted)
                    .hover((s) => s.text_color(t.foreground))
                    .tooltip(
                      repair?.error || msg(vm.locale, "spaces.rebuiltTip"),
                    )
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      handlers.reconnectMachine?.(machine, cx);
                    })
                    .child(
                      repair?.busy
                        ? msg(vm.locale, "spaces.connecting")
                        : msg(vm.locale, "spaces.connect"),
                    ),
                ),
            ),
          )
          .when(connected, (inner) =>
            inner.child(
              div()
                .id(`machine-add-${machineName ?? "local"}`)
                .flex_none()
                .px(4)
                .rounded(4)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .tooltip(
                  msg(vm.locale, "spaces.newSpaceOn", {
                    machine: machineDisplay,
                  }),
                )
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  handlers.newSpace?.(machineName ?? "");
                })
                .child("+"),
            ),
          )
          .child(
            div()
              .size(6)
              .rounded(3)
              .flex_none()
              .bg(connected ? t.muted : t.dim),
          )
          .child(
            svg(
              `mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`,
            )
              .size(11)
              .flex_none(),
          ),
      );

    const empty = h_flex()
      .id(`machine-new-${machineName ?? "local"}`)
      .h(28)
      .flex_none()
      .px(collapsed ? 0 : 8)
      .gap(7)
      .items_center()
      .rounded(7)
      .text_size(12)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => handlers.newSpace?.(machineName ?? ""))
      .when(collapsed, (el) =>
        el
          .w(RAIL_CELL)
          .rounded(6)
          .justify_center()
          .tooltip(
            msg(vm.locale, "spaces.newSpaceOn", {
              machine: machineDisplay,
            }),
          )
          .child(
            h_flex()
              .size(18)
              .rounded(5)
              .border_1()
              .border_color(t.dim)
              .items_center()
              .justify_center()
              .child(svg("mods/workspace-chrome/plus.svg").size(10)),
          ),
      )
      .when(!collapsed, (el) =>
        el
          .child(svg("mods/workspace-chrome/plus.svg").size(12))
          .child(msg(vm.locale, "spaces.newSpaceThere")),
      );

    if (!collapsed && rebuilt) {
      before += 1;
      return [head];
    }

    const cell = collapsed ? railCell : (el) => el;
    const guidance =
      !collapsed && login
        ? [
            v_flex()
              .px(8)
              .pb(6)
              .gap(3)
              .flex_none()
              .child(
                div()
                  .text_size(11)
                  .text_color(t.blocked)
                  .child(msg(vm.locale, "spaces.needsLogin")),
              )
              .child(
                h_flex()
                  .gap(5)
                  .items_center()
                  .child(
                    div()
                      .flex_1()
                      .min_w(0)
                      .truncate()
                      .tooltip(login)
                      .text_size(11)
                      .text_color(t.muted)
                      .child(login),
                  )
                  .child(
                    div()
                      .id(`machine-login-copy-${machineName}`)
                      .flex_none()
                      .px(5)
                      .py(2)
                      .rounded(4)
                      .text_size(11)
                      .text_color(t.foreground)
                      .bg(t.raised)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover))
                      .on_click((_e, cx) => {
                        cx.stop_propagation();
                        handlers.copyLogin?.(login, cx);
                      })
                      .child(
                        ui.copiedLogin === login
                          ? msg(vm.locale, "spaces.copied")
                          : msg(vm.locale, "spaces.copy"),
                      ),
                  ),
              ),
          ]
        : [];

    const groupItems = [
      cell(head),
      ...guidance,
      ...(folded
        ? []
        : mine.length > 0
          ? mine.map(drawRow)
          : [isLoading(machineName) ? loadingRow(machineName) : cell(empty)]),
    ];
    const firstActive = folded ? -1 : mine.findIndex((row) => row.active);
    if (firstActive >= 0) {
      activeAt = before + 1 + guidance.length + firstActive;
    }
    before += groupItems.length;
    return groupItems;
  });

  return { activeAt, items };
}

function renderRailExpandButton(t, locale, handlers) {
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
        .tooltip(msg(locale, "sidebar.expandSidebar"))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => handlers.expandSidebar?.(cx))
        .child("»"),
    );
}

function renderPreviewHeader(t, locale, ui, handlers) {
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
        .child(msg(locale, "spaces.previewTitle")),
    )
    .child(
      div()
        .id("spaces-refresh")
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
        .tooltip(msg(locale, "header.refresh"))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => handlers.refresh?.(cx))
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
          .id("spaces-close")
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
          .tooltip(msg(locale, "common.close"))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => handlers.closeOverlay?.(cx))
          .child(svg("mods/workspace-chrome/x.svg").size(12)),
      ),
    );
}

export function renderSpacesSidebar(t, vm, ui, handlers) {
  const narrow = Boolean(ui.narrow);
  const alerts = buildAlerts(vm, ui);
  const { activeAt, items } = renderGroupedRows(t, vm, ui, handlers);
  if (typeof handlers.onActiveAt === "function") {
    handlers.onActiveAt(activeAt);
  }

  let root = v_flex()
    .id("cockpit-spaces-sidebar")
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .text_color(t.foreground)
    .text_size(13)
    .track_focus(ui.handle)
    .on_key_down((event, nextCx) => handlers.onKeyDown?.(event, nextCx))
    .on_window_mouse_move((event, nextCx) => {
      if (event?.pressed_button !== "left") handlers.cancelDrag?.(nextCx);
    })
    .when(typeof handlers.onSizeChange === "function", (el) =>
      el.on_size_change((size, nextCx) => handlers.onSizeChange(size, nextCx)),
    );

  if (narrow) {
    return root
      .when(Boolean(ui.canExpand), (el) =>
        el.child(renderRailExpandButton(t, vm.locale, handlers)),
      )
      .child(
        h_flex()
          .id("spaces-header")
          .h(30)
          .flex_none()
          .items_center()
          .justify_center()
          .child(
            headerButton(
              t,
              "spaces-new-space",
              "plus",
              msg(vm.locale, "spaces.newSpace"),
              () => handlers.newSpace?.(""),
            ),
          ),
      )
      .when(alerts.length > 0, (el) =>
        el.child(
          railCell(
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
              .tooltip(alerts.map((a) => a.text).join(" · "))
              .child(div().size(5).rounded_full().flex_none().bg(t.blocked))
              .child(
                div()
                  .text_size(11)
                  .font_semibold()
                  .text_color(t.blocked)
                  .child("!"),
              ),
          ),
        ),
      )
      .child(
        v_flex()
          .id("sidebar-rail-list")
          .flex_1()
          .min_h(0)
          .gap(3)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(ui.scroll)
          .children(items),
      );
  }

  return root
    .when(Boolean(ui.showHeader), (el) =>
      el.child(renderPreviewHeader(t, vm.locale, ui, handlers)),
    )
    .child(
      h_flex()
        .id("spaces-header")
        .h(30)
        .flex_none()
        .mt(1)
        .mx(8)
        .px(8)
        .items_center()
        .justify_between()
        .text_size(11.5)
        .font_medium()
        .text_color(t.dim)
        .child(msg(vm.locale, "spaces.heading"))
        .child(
          headerButton(
            t,
            "spaces-new-space",
            "plus",
            msg(vm.locale, "spaces.newSpace"),
            () => handlers.newSpace?.(""),
          ),
        ),
    )
    .when(alerts.length > 0, (el) =>
      el.child(
        v_flex()
          .px(8)
          .pb(4)
          .gap(4)
          .flex_none()
          .children(renderAlerts(t, alerts)),
      ),
    )
    .child(
      v_flex()
        .id("spaces-list")
        .flex_1()
        .min_h(0)
        .px(8)
        .overflow_y_scrollbar()
        .mode("hover")
        .track_scroll(ui.scroll)
        .on_mouse_up("left", (_e, nextCx) => handlers.cancelDrag?.(nextCx))
        .children(items),
    );
}

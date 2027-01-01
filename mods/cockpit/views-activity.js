import {
  ACTIVITY_EVENTS,
  activityReposFrom,
  activityRowKey,
  countActivityLast24h,
  filterActivityEntries,
  formatActivityDetailLine,
  formatActivitySummaryText,
  formatActivityTime,
  resolveActivityOpenTarget,
} from "./activity-model.js";
import { DEFAULT_LOCALE, formatActivityEvent, msg } from "./i18n.js";
import { actionButton, chipButton } from "./views.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { oneLine, shortKeyFromWorkId, shortRepo } from "./model.js";

function eventVisual(t, event) {
  if (event === "auto_closed" || event === "auto_merged") {
    return { color: t.done, glyph: "✓" };
  }
  if (event === "auto_launched") {
    return { color: t.working, glyph: "↗" };
  }
  if (event === "prune_failed") {
    return { color: t.blocked, glyph: "!" };
  }
  if (event === "auto_pruned") {
    return { color: t.muted, glyph: "✕" };
  }
  return { color: t.dim, glyph: "⊘" };
}

function renderFilterBar(t, vm, ui, handlers, counts) {
  const locale = ui.locale ?? DEFAULT_LOCALE;
  const repos = activityReposFrom(vm.activity, ui.activityRepoFilter);
  const summaryLabel =
    counts.last24h === 1
      ? msg(locale, "activity.last24hOne")
      : msg(locale, "activity.last24h", { count: counts.last24h });

  return v_flex()
    .id("activity-filters")
    .gap(6)
    .pb(4)
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .flex_wrap()
        .child(
          div()
            .text_size(11)
            .font_medium()
            .text_color(t.muted)
            .child(`${msg(locale, "activity.filterLabel")}:`),
        )
        .child(
          chipButton(
            t,
            "activity-repo-all",
            msg(locale, "activity.allRepos"),
            ui.activityRepoFilter === "all",
            (cx) => handlers.setActivityRepo("all", cx),
          ),
        )
        .children(
          repos.map((repo) =>
            chipButton(
              t,
              `activity-repo-${repo}`,
              shortRepo(repo),
              ui.activityRepoFilter === repo,
              (cx) => handlers.setActivityRepo(repo, cx),
            ),
          ),
        )
        .child(div().flex_1())
        .child(
          div()
            .flex_none()
            .text_size(10.5)
            .text_color(t.dim)
            .child(summaryLabel),
        ),
    )
    .child(
      h_flex()
        .gap(4)
        .items_center()
        .flex_wrap()
        .child(
          chipButton(
            t,
            "activity-event-all",
            msg(locale, "activity.allEvents"),
            ui.activityEventFilter === "all",
            (cx) => handlers.setActivityEvent("all", cx),
          ),
        )
        .children(
          ACTIVITY_EVENTS.map((event) =>
            chipButton(
              t,
              `activity-event-${event}`,
              formatActivityEvent(event, locale),
              ui.activityEventFilter === event,
              (cx) => handlers.setActivityEvent(event, cx),
            ),
          ),
        ),
    );
}

function renderActivityRow(t, entry, index, vm, ui, handlers) {
  const locale = ui.locale ?? DEFAULT_LOCALE;
  const rowKey = activityRowKey(entry, index);
  const expanded = ui.expandedActivityKey === rowKey;
  const hovered = ui.hoveredRow === `act-${rowKey}`;
  const visual = eventVisual(t, entry.event);
  const target = resolveActivityOpenTarget(entry, vm);
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

  return v_flex()
    .id(`act-${rowKey}`)
    .bg(rowBg)
    .cursor_pointer()
    .on_hover((on, cx) => handlers.setHoveredRow(`act-${rowKey}`, on, cx))
    .on_click((_e, cx) => handlers.toggleActivityRow(rowKey, cx))
    .child(
      h_flex()
        .px(10)
        .py(7)
        .gap(8)
        .items_center()
        .child(
          div()
            .flex_none()
            .w(36)
            .text_size(11)
            .text_color(t.dim)
            .child(formatActivityTime(entry.at)),
        )
        .child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t.muted)
            .child(shortRepo(entry.repo)),
        )
        .child(
          h_flex()
            .flex_none()
            .gap(4)
            .items_center()
            .text_size(11)
            .font_medium()
            .text_color(visual.color)
            .child(visual.glyph)
            .child(formatActivityEvent(entry.event, locale)),
        )
        .child(
          div()
            .flex_none()
            .text_size(11.5)
            .font_medium()
            .text_color(t.foreground)
            .child(shortKeyFromWorkId(entry.work_id)),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(11)
            .text_color(t.muted)
            .truncate()
            .child(oneLine(formatActivitySummaryText(entry, locale), 100)),
        )
        .when(Boolean(target), (row) =>
          row.child(
            actionButton(
              t,
              `act-open-${index}`,
              msg(locale, "common.open"),
              false,
              (cx) => {
                if (target.kind === "terminal") {
                  handlers.focusTerminal(target.terminalId);
                } else {
                  handlers.openUrl(target.url, cx);
                }
              },
            ),
          ),
        ),
    )
    .when(expanded, (container) =>
      container.child(
        div()
          .px(10)
          .pb(7)
          .text_size(10.5)
          .text_color(t.dim)
          .truncate()
          .child(formatActivityDetailLine(entry)),
      ),
    );
}

export function renderActivityView(t, vm, ui, handlers) {
  const locale = ui.locale ?? DEFAULT_LOCALE;
  const allEntries = Array.isArray(vm.activity) ? vm.activity : [];
  const visible = filterActivityEntries(allEntries, {
    event: ui.activityEventFilter,
    repo: ui.activityRepoFilter,
  });
  const last24h = countActivityLast24h(visible, ui.nowMs);

  return v_flex()
    .id("activity-view")
    .gap(6)
    .child(renderFilterBar(t, vm, ui, handlers, { last24h }))
    .when(visible.length === 0, (el) =>
      el.child(
        div()
          .rounded(8)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .px(12)
          .py(14)
          .text_size(12)
          .text_color(t.dim)
          .child(
            allEntries.length === 0
              ? msg(locale, "activity.empty")
              : msg(locale, "activity.emptyFiltered"),
          ),
      ),
    )
    .when(visible.length > 0, (el) =>
      el
        .child(
          v_flex()
            .id("activity-list")
            .rounded(8)
            .bg(t.surface)
            .border_1()
            .border_color(t.border)
            .overflow_hidden()
            .children(
              visible.map((entry, index) => {
                const row = renderActivityRow(
                  t,
                  entry,
                  index,
                  vm,
                  ui,
                  handlers,
                );
                return index === 0
                  ? row
                  : div().border_t_1().border_color(t.border).child(row);
              }),
            ),
        )
        .child(
          div()
            .px(2)
            .text_size(10.5)
            .text_color(t.dim)
            .child(msg(locale, "activity.hintExpand")),
        ),
    );
}

import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { Input, Textarea, h_flex, v_flex } from "gpui-base";
import {
  QUICK_LAUNCH_AGENTS,
  QUICK_LAUNCH_MODES,
} from "./quick-launch-model.js";
import { actionButton, chipButton } from "./views.js";
import { div, svg } from "gpui-kit";

function fieldLabel(t, text) {
  return div().text_size(11).font_medium().text_color(t.muted).child(text);
}

function renderProjectChip(t, project, selected, handlers) {
  let el = div()
    .id(`ql-project-${project.id}`)
    .role("button")
    .px(8)
    .py(4)
    .rounded(6)
    .flex_none()
    .border_1()
    .text_size(12)
    .cursor_pointer()
    .when(Boolean(project.detail), (node) => node.tooltip(project.detail))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      handlers.selectProject(project.id, cx);
    });

  if (selected) {
    el = el
      .bg(t.selected)
      .border_color(t.input)
      .font_medium()
      .text_color(t.foreground);
  } else {
    el = el
      .bg(t.surface)
      .border_color(t.border)
      .text_color(t.muted)
      .hover((s) =>
        s.bg(t.hover).border_color(t.input).text_color(t.foreground),
      );
  }
  return el.child(project.name);
}

export function renderQuickLaunchView(t, model, ui, handlers) {
  const locale = model?.locale ?? DEFAULT_LOCALE;
  const projects = Array.isArray(model?.filteredProjects)
    ? model.filteredProjects
    : [];
  const selectedProject = model?.selectedProject ?? null;
  const agent = model?.agent ?? "codex";
  const mode = model?.mode ?? "main";
  const busy = Boolean(ui?.busy);
  const canSubmit = Boolean(selectedProject) && !busy;

  return v_flex()
    .id("cockpit-quick-launch")
    .size_full()
    .min_h(0)
    .p(16)
    .gap(12)
    .bg(t.popover)
    .text_color(t.foreground)
    .text_size(12.5)
    .track_focus(ui.handle)
    .on_key_down((event, cx) => handlers.onKeyDown(event, cx))
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .flex_none()
        .child(
          div()
            .text_size(13.5)
            .font_semibold()
            .text_color(t.foreground)
            .child(msg(locale, "quickLaunch.title")),
        )
        .child(
          div()
            .id("ql-close")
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
            .on_click((_e, cx) => handlers.close(cx))
            .child(svg("mods/workspace-chrome/x.svg").size(12)),
        ),
    )
    .child(
      v_flex()
        .gap(6)
        .flex_none()
        .child(fieldLabel(t, msg(locale, "quickLaunch.project")))
        .child(
          h_flex()
            .id("ql-project-search")
            .h(30)
            .px(8)
            .gap(6)
            .items_center()
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(ui.projectSearchFocused ? t.muted : t.border)
            .cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(
              svg("mods/workspace-chrome/search.svg")
                .size(12)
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
                  Input.new(ui.projectSearchInput)
                    .h_full()
                    .text_size(12)
                    .text_color(t.foreground),
                ),
            ),
        )
        .when(projects.length === 0, (section) =>
          section.child(
            div()
              .id("ql-project-empty")
              .px(4)
              .py(4)
              .text_size(11.5)
              .text_color(t.dim)
              .child(msg(locale, "quickLaunch.noProjects")),
          ),
        )
        .when(projects.length > 0, (section) =>
          section.child(
            h_flex()
              .id("ql-project-list")
              .gap(5)
              .flex_wrap()
              .items_center()
              .children(
                projects.map((project) =>
                  renderProjectChip(
                    t,
                    project,
                    selectedProject?.id === project.id,
                    handlers,
                  ),
                ),
              ),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(16)
        .flex_wrap()
        .items_center()
        .flex_none()
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(fieldLabel(t, msg(locale, "quickLaunch.agent")))
            .children(
              QUICK_LAUNCH_AGENTS.map((entry) =>
                chipButton(
                  t,
                  `ql-agent-${entry.id}`,
                  entry.label,
                  agent === entry.id,
                  (cx) => handlers.selectAgent(entry.id, cx),
                ),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(fieldLabel(t, msg(locale, "quickLaunch.folder")))
            .children(
              QUICK_LAUNCH_MODES.map((entry) =>
                chipButton(
                  t,
                  `ql-mode-${entry}`,
                  msg(
                    locale,
                    entry === "main"
                      ? "quickLaunch.modeMain"
                      : "quickLaunch.modeWorktree",
                  ),
                  mode === entry,
                  (cx) => handlers.selectMode(entry, cx),
                ),
              ),
            ),
        ),
    )
    .when(mode === "worktree", (panel) =>
      panel.child(
        v_flex()
          .gap(4)
          .flex_none()
          .child(fieldLabel(t, msg(locale, "quickLaunch.branch")))
          .child(
            h_flex()
              .id("ql-branch-input")
              .h(28)
              .px(8)
              .items_center()
              .rounded(6)
              .bg(t.background)
              .border_1()
              .border_color(ui.branchFocused ? t.muted : t.border)
              .cursor_text()
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .h_full()
                  .flex()
                  .items_center()
                  .child(
                    Input.new(ui.branchInput)
                      .h_full()
                      .text_size(12)
                      .text_color(t.foreground),
                  ),
              ),
          ),
      ),
    )
    .child(
      v_flex()
        .gap(4)
        .flex_1()
        .min_h(0)
        .child(fieldLabel(t, msg(locale, "quickLaunch.prompt")))
        .child(
          div()
            .id("ql-prompt-input")
            .flex_1()
            .min_h(64)
            .p(6)
            .rounded(6)
            .bg(t.background)
            .border_1()
            .border_color(ui.promptFocused ? t.muted : t.border)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(
              Textarea.new(ui.promptInput)
                .size_full()
                .text_size(12)
                .text_color(t.foreground),
            ),
        ),
    )
    .when(Boolean(ui?.error), (panel) =>
      panel.child(
        div()
          .id("ql-error")
          .px(8)
          .py(6)
          .rounded(6)
          .flex_none()
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .text_size(11.5)
          .text_color(t.blocked)
          .child(ui.error),
      ),
    )
    .child(
      h_flex()
        .gap(8)
        .items_center()
        .justify_between()
        .flex_none()
        .child(
          div()
            .text_size(11)
            .text_color(t.dim)
            .child(msg(locale, "quickLaunch.hint")),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(
              actionButton(
                t,
                "ql-cancel",
                msg(locale, "common.cancel"),
                busy,
                (cx) => handlers.close(cx),
              ),
            )
            .child(
              actionButton(
                t,
                "ql-submit",
                busy
                  ? msg(locale, "launch.launching")
                  : msg(locale, "launch.launch"),
                !canSubmit,
                (cx) => handlers.submit(cx),
                true,
              ),
            ),
        ),
    );
}

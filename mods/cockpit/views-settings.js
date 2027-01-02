import { DEFAULT_LOCALE, msg, normalizeLocale } from "./i18n.js";
import { buildFeedbackViewModel } from "./feedback-model.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { renderSecondaryBackBar } from "./views-header.js";
import { shortRepo } from "./model.js";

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

function sectionHeader(t, id, label, count = null) {
  let el = h_flex()
    .id(id)
    .px(2)
    .pt(8)
    .pb(4)
    .gap(6)
    .flex_none()
    .items_center()
    .text_size(11)
    .font_medium()
    .child(div().text_color(t.muted).child(label));
  if (count !== null) {
    el = el.child(div().text_color(t.dim).child(String(count)));
  }
  return el;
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

function capacityStepper(
  t,
  { decId, incId, valueId, active, maxActive, busy, onChange },
) {
  return h_flex()
    .gap(4)
    .flex_none()
    .items_center()
    .child(
      stepButton(t, decId, "−", busy || maxActive <= 0, (cx) =>
        onChange(Math.max(0, maxActive - 1), cx),
      ),
    )
    .child(
      div()
        .id(valueId)
        .px(2)
        .text_size(11.5)
        .text_color(t.muted)
        .child(`${active}/${maxActive}`),
    )
    .child(
      stepButton(t, incId, "+", busy, (cx) => onChange(maxActive + 1, cx)),
    );
}

function formatToggleLabel(name, enabled, pending) {
  const stateText = enabled ? "ON" : "OFF";
  return `${name} ${stateText}${pending ? "…" : ""}`;
}

function busyTooltip(locale, pending) {
  return pending
    ? msg(locale, "header.confirming")
    : msg(locale, "header.configUpdating");
}

function buildReviewLockedTooltip(locale, isPublic, isUntrusted) {
  if (isPublic && isUntrusted) {
    return msg(locale, "settings.autoReviewPublicUntrustedTip");
  }
  if (isPublic) {
    return msg(locale, "settings.autoReviewPublicTip");
  }
  return msg(locale, "settings.autoReviewUntrustedTip");
}

function buildRepoToggles(repo, cap, locale, busyConfig) {
  const busyCfg = Boolean(busyConfig);
  const isPublic = Boolean(cap?.public);
  const isUntrusted = cap?.trusted === false;
  const isBitbucket = typeof cap?.forge === "string" && cap.forge !== "github";

  const ticketsKey = `repo.${repo}.auto_tickets`;
  const ticketsEnabled = Boolean(cap?.auto_tickets);
  const ticketsPending = busyConfig === `cfg:${ticketsKey}`;

  const reviewKey = `repo.${repo}.auto_review`;
  const reviewLocked = isPublic || isUntrusted;
  const reviewEnabled = !reviewLocked && Boolean(cap?.auto_review);
  const reviewPending = !reviewLocked && busyConfig === `cfg:${reviewKey}`;

  const rebaseKey = `repo.${repo}.auto_rebase`;
  const rebaseLocked = isUntrusted;
  const rebaseEnabled = !rebaseLocked && Boolean(cap?.auto_rebase);
  const rebasePending = !rebaseLocked && busyConfig === `cfg:${rebaseKey}`;

  const mergeKey = `repo.${repo}.auto_merge`;
  const mergeLocked = isBitbucket;
  const mergeEnabled = !mergeLocked && Boolean(cap?.auto_merge);
  const mergePending = !mergeLocked && busyConfig === `cfg:${mergeKey}`;

  return [
    {
      configKey: ticketsKey,
      disabled: busyCfg,
      enabled: ticketsEnabled,
      field: "auto_tickets",
      id: `settings-auto-tickets-${repo}`,
      label: formatToggleLabel(
        msg(locale, "settings.autoTickets"),
        ticketsEnabled,
        ticketsPending,
      ),
      locked: false,
      nextValue: !ticketsEnabled,
      pending: ticketsPending,
      tooltip: busyCfg
        ? busyTooltip(locale, ticketsPending)
        : msg(locale, "settings.autoTicketsTip"),
    },
    {
      configKey: reviewKey,
      disabled: reviewLocked || busyCfg,
      enabled: reviewEnabled,
      field: "auto_review",
      id: `settings-auto-review-${repo}`,
      label: formatToggleLabel(
        msg(locale, "settings.autoReview"),
        reviewEnabled,
        reviewPending,
      ),
      locked: reviewLocked,
      nextValue: !reviewEnabled,
      pending: reviewPending,
      tooltip: reviewLocked
        ? buildReviewLockedTooltip(locale, isPublic, isUntrusted)
        : busyCfg
          ? busyTooltip(locale, reviewPending)
          : msg(locale, "settings.autoReviewTip"),
    },
    {
      configKey: rebaseKey,
      disabled: rebaseLocked || busyCfg,
      enabled: rebaseEnabled,
      field: "auto_rebase",
      id: `settings-auto-rebase-${repo}`,
      label: formatToggleLabel(
        msg(locale, "settings.autoRebase"),
        rebaseEnabled,
        rebasePending,
      ),
      locked: rebaseLocked,
      nextValue: !rebaseEnabled,
      pending: rebasePending,
      tooltip: rebaseLocked
        ? msg(locale, "settings.autoRebaseUntrustedTip")
        : busyCfg
          ? busyTooltip(locale, rebasePending)
          : msg(locale, "settings.autoRebaseTip"),
    },
    {
      configKey: mergeKey,
      disabled: mergeLocked || busyCfg,
      enabled: mergeEnabled,
      field: "auto_merge",
      id: `settings-auto-merge-${repo}`,
      label: formatToggleLabel(
        msg(locale, "settings.autoMerge"),
        mergeEnabled,
        mergePending,
      ),
      locked: mergeLocked,
      nextValue: !mergeEnabled,
      pending: mergePending,
      tooltip: mergeLocked
        ? msg(locale, "settings.autoMergeBitbucketTip")
        : busyCfg
          ? busyTooltip(locale, mergePending)
          : msg(locale, "settings.autoMergeTip"),
    },
  ];
}

export function buildSettingsModel(vm, ui = {}) {
  const locale = normalizeLocale(ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE);
  const busyConfig = ui?.busyConfig ?? null;
  const busyCfg = Boolean(busyConfig);
  const capacity = vm?.state?.capacity ?? {};
  const globalActive = capacity.active ?? 0;
  const globalMax = capacity.max_active ?? 0;
  const paused = Boolean(vm?.state?.paused);
  const pendingPause = busyConfig === "cfg:paused";
  const automationLabel = pendingPause
    ? paused
      ? msg(locale, "header.pausing")
      : msg(locale, "header.autoStarting")
    : paused
      ? msg(locale, "header.paused")
      : msg(locale, "header.auto");
  const automationTooltip = busyCfg
    ? busyTooltip(locale, pendingPause)
    : paused
      ? msg(locale, "header.autoPausedTip")
      : msg(locale, "header.autoActiveTip");

  const repos = Object.entries(capacity.repos ?? {}).map(([repo, cap]) => {
    const isPublic = Boolean(cap?.public);
    const isUntrusted = cap?.trusted === false;
    const isBitbucket =
      typeof cap?.forge === "string" && cap.forge !== "github";
    const badges = [
      ...(isPublic ? [msg(locale, "common.public")] : []),
      ...(isUntrusted ? [msg(locale, "settings.untrusted")] : []),
      ...(isBitbucket ? [msg(locale, "settings.bitbucket")] : []),
    ];
    return {
      active: cap?.active ?? 0,
      badges,
      checkout: typeof cap?.checkout === "string" ? cap.checkout : null,
      maxActive: cap?.max_active ?? 0,
      repo,
      shortName: shortRepo(repo),
      toggles: buildRepoToggles(repo, cap, locale, busyConfig),
    };
  });

  const feedbackVm = vm?.feedback ?? buildFeedbackViewModel(vm?.state);
  const cockpitRepo = feedbackVm.targets.cockpit_repo;
  const harnessRepo = feedbackVm.targets.harness_repo;
  const feedbackMode = feedbackVm.mode === "auto" ? "auto" : "manual";
  const pendingFeedbackMode = busyConfig === "cfg:feedback.mode";

  return {
    busyCfg,
    feedback: {
      cockpit: {
        configured: true,
        label: msg(locale, "settings.cockpitRepo"),
        tooltip: cockpitRepo,
        value: cockpitRepo,
      },
      harness: {
        configured: Boolean(harnessRepo),
        label: msg(locale, "settings.harnessRepo"),
        tooltip: harnessRepo ?? msg(locale, "settings.feedbackConfigTip"),
        value: harnessRepo ?? msg(locale, "settings.notConfigured"),
      },
      mode: {
        busy: busyCfg,
        current: feedbackMode,
        label: msg(locale, "feedback.modeLabel"),
        options: [
          {
            active: feedbackMode === "manual",
            id: "settings-feedback-mode-manual",
            label: `${msg(locale, "feedback.modeManual")}${pendingFeedbackMode && feedbackMode === "manual" ? "…" : ""}`,
            tooltip: busyCfg
              ? busyTooltip(locale, pendingFeedbackMode)
              : msg(locale, "feedback.modeManualTip"),
            value: "manual",
          },
          {
            active: feedbackMode === "auto",
            id: "settings-feedback-mode-auto",
            label: `${msg(locale, "feedback.modeAuto")}${pendingFeedbackMode && feedbackMode === "auto" ? "…" : ""}`,
            tooltip: busyCfg
              ? busyTooltip(locale, pendingFeedbackMode)
              : msg(locale, "feedback.modeAutoTip"),
            value: "auto",
          },
        ],
        pending: pendingFeedbackMode,
      },
    },
    general: {
      automation: {
        busy: busyCfg,
        label: automationLabel,
        nextPaused: !paused,
        paused,
        pending: pendingPause,
        rowLabel: msg(locale, "settings.automation"),
        tooltip: automationTooltip,
      },
      capacity: {
        active: globalActive,
        busy: busyCfg,
        label: `${globalActive}/${globalMax}`,
        maxActive: globalMax,
        rowLabel: msg(locale, "settings.globalCapacity"),
      },
    },
    locale,
    repos,
  };
}

function renderRepoToggle(t, toggle, handlers) {
  let el = div()
    .id(toggle.id)
    .role("button")
    .px(6)
    .py(2)
    .rounded(5)
    .flex_none()
    .text_size(11)
    .tooltip(toggle.tooltip)
    .text_color(
      toggle.locked
        ? t.dim
        : toggle.pending || toggle.enabled
          ? t.muted
          : t.dim,
    );

  if (toggle.locked) {
    el = el.opacity(0.45);
  } else if (toggle.disabled) {
    el = el.opacity(0.55);
  } else {
    el = el
      .when(toggle.enabled, (node) => node.bg(t.raised).font_medium())
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        handlers.setConfig(toggle.configKey, toggle.nextValue, cx);
      });
  }
  return el.child(toggle.label);
}

function renderGeneralSection(t, model, handlers) {
  const { automation, capacity } = model.general;
  const dotColor = automation.paused && !automation.pending ? t.dim : t.muted;
  const autoTextColor =
    automation.paused && !automation.pending ? t.dim : t.muted;

  return v_flex()
    .child(
      sectionHeader(
        t,
        "sec-settings-general",
        msg(model.locale, "settings.general"),
      ),
    )
    .child(
      groupCard(t, [
        h_flex()
          .id("settings-global-capacity")
          .px(12)
          .py(8)
          .gap(8)
          .items_center()
          .justify_between()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12.5)
              .font_medium()
              .text_color(t.foreground)
              .child(capacity.rowLabel),
          )
          .child(
            capacityStepper(t, {
              active: capacity.active,
              busy: capacity.busy,
              decId: "settings-cap-global-dec",
              incId: "settings-cap-global-inc",
              maxActive: capacity.maxActive,
              onChange: (nextMax, cx) =>
                handlers.setConfig("max_active", nextMax, cx),
              valueId: "settings-cap-global-value",
            }),
          ),
        h_flex()
          .id("settings-automation")
          .px(12)
          .py(8)
          .gap(8)
          .items_center()
          .justify_between()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(12.5)
              .font_medium()
              .text_color(t.foreground)
              .child(automation.rowLabel),
          )
          .child(
            h_flex()
              .id("settings-toggle-pause")
              .role("button")
              .px(7)
              .py(3)
              .gap(5)
              .rounded(5)
              .flex_none()
              .items_center()
              .text_size(11.5)
              .text_color(autoTextColor)
              .tooltip(automation.tooltip)
              .when(!automation.paused && !automation.busy, (el) =>
                el.bg(t.raised).font_medium(),
              )
              .when(automation.busy, (el) => el.opacity(0.55))
              .when(!automation.busy, (el) =>
                el
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    handlers.setConfig("paused", automation.nextPaused, cx);
                  }),
              )
              .child(div().size(5).rounded(3).flex_none().bg(dotColor))
              .child(automation.label),
          ),
      ]),
    );
}

function renderRepoBlock(t, entry, model, ui, handlers) {
  const rowId = `settings-repo-${entry.repo}`;
  const hovered = ui?.hoveredRow === rowId;
  return v_flex()
    .id(rowId)
    .px(12)
    .py(9)
    .gap(6)
    .on_hover((on, cx) => handlers.setHoveredRow?.(rowId, on, cx))
    .child(
      h_flex()
        .gap(8)
        .items_center()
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
                .tooltip(entry.repo)
                .child(entry.shortName),
            )
            .children(
              entry.badges.map((tag) =>
                div().flex_none().text_size(10.5).text_color(t.dim).child(tag),
              ),
            )
            .when(
              hovered && typeof handlers.openQuickLaunchForRepo === "function",
              (row) =>
                row.child(
                  div()
                    .id(`settings-repo-quick-launch-${entry.repo}`)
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
                      msg(model.locale, "quickLaunch.openForProject", {
                        project: entry.shortName,
                      }),
                    )
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      handlers.openQuickLaunchForRepo(entry, cx);
                    })
                    .child("+"),
                ),
            ),
        )
        .child(
          capacityStepper(t, {
            active: entry.active,
            busy: model.busyCfg,
            decId: `settings-cap-${entry.repo}-dec`,
            incId: `settings-cap-${entry.repo}-inc`,
            maxActive: entry.maxActive,
            onChange: (nextMax, cx) =>
              handlers.setConfig(`repo.${entry.repo}.max_active`, nextMax, cx),
            valueId: `settings-cap-${entry.repo}-value`,
          }),
        ),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_wrap()
        .items_center()
        .children(
          entry.toggles.map((toggle) => renderRepoToggle(t, toggle, handlers)),
        ),
    );
}

function renderReposSection(t, model, ui, handlers) {
  return v_flex()
    .child(
      sectionHeader(
        t,
        "sec-settings-repos",
        msg(model.locale, "settings.repos"),
        model.repos.length,
      ),
    )
    .when(model.repos.length === 0, (sec) =>
      sec.child(
        div()
          .rounded(8)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .px(12)
          .py(12)
          .text_size(12)
          .text_color(t.dim)
          .child(msg(model.locale, "settings.noRepos")),
      ),
    )
    .when(model.repos.length > 0, (sec) =>
      sec.child(
        groupCard(
          t,
          model.repos.map((entry) =>
            renderRepoBlock(t, entry, model, ui, handlers),
          ),
        ),
      ),
    );
}

function renderFeedbackRow(t, id, row) {
  return h_flex()
    .id(id)
    .px(12)
    .py(8)
    .gap(8)
    .items_center()
    .justify_between()
    .child(
      div()
        .flex_none()
        .text_size(12)
        .font_medium()
        .text_color(t.foreground)
        .child(row.label),
    )
    .child(
      div()
        .id(`${id}-value`)
        .flex_1()
        .min_w(0)
        .truncate()
        .text_right()
        .text_size(11.5)
        .text_color(row.configured ? t.muted : t.dim)
        .tooltip(row.tooltip)
        .child(row.value),
    );
}

function renderFeedbackModeOption(t, option, busy, handlers) {
  let el = div()
    .id(option.id)
    .role("button")
    .px(7)
    .py(2)
    .rounded(5)
    .flex_none()
    .text_size(11)
    .tooltip(option.tooltip)
    .text_color(option.active ? t.foreground : t.dim);
  if (option.active) {
    el = el.bg(t.raised).font_medium();
  }
  if (busy) {
    el = el.opacity(0.55);
  } else if (!option.active) {
    el = el
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        handlers.setConfig("feedback.mode", option.value, cx);
      });
  }
  return el.child(option.label);
}

function renderFeedbackModeRow(t, mode, handlers) {
  return h_flex()
    .id("settings-feedback-mode")
    .px(12)
    .py(8)
    .gap(8)
    .items_center()
    .justify_between()
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(12)
        .font_medium()
        .text_color(t.foreground)
        .child(mode.label),
    )
    .child(
      h_flex()
        .gap(4)
        .flex_none()
        .items_center()
        .children(
          mode.options.map((option) =>
            renderFeedbackModeOption(t, option, mode.busy, handlers),
          ),
        ),
    );
}

function renderFeedbackReposSection(t, model, handlers) {
  return v_flex()
    .child(
      sectionHeader(
        t,
        "sec-settings-feedback",
        msg(model.locale, "settings.feedback"),
      ),
    )
    .child(
      groupCard(t, [
        renderFeedbackModeRow(t, model.feedback.mode, handlers),
        renderFeedbackRow(
          t,
          "settings-feedback-cockpit",
          model.feedback.cockpit,
        ),
        renderFeedbackRow(
          t,
          "settings-feedback-harness",
          model.feedback.harness,
        ),
      ]),
    );
}

export function renderSettingsView(t, vm, ui, handlers) {
  const model = buildSettingsModel(vm, ui);
  return v_flex()
    .id("settings-view")
    .gap(6)
    .child(
      renderSecondaryBackBar(t, {
        locale: model.locale,
        onBack: (cx) => handlers.closeSecondary(cx),
        title: msg(model.locale, "header.settings"),
      }),
    )
    .child(renderGeneralSection(t, model, handlers))
    .child(renderReposSection(t, model, ui, handlers))
    .child(renderFeedbackReposSection(t, model, handlers));
}

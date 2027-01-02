import { div } from "gpui-kit";
import { Input, Textarea, h_flex, v_flex } from "gpui-base";
import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { shortRepo } from "./model.js";
import {
  availableFeedbackTargetRepos,
  feedbackTargetsForDraft,
  formatFeedbackAutoAttachedSummary,
  formatFeedbackCandidateSentence,
} from "./feedback-model.js";

function fbButton(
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

function targetOptionLabel(option, locale) {
  if (option.id === "cockpit") {
    return msg(locale, "feedback.targetCockpit", { repo: option.repo });
  }
  if (option.id === "harness") {
    return option.available
      ? msg(locale, "feedback.targetHarness", { repo: option.repo })
      : msg(locale, "feedback.targetHarnessUnconfigured");
  }
  return msg(locale, "feedback.targetCurrentRepo", {
    repo: option.repo ?? "",
  });
}

function renderTargetOption(t, option, selected, disabled, locale, onSelect) {
  const marker = selected ? "(•)" : "( )";
  let row = h_flex()
    .id(`fb-target-${option.id}`)
    .px(8)
    .py(4)
    .gap(6)
    .rounded(5)
    .items_center()
    .border_1()
    .border_color(selected ? t.foreground : t.border)
    .bg(selected ? t.selected : t.background)
    .text_size(11.5)
    .text_color(!option.available ? t.dim : selected ? t.foreground : t.muted)
    .child(div().flex_none().font_medium().child(marker))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .child(targetOptionLabel(option, locale)),
    );
  if (!option.available || disabled) {
    row = row.opacity(0.5);
  } else {
    row = row
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onSelect(option.id, cx);
      });
  }
  return row;
}

export function renderFeedbackInlineForm(t, vm, ui, handlers, anchorKey) {
  const draft = ui.feedbackDraft;
  if (!draft || draft.key !== anchorKey) return null;
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const options = feedbackTargetsForDraft(
    draft,
    vm?.feedback,
    vm?.state,
  ).filter((option) => option.id !== "current_repo" || option.available);
  const anyBusy = Boolean(ui.busyAction);
  const creating = ui.busyAction === `feedback:create:${draft.fingerprint}`;
  const titleEmpty = (ui.feedbackTitleDraft ?? "").trim().length === 0;
  const busyReason = anyBusy ? msg(locale, "block.actionInProgress") : null;
  const autoAttached = formatFeedbackAutoAttachedSummary(draft);

  return div()
    .px(12)
    .pb(10)
    .child(
      v_flex()
        .id(`fb-form-${draft.fingerprint}`)
        .p(10)
        .gap(8)
        .rounded(8)
        .bg(t.popover)
        .border_1()
        .border_color(t.input)
        .child(
          v_flex()
            .gap(4)
            .child(
              div()
                .text_size(11)
                .font_medium()
                .text_color(t.dim)
                .child(msg(locale, "feedback.targetLabel")),
            )
            .children(
              options.map((option) =>
                renderTargetOption(
                  t,
                  option,
                  draft.target === option.id,
                  anyBusy,
                  locale,
                  (targetId, cx) => handlers.setFeedbackTarget(targetId, cx),
                ),
              ),
            ),
        )
        .child(
          v_flex()
            .gap(4)
            .child(
              div()
                .text_size(11)
                .font_medium()
                .text_color(t.dim)
                .child(msg(locale, "feedback.titleLabel")),
            )
            .child(
              Input.new(ui.feedbackTitleInput)
                .w_full()
                .text_size(12)
                .text_color(t.foreground),
            ),
        )
        .child(
          v_flex()
            .gap(4)
            .child(
              div()
                .text_size(11)
                .font_medium()
                .text_color(t.dim)
                .child(msg(locale, "feedback.noteLabel")),
            )
            .child(
              Textarea.new(ui.feedbackNoteInput)
                .w_full()
                .h(46)
                .text_size(11.5)
                .text_color(t.foreground),
            ),
        )
        .when(autoAttached.length > 0, (box) =>
          box.child(
            div()
              .text_size(10.5)
              .line_height(1.35)
              .text_color(t.dim)
              .child(
                msg(locale, "feedback.autoAttached", { fields: autoAttached }),
              ),
          ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .justify_end()
            .child(
              fbButton(
                t,
                `fb-cancel-${draft.fingerprint}`,
                msg(locale, "common.cancel"),
                anyBusy,
                (cx) => handlers.cancelFeedback(cx),
                false,
                busyReason,
              ),
            )
            .child(
              fbButton(
                t,
                `fb-create-${draft.fingerprint}`,
                creating
                  ? msg(locale, "feedback.creating")
                  : msg(locale, "feedback.create"),
                anyBusy || titleEmpty,
                (cx) => handlers.submitFeedbackCreate(cx),
                true,
                busyReason,
              ),
            ),
        ),
    );
}

export function renderCreatedFeedbackBanner(t, created, locale, handlers) {
  return h_flex()
    .id("fb-created-banner")
    .px(10)
    .py(7)
    .gap(8)
    .rounded(7)
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .items_center()
    .child(div().size(6).rounded(3).flex_none().bg(t.muted))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(
          div()
            .text_size(11.5)
            .font_medium()
            .text_color(t.foreground)
            .truncate()
            .child(
              msg(locale, "feedback.created", {
                repo: shortRepo(created.targetRepo),
              }),
            ),
        )
        .child(
          div()
            .text_size(10.5)
            .text_color(t.dim)
            .truncate()
            .child(created.issueUrl),
        ),
    )
    .child(
      fbButton(
        t,
        "fb-open-created",
        msg(locale, "feedback.openLink"),
        false,
        (cx) => handlers.openUrl(created.issueUrl, cx),
        true,
      ),
    )
    .child(
      div()
        .id("fb-dismiss-created")
        .px(4)
        .py(2)
        .rounded(4)
        .cursor_pointer()
        .text_size(11)
        .text_color(t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => handlers.clearLastCreatedFeedback(cx))
        .child("×"),
    );
}

function renderFeedbackSentence(t, candidate, sentence, handlers) {
  if (sentence.linkLabel.length === 0) {
    return div()
      .id(`fb-sentence-${candidate.fingerprint}`)
      .flex_1()
      .min_w(0)
      .text_size(12)
      .line_height(1.4)
      .text_color(t.foreground)
      .child(sentence.fullText);
  }
  const hasLeadingComma = sentence.suffix.startsWith(", ");
  const trailingPunct = hasLeadingComma ? "," : "";
  const restSuffix = hasLeadingComma
    ? sentence.suffix.slice(2)
    : sentence.suffix;

  const linkNode = sentence.linkUrl
    ? div()
        .id(`fb-link-${candidate.fingerprint}`)
        .role("link")
        .flex_none()
        .font_medium()
        .text_color(t.foreground)
        .underline()
        .cursor_pointer()
        .tooltip(sentence.linkUrl)
        .hover((s) => s.text_color(t.muted))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          handlers.openUrl?.(sentence.linkUrl, cx);
        })
        .child(sentence.linkLabel)
    : div().flex_none().font_medium().child(sentence.linkLabel);

  return h_flex()
    .id(`fb-sentence-${candidate.fingerprint}`)
    .flex_1()
    .min_w(0)
    .flex_wrap()
    .items_baseline()
    .gap_x(3)
    .text_size(12)
    .line_height(1.4)
    .text_color(t.foreground)
    .child(
      h_flex()
        .flex_none()
        .items_baseline()
        .when(sentence.prefix.length > 0, (el) =>
          el.child(div().flex_none().child(sentence.prefix)),
        )
        .child(linkNode)
        .when(trailingPunct.length > 0, (el) =>
          el.child(div().flex_none().child(trailingPunct)),
        ),
    )
    .when(restSuffix.length > 0, (el) =>
      el.child(div().min_w(0).child(restSuffix)),
    );
}

function renderFeedbackTargetPicker(t, vm, candidate, ui, handlers, locale) {
  const repos = availableFeedbackTargetRepos(
    candidate,
    vm?.feedback,
    vm?.state,
  );
  const anyBusy = Boolean(ui.busyAction || ui.busyConfig);
  const busyReason = anyBusy ? msg(locale, "block.actionInProgress") : null;

  return div()
    .px(12)
    .pb(10)
    .child(
      v_flex()
        .id(`fb-target-picker-${candidate.fingerprint}`)
        .p(9)
        .gap(7)
        .rounded(7)
        .bg(t.popover)
        .border_1()
        .border_color(t.input)
        .child(
          div()
            .text_size(11.5)
            .text_color(t.muted)
            .child(msg(locale, "feedback.chooseTargetPrompt")),
        )
        .child(
          h_flex()
            .gap(6)
            .flex_wrap()
            .items_center()
            .children(
              repos.map((repo) =>
                fbButton(
                  t,
                  `fb-pick-target-${repo}`,
                  repo,
                  anyBusy,
                  (cx) =>
                    handlers.chooseFeedbackTargetAndNote?.(candidate, repo, cx),
                  false,
                  busyReason,
                ),
              ),
            )
            .child(
              fbButton(
                t,
                `fb-pick-cancel-${candidate.fingerprint}`,
                msg(locale, "common.cancel"),
                anyBusy,
                (cx) => handlers.cancelFeedbackTargetPicker?.(cx),
                false,
                busyReason,
              ),
            ),
        ),
    );
}

function discreetDismissButton(t, id, label, disabled, onClick, tooltip) {
  let el = div()
    .id(id)
    .role("button")
    .h(22)
    .px(6)
    .rounded(4)
    .flex()
    .items_center()
    .justify_center()
    .flex_none()
    .text_size(11)
    .text_color(t.dim);
  if (tooltip) el = el.tooltip(tooltip);
  if (disabled) {
    el = el.opacity(0.45);
  } else {
    el = el
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick?.(cx);
      });
  }
  return el.child(label);
}

export function renderFeedbackCandidateRow(t, vm, candidate, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const rowId = `fb-cand-${candidate.fingerprint}`;
  const hovered = ui?.hoveredRow === rowId;
  const pickerOpen =
    ui?.feedbackTargetPicker?.fingerprint === candidate.fingerprint;
  const creating = ui.busyAction === `feedback:create:${candidate.fingerprint}`;
  const dismissing =
    ui.busyAction === `feedback:dismiss:${candidate.fingerprint}`;
  const anyBusy = Boolean(ui.busyAction);
  const busyReason = anyBusy ? msg(locale, "block.actionInProgress") : null;
  const sentence = formatFeedbackCandidateSentence(
    candidate,
    vm?.state,
    locale,
  );
  const showDismiss = hovered || dismissing;

  return v_flex()
    .id(rowId)
    .bg(pickerOpen || dismissing || creating ? t.selected : t.surface)
    .on_hover((on, cx) => handlers.setHoveredRow?.(rowId, on, cx))
    .child(
      h_flex()
        .px(12)
        .py(8)
        .gap(8)
        .items_center()
        .child(renderFeedbackSentence(t, candidate, sentence, handlers))
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .flex_none()
            .when(showDismiss, (actions) =>
              actions.child(
                discreetDismissButton(
                  t,
                  `fb-dismiss-${candidate.fingerprint}`,
                  dismissing
                    ? msg(locale, "feedback.dismissing")
                    : msg(locale, "feedback.dismiss"),
                  anyBusy,
                  (cx) => handlers.dismissFeedbackCandidate?.(candidate, cx),
                  anyBusy ? busyReason : msg(locale, "feedback.dismissTip"),
                ),
              ),
            )
            .child(
              fbButton(
                t,
                `fb-note-${candidate.fingerprint}`,
                creating
                  ? msg(locale, "feedback.noting")
                  : msg(locale, "feedback.noteAction"),
                anyBusy,
                (cx) => handlers.noteFeedbackCandidate?.(candidate, cx),
                false,
                busyReason,
              ),
            ),
        ),
    )
    .when(pickerOpen, (el) =>
      el.child(
        renderFeedbackTargetPicker(t, vm, candidate, ui, handlers, locale),
      ),
    );
}

export function renderFeedbackSection(t, vm, ui, handlers) {
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const candidates = vm?.feedback?.candidates ?? [];
  const created = ui.lastCreatedFeedback ?? null;
  if (candidates.length === 0 && !created) return null;

  return v_flex()
    .gap(6)
    .when(Boolean(created), (col) =>
      col.child(renderCreatedFeedbackBanner(t, created, locale, handlers)),
    )
    .when(candidates.length > 0, (col) =>
      col
        .child(
          h_flex()
            .id("sec-feedback")
            .px(2)
            .pt(6)
            .pb(4)
            .gap(6)
            .items_center()
            .child(
              div()
                .text_size(11)
                .font_medium()
                .text_color(t.dim)
                .child(msg(locale, "feedback.section")),
            )
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(`(${candidates.length})`),
            ),
        )
        .child(
          v_flex()
            .rounded(8)
            .bg(t.surface)
            .border_1()
            .border_color(t.border)
            .overflow_hidden()
            .children(
              candidates.map((candidate, idx) => {
                const row = renderFeedbackCandidateRow(
                  t,
                  vm,
                  candidate,
                  ui,
                  handlers,
                );
                return idx === 0
                  ? row
                  : div().border_t_1().border_color(t.border).child(row);
              }),
            ),
        ),
    );
}

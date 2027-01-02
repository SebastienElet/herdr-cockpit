import { div } from "gpui-kit";
import { Input, Textarea, h_flex, v_flex } from "gpui-base";
import { DEFAULT_LOCALE, msg } from "./i18n.js";
import { shortRepo } from "./model.js";
import {
  availableFeedbackTargetRepos,
  feedbackPreviewInputKey,
  feedbackTargetsForDraft,
  formatFeedbackCandidateSentence,
} from "./feedback-model.js";
import { actionButton, discreetLink } from "./views.js";

function targetOptionLabel(option, locale) {
  if (option.id === "cockpit") {
    return msg(locale, "feedback.targetCockpit", { repo: option.repo });
  }
  return option.available
    ? msg(locale, "feedback.targetHarness", { repo: option.repo })
    : msg(locale, "feedback.targetHarnessUnconfigured");
}

function publicBadge(t, id, locale) {
  return div()
    .id(id)
    .px(6)
    .py(1)
    .rounded(4)
    .flex_none()
    .bg(t.raised)
    .text_size(11)
    .font_medium()
    .text_color(t.foreground)
    .child(msg(locale, "feedback.publicBadge"));
}

function renderTargetOption(t, option, selected, disabled, locale, onSelect) {
  const marker = selected ? "(•)" : "( )";
  let row = h_flex()
    .id(`fb-target-${option.id}`)
    .role("button")
    .px(8)
    .py(4)
    .gap(6)
    .rounded(5)
    .items_center()
    .when(selected, (el) => el.bg(t.selected))
    .text_size(11.5)
    .text_color(!option.available ? t.dim : selected ? t.foreground : t.muted)
    .child(div().flex_none().font_medium().child(marker))
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .child(targetOptionLabel(option, locale)),
    )
    .when(option.available && option.isPublic, (el) =>
      el.child(publicBadge(t, `fb-target-public-${option.id}`, locale)),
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

function renderFeedbackPreviewBox(t, draft, preview, locale) {
  return v_flex()
    .id(`fb-preview-${draft.fingerprint}`)
    .p(8)
    .gap(5)
    .rounded(6)
    .bg(t.background)
    .child(
      h_flex()
        .id(`fb-preview-header-${draft.fingerprint}`)
        .gap(6)
        .items_center()
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(t.dim)
            .child(
              msg(locale, "feedback.previewHeader", {
                repo: preview.targetRepo,
              }),
            ),
        )
        .when(preview.targetPublic, (row) =>
          row.child(
            publicBadge(t, `fb-preview-public-${draft.fingerprint}`, locale),
          ),
        ),
    )
    .child(
      div()
        .id(`fb-preview-title-${draft.fingerprint}`)
        .text_size(12)
        .font_medium()
        .text_color(t.foreground)
        .child(preview.title),
    )
    .child(
      div()
        .id(`fb-preview-body-${draft.fingerprint}`)
        .text_size(11.5)
        .line_height(1.38)
        .text_color(t.muted)
        .child(preview.body),
    );
}

function renderFeedbackPreviewStatus(t, draft, status, error, locale) {
  const isError = status === "error";
  return div()
    .id(
      isError
        ? `fb-preview-error-${draft.fingerprint}`
        : `fb-preview-loading-${draft.fingerprint}`,
    )
    .p(8)
    .rounded(6)
    .bg(t.background)
    .text_size(11.5)
    .text_color(t.dim)
    .child(
      isError
        ? error || msg(locale, "feedback.previewUnavailable")
        : msg(locale, "feedback.previewLoading"),
    );
}

export function renderFeedbackInlineForm(t, vm, ui, handlers, anchorKey) {
  const draft = ui.feedbackDraft;
  if (!draft || draft.key !== anchorKey) return null;
  const locale = ui?.locale ?? vm?.locale ?? DEFAULT_LOCALE;
  const options = feedbackTargetsForDraft(draft, vm?.feedback, vm?.state);
  const selectedOption =
    options.find((option) => option.id === draft.target) ?? null;
  const targetAvailable = Boolean(selectedOption && selectedOption.available);
  const anyBusy = Boolean(ui.busyAction);
  const creating = ui.busyAction === `feedback:create:${draft.fingerprint}`;
  const titleDraft = ui.feedbackTitleDraft ?? draft.initialTitle ?? "";
  const noteDraft = ui.feedbackNoteDraft ?? "";
  const titleEmpty = titleDraft.trim().length === 0;
  const busyReason = anyBusy ? msg(locale, "block.actionInProgress") : null;
  const inputKey = feedbackPreviewInputKey(draft, titleDraft, noteDraft);
  const previewState =
    targetAvailable && !titleEmpty && ui.feedbackPreview?.inputKey === inputKey
      ? ui.feedbackPreview
      : null;
  const preview =
    previewState?.status === "ready" ? (previewState.preview ?? null) : null;
  const previewReady = Boolean(preview && preview.previewHash);
  const previewBlockedReason =
    previewState?.status === "error"
      ? msg(locale, "feedback.previewUnavailable")
      : msg(locale, "feedback.previewPending");
  const createDisabledReason =
    busyReason ??
    (!targetAvailable
      ? msg(locale, "feedback.targetRequired")
      : !titleEmpty && !previewReady
        ? previewBlockedReason
        : null);

  return div()
    .px(10)
    .pb(8)
    .child(
      v_flex()
        .id(`fb-form-${draft.fingerprint}`)
        .p(10)
        .gap(8)
        .rounded(7)
        .bg(t.popover)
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
            )
            .when(!targetAvailable, (box) =>
              box.child(
                div()
                  .id(`fb-target-hint-${draft.fingerprint}`)
                  .text_size(11.5)
                  .line_height(1.35)
                  .text_color(t.dim)
                  .child(msg(locale, "feedback.harnessConfigureHint")),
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
        .when(Boolean(preview), (box) =>
          box.child(renderFeedbackPreviewBox(t, draft, preview, locale)),
        )
        .when(
          !preview &&
            Boolean(
              previewState &&
              (previewState.status === "loading" ||
                previewState.status === "error"),
            ),
          (box) =>
            box.child(
              renderFeedbackPreviewStatus(
                t,
                draft,
                previewState.status,
                previewState.error,
                locale,
              ),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .justify_end()
            .child(
              discreetLink(
                t,
                `fb-cancel-${draft.fingerprint}`,
                msg(locale, "common.cancel"),
                anyBusy,
                (cx) => handlers.cancelFeedback(cx),
                busyReason,
              ),
            )
            .child(
              actionButton(
                t,
                `fb-create-${draft.fingerprint}`,
                creating
                  ? msg(locale, "feedback.creating")
                  : msg(locale, "feedback.create"),
                anyBusy || titleEmpty || !targetAvailable || !previewReady,
                (cx) => handlers.submitFeedbackCreate(cx),
                true,
                createDisabledReason,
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
            .text_size(11.5)
            .text_color(t.dim)
            .truncate()
            .child(created.issueUrl),
        ),
    )
    .child(
      actionButton(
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
    .px(10)
    .pb(8)
    .child(
      v_flex()
        .id(`fb-target-picker-${candidate.fingerprint}`)
        .p(9)
        .gap(7)
        .rounded(7)
        .bg(t.popover)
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
                actionButton(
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
              discreetLink(
                t,
                `fb-pick-cancel-${candidate.fingerprint}`,
                msg(locale, "common.cancel"),
                anyBusy,
                (cx) => handlers.cancelFeedbackTargetPicker?.(cx),
                busyReason,
              ),
            ),
        ),
    );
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
  const selected = pickerOpen || dismissing || creating;

  return v_flex()
    .id(rowId)
    .rounded(7)
    .when(selected, (el) => el.bg(t.selected))
    .when(!selected && hovered, (el) => el.bg(t.hover))
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .on_hover((on, cx) => handlers.setHoveredRow?.(rowId, on, cx))
    .child(
      h_flex()
        .px(10)
        .py(8)
        .gap(8)
        .items_center()
        .child(renderFeedbackSentence(t, candidate, sentence, handlers))
        .child(
          h_flex()
            .gap(4)
            .items_center()
            .flex_none()
            .when(showDismiss, (actions) =>
              actions.child(
                discreetLink(
                  t,
                  `fb-dismiss-${candidate.fingerprint}`,
                  dismissing
                    ? msg(locale, "feedback.dismissing")
                    : msg(locale, "feedback.dismiss"),
                  anyBusy,
                  (cx) => handlers.dismissFeedbackCandidate?.(candidate, cx),
                  busyReason,
                ).when(!anyBusy, (btn) =>
                  btn.tooltip(msg(locale, "feedback.dismissTip")),
                ),
              ),
            )
            .child(
              actionButton(
                t,
                `fb-note-${candidate.fingerprint}`,
                creating
                  ? msg(locale, "feedback.noting")
                  : msg(locale, "feedback.noteAction"),
                anyBusy,
                (cx) => handlers.noteFeedbackCandidate?.(candidate, cx),
                true,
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
            .gap(2)
            .children(
              candidates.map((candidate) =>
                renderFeedbackCandidateRow(t, vm, candidate, ui, handlers),
              ),
            ),
        ),
    );
}

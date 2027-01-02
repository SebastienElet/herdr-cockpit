import { describe, expect, mock, test } from "bun:test";

interface FakeNode {
  kind: string;
  id: string | null;
  bg: string | null;
  borderColor: string | null;
  hasBorder: boolean;
  textColor: string | null;
  tooltip: string | null;
  href: string | null;
  open: boolean | null;
  disabled: boolean;
  contentNode: unknown;
  children: unknown[];
  onClick: ((event: unknown, cx: unknown) => void) | null;
  hoverBg: string | null;
  hoverBorderColor: string | null;
  hoverTextColor: string | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol("fake-node");

const TEST_THEME = {
  accent: "#3b82f6",
  accent_foreground: "#ffffff",
  background: "#f8f8f8",
  blocked: "#dc2626",
  border: "#d4d4d4",
  canvas: "#f4f4f4",
  chrome: "#ececec",
  dim: "#737373",
  done: "#22c55e",
  foreground: "#171717",
  hover: "#e5e5e5",
  idle: "#a3a3a3",
  input: "#a3a3a3",
  muted: "#525252",
  popover: "#fafafa",
  raised: "#e8e8e8",
  selected: "#dcdcdc",
  solid: "#171717",
  solid_foreground: "#fafafa",
  surface: "#ffffff",
  unknown: "#a3a3a3",
  working: "#ff8800",
} as const;

const FORBIDDEN_COLORS: readonly string[] = [
  TEST_THEME.working,
  TEST_THEME.done,
  TEST_THEME.accent,
];

const NOW_MS = Date.parse("2026-12-31T22:31:00Z");

function isFakeElement(
  value: unknown,
): value is Readonly<Record<typeof NODE_SYM, FakeNode>> {
  return typeof value === "object" && value !== null && NODE_SYM in value;
}

function isFakeNode(value: unknown): value is ReadonlyFakeNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "children" in value &&
    Array.isArray((value as FakeNode).children)
  );
}

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  if (isFakeElement(value)) {
    return value[NODE_SYM];
  }
  if (isFakeNode(value)) {
    return value;
  }
  return null;
}

function isTruthyCondition(value: unknown): boolean {
  return (
    value !== false &&
    value !== null &&
    value !== undefined &&
    value !== 0 &&
    value !== ""
  );
}

function noop(): null {
  return null;
}

function noopVoid(): void {
  // Intentionally empty callback stub for fake GPUI context.
}

function makeElement(
  kind: string,
  initialText?: string,
  initialId?: string,
): unknown {
  const node: FakeNode = {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    contentNode: null,
    disabled: false,
    hasBorder: false,
    hoverBg: null,
    hoverBorderColor: null,
    hoverTextColor: null,
    href: null,
    id: initialId ?? null,
    kind,
    onClick: null,
    open: null,
    textColor: null,
    tooltip: null,
  };
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  const handlers: Readonly<
    Record<string, (...args: readonly unknown[]) => unknown>
  > = {
    bg: (value: unknown): unknown => {
      node.bg = String(value);
      return proxyRef;
    },
    border_1: (): unknown => {
      node.hasBorder = true;
      return proxyRef;
    },
    border_color: (value: unknown): unknown => {
      node.borderColor = String(value);
      return proxyRef;
    },
    child: (value: unknown): unknown => {
      if (value !== null && value !== undefined) {
        node.children.push(value);
      }
      return proxyRef;
    },
    children: (values: unknown): unknown => {
      for (const value of values as Iterable<unknown>) {
        if (value !== null && value !== undefined) {
          node.children.push(value);
        }
      }
      return proxyRef;
    },
    content: (value: unknown): unknown => {
      node.contentNode = value ?? null;
      return proxyRef;
    },
    disabled: (value: unknown): unknown => {
      node.disabled = Boolean(value);
      return proxyRef;
    },
    hover: (branch: unknown): unknown => {
      const hoverEl = makeElement("hover");
      (branch as (element: unknown) => unknown)(hoverEl);
      const hoverNode = unwrapNode(hoverEl);
      if (hoverNode !== null) {
        node.hoverBg = hoverNode.bg;
        node.hoverBorderColor = hoverNode.borderColor;
        node.hoverTextColor = hoverNode.textColor;
      }
      return proxyRef;
    },
    href: (value: unknown): unknown => {
      node.href = String(value);
      return proxyRef;
    },
    id: (value: unknown): unknown => {
      node.id = String(value);
      return proxyRef;
    },
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as (event: unknown, cx: unknown) => void;
      return proxyRef;
    },
    open: (value: unknown): unknown => {
      node.open = Boolean(value);
      return proxyRef;
    },
    text_color: (value: unknown): unknown => {
      node.textColor = String(value);
      return proxyRef;
    },
    tooltip: (value: unknown): unknown => {
      node.tooltip = String(value);
      return proxyRef;
    },
    when: (condition: unknown, branch: unknown): unknown =>
      isTruthyCondition(condition)
        ? (branch as (element: unknown) => unknown)(proxyRef)
        : proxyRef,
  };
  proxyRef = new Proxy(
    { [NODE_SYM]: node },
    {
      get(target, prop): unknown {
        if (prop === NODE_SYM) {
          return target[NODE_SYM];
        }
        if (typeof prop === "string" && prop in handlers) {
          return handlers[prop];
        }
        return self;
      },
    },
  );
  return proxyRef;
}

class FakeView {
  public readonly isFakeView = true;
}

function makeFakeInputState(): ReadonlyDict {
  return {
    blur: noop,
    focus: noop,
    on: noop,
    release: noop,
    set_value: noop,
    value: (): string => "",
  };
}

await mock.module("gpui-kit", () => ({
  View: FakeView,
  div: (): unknown => makeElement("div"),
  svg: (path: string): unknown => makeElement("svg", path),
}));

await mock.module("gpui-base", () => ({
  Button: {
    new: (id: string | number): unknown =>
      makeElement("button", undefined, String(id)),
  },
  Collapsible: { new: (): unknown => makeElement("collapsible") },
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  Link: {
    new: (id: string | number): unknown =>
      makeElement("link", undefined, String(id)),
  },
  Popover: {
    new: (id: string | number): unknown =>
      makeElement("popover", undefined, String(id)),
  },
  ScrollHandle: { new: (): ReadonlyDict => ({}) },
  Textarea: { new: (): unknown => makeElement("textarea") },
  TextareaState: { new: makeFakeInputState },
  h_flex: (): unknown => makeElement("h_flex"),
  v_flex: (): unknown => makeElement("v_flex"),
}));

await mock.module("herdr", () => ({
  agents: (): readonly unknown[] => [],
  checking: (): boolean => true,
  closeOverlay: noop,
  exec: (): Promise<ReadonlyDict> =>
    Promise.resolve({ code: 0, stderr: "", stdout: "" }),
  focused: (): null => null,
  home: (): string => "/Users/tester",
  layout: (): null => null,
  nextCommand: (): Promise<string> => Promise.resolve(""),
  openOverlay: noop,
  props: (): ReadonlyDict => ({}),
  readTextFile: (): Promise<null> => Promise.resolve(null),
  run: noop,
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (): null => null,
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { DEFAULT_FOLDED_SECTIONS, buildViewModel } =
  await import("../../mods/cockpit/model.js");
const { getTabs, msg } = await import("../../mods/cockpit/i18n.js");
const {
  YOURS_FEEDBACK_SECTION_ID,
  YOURS_TRIAGE_SECTION_ID,
  buildYoursViewModel,
  decisionPrimaryAction,
  formatDecisionSummaryLine,
  formatPruneFailureDisplay,
  getRecommendedDecisionOption,
  resolveQuestionDraftState,
} = await import("../../mods/cockpit/yours-model.js");
const { renderYoursTab } = await import("../../mods/cockpit/views-yours.js");
const { feedbackPreviewInputKey } =
  await import("../../mods/cockpit/feedback-model.js");

function walkNodes(root: unknown): readonly ReadonlyFakeNode[] {
  const result: ReadonlyFakeNode[] = [];
  const visit = (value: unknown): void => {
    const node = unwrapNode(value);
    if (!node) {
      return;
    }
    result.push(node);
    for (const child of node.children) {
      visit(child);
    }
    if (node.contentNode !== null && node.open !== false) {
      visit(node.contentNode);
    }
  };
  visit(root);
  return result;
}

function collectText(root: unknown): string {
  const parts: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      parts.push(value);
      return;
    }
    const node = unwrapNode(value);
    if (!node) {
      return;
    }
    for (const child of node.children) {
      visit(child);
    }
    if (node.contentNode !== null && node.open !== false) {
      visit(node.contentNode);
    }
  };
  visit(root);
  return parts.join(" ");
}

function findById(root: unknown, id: string): ReadonlyFakeNode | null {
  return walkNodes(root).find((node) => node.id === id) ?? null;
}

function assertSoberPalette(root: unknown): void {
  for (const node of walkNodes(root)) {
    for (const color of [
      node.bg,
      node.borderColor,
      node.textColor,
      node.hoverBg,
      node.hoverBorderColor,
      node.hoverTextColor,
    ]) {
      if (color !== null) {
        expect(FORBIDDEN_COLORS).not.toContain(color);
      }
    }
  }
}

function makeFakeCx(): Readonly<{ stop_propagation: () => void }> {
  return { stop_propagation: noopVoid };
}

function makeV21State(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    arbitrator: {
      active_repos: [],
      full_auto_available: false,
      full_auto_blocker_codes: [],
    },
    capacity: {
      active: 3,
      max_active: 10,
      repos: {
        "acme/webapp": {
          active: 1,
          auto_review: false,
          auto_tickets: false,
          max_active: 2,
          public: false,
        },
        "SebastienElet/herdr-cockpit": {
          active: 0,
          auto_review: false,
          auto_tickets: false,
          max_active: 2,
          public: true,
        },
      },
    },
    errors: [],
    feedback: {
      candidates: [
        {
          cockpit_version: "0.3.2",
          count: 2,
          fingerprint: "fb-cand-1",
          motif: "run_no_pr",
          observed_at: "2026-12-31T22:15:00Z",
          repo: "acme/webapp",
          suggested_target: "harness",
          title: "Run finished without PR",
        },
        {
          cockpit_version: "0.3.2",
          count: 1,
          fingerprint: "fb-cand-2",
          motif: "prune_failed",
          observed_at: "2026-12-31T22:20:00Z",
          repo: "SebastienElet/herdr-cockpit",
          suggested_target: "cockpit",
          title: "Worktree prune failed on issue-38",
        },
      ],
      config: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: "SebastienElet/dotfiles",
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [
      {
        body: "2026-12-30. Unify the single API contract across mobile and web before the billing migration. A (recommended): integrate a single PA endpoint. B: keep separate legacy endpoints.",
        category: "decision",
        delivery: "none",
        fingerprint: "fp-d002",
        observed_at: "2026-12-31T20:00:00Z",
        origin: "product",
        product: {
          affects: ["billing-api", "mobile"],
          id: "D002",
          options: [
            {
              key: "A",
              label: "integrate a single PA endpoint",
              recommended: true,
              source_date: "2026-12-30",
            },
            {
              key: "B",
              label: "keep separate legacy endpoints",
              recommended: false,
            },
          ],
          project: "Core Platform",
          revision: "rev-d002",
          unlocks: ["POL-610", "POL-612"],
        },
        reason: { code: "product_decision" },
        repo: "acme/webapp",
        terminal_id: null,
        title: "D002 · Unify PA integration endpoint",
      },
      {
        body: "2026-12-30. Choose export format retention policy.",
        category: "decision",
        delivery: "none",
        fingerprint: "fp-d003",
        observed_at: "2026-12-31T21:00:00Z",
        origin: "product",
        product: {
          affects: ["reporting"],
          id: "D003",
          options: [
            {
              key: "A",
              label: "retain exports for 30 days",
              recommended: false,
            },
            {
              key: "B",
              label: "retain exports for 90 days",
              recommended: false,
            },
          ],
          project: "Reporting",
          revision: "rev-d003",
          unlocks: ["POL-620"],
        },
        reason: { code: "product_decision" },
        repo: "acme/webapp",
        terminal_id: null,
        title: "D003 · Export retention window",
      },
      {
        body: "The ticket does not specify whether retries keep a fixed 30s delay or back off exponentially.\nWhich option should I implement?",
        category: "human_action",
        delivery: "none",
        fingerprint: "fp-q1",
        observed_at: "2026-12-31T22:25:00Z",
        options: [
          { key: "A", label: "Keep fixed 30 s delay", value: "Option A" },
          {
            key: "B",
            label: "Use exponential backoff capped at 5 min",
            value: "Option B",
          },
        ],
        origin: "agent",
        reason: {
          code: "terminal_question",
          terminal_status: "idle",
          work_key: "POL-641",
          work_title: "Retry scheduler",
        },
        repo: "acme/webapp",
        terminal_id: "t-pol641",
        title: "POL-641 · Agent question — Retry scheduler",
      },
      {
        body: "untracked files are present.\nWorktree: /Users/sebastien/Code/herdr-cockpit-wt/issue-38",
        category: "human_action",
        delivery: "none",
        fingerprint: "fp-prune-38",
        observed_at: "2026-12-31T22:28:00Z",
        origin: "agent",
        prune_failure: {
          path: "/Users/sebastien/Code/herdr-cockpit-wt/issue-38",
          reason: "untracked files are present.",
        },
        reason: { code: "worktree_prune_failed" },
        repo: "SebastienElet/herdr-cockpit",
        terminal_id: null,
        title: "Worktree issue-38 — wt prune failed",
      },
    ],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [
      {
        attempt: 1,
        kind: "ticket",
        repo: "acme/webapp",
        run_id: "run-pol641",
        sha: null,
        started_at: "2026-12-31T22:00:00Z",
        state: "active",
        terminal_id: "t-pol641",
        updated_at: "2026-12-31T22:25:00Z",
        verdict: null,
        work_id: "linear:POL-641",
      },
    ],
    sources: {
      hc: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:29:58Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:29:58Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    triage: [
      {
        author: "alice",
        body_excerpt: "Crash when opening settings panel.",
        created_at: "2026-12-31T21:00:00Z",
        labels: ["bug"],
        number: 49,
        repo: "acme/webapp",
        title: "Crash when opening settings",
        url: "https://github.com/acme/webapp/issues/49",
        work_id: "github:acme/webapp/issues/49",
      },
      {
        author: "bob",
        body_excerpt: "",
        created_at: "2026-12-31T20:00:00Z",
        labels: [],
        number: 50,
        repo: "acme/webapp",
        title: "Add keyboard shortcut",
        url: "https://github.com/acme/webapp/issues/50",
        work_id: "github:acme/webapp/issues/50",
      },
    ],
    v: 1,
    ...overrides,
  };
}

function makeUi(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    arbitrateDrawerOpen: false,
    arbitrateRepo: "acme/webapp",
    busyAction: null,
    compact: false,
    expandedDecisions: new Set<string>(),
    feedbackDraft: null,
    feedbackNoteInput: makeFakeInputState(),
    feedbackTargetPicker: null,
    feedbackTitleDraft: "",
    feedbackTitleInput: makeFakeInputState(),
    foldedSections: new Set(DEFAULT_FOLDED_SECTIONS),
    hoveredRow: null,
    lastCreatedFeedback: null,
    lastDraftByFp: {},
    locale: "en",
    nowMs: NOW_MS,
    productConfirm: null,
    replyDraft: "",
    replyInput: makeFakeInputState(),
    replyingFp: null,
    triageErrors: {},
    triageSearchFocused: false,
    triageSearchInput: makeFakeInputState(),
    triageSearchQuery: "",
    ...overrides,
  };
}

interface RecordedCalls {
  readonly toggleDecisionExpand: string[];
  readonly openProductConfirm: readonly (readonly [
    unknown,
    string,
    string | null,
  ])[];
  readonly selectProductOption: readonly (readonly [unknown, string])[];
  readonly submitProductDecision: unknown[];
  readonly openReply: readonly (readonly [string, unknown])[];
  readonly submitReply: readonly (readonly [unknown, boolean])[];
  readonly submitSavedDraft: readonly (readonly [unknown, string, boolean])[];
  readonly submitReplyOption: readonly (readonly [unknown, unknown, boolean])[];
  readonly openFolder: string[];
  readonly openUrl: string[];
  readonly dismissPruneFailure: unknown[];
  readonly openFeedbackForIntervention: unknown[];
  readonly noteFeedbackCandidate: unknown[];
  readonly chooseFeedbackTargetAndNote: readonly (readonly [unknown, string])[];
  readonly dismissFeedbackCandidate: unknown[];
  readonly triageIssue: readonly (readonly [string, unknown])[];
  readonly toggleSection: string[];
  readonly toggleArbitrateDrawer: number[];
  readonly closeRun: readonly (readonly [unknown, unknown, string])[];
}

function makeHandlers(): {
  readonly calls: RecordedCalls;
  readonly handlers: ReadonlyDict;
} {
  const toggleDecisionExpand: string[] = [];
  const openProductConfirm: (readonly [unknown, string, string | null])[] = [];
  const selectProductOption: (readonly [unknown, string])[] = [];
  const submitProductDecision: unknown[] = [];
  const openReply: (readonly [string, unknown])[] = [];
  const submitReply: (readonly [unknown, boolean])[] = [];
  const submitSavedDraft: (readonly [unknown, string, boolean])[] = [];
  const submitReplyOption: (readonly [unknown, unknown, boolean])[] = [];
  const openFolder: string[] = [];
  const openUrl: string[] = [];
  const dismissPruneFailure: unknown[] = [];
  const openFeedbackForIntervention: unknown[] = [];
  const noteFeedbackCandidate: unknown[] = [];
  const chooseFeedbackTargetAndNote: (readonly [unknown, string])[] = [];
  const dismissFeedbackCandidate: unknown[] = [];
  const triageIssue: (readonly [string, unknown])[] = [];
  const toggleSection: string[] = [];
  const toggleArbitrateDrawer: number[] = [];
  const closeRun: (readonly [unknown, unknown, string])[] = [];

  return {
    calls: {
      chooseFeedbackTargetAndNote,
      closeRun,
      dismissFeedbackCandidate,
      dismissPruneFailure,
      noteFeedbackCandidate,
      openFeedbackForIntervention,
      openFolder,
      openProductConfirm,
      openReply,
      openUrl,
      selectProductOption,
      submitProductDecision,
      submitReply,
      submitReplyOption,
      submitSavedDraft,
      toggleArbitrateDrawer,
      toggleDecisionExpand,
      toggleSection,
      triageIssue,
    },
    handlers: {
      cancelFeedback: noop,
      cancelFeedbackTargetPicker: noop,
      cancelProductConfirm: noop,
      cancelReply: noop,
      chooseFeedbackTargetAndNote: (candidate: unknown, repo: string): void => {
        chooseFeedbackTargetAndNote.push([candidate, repo]);
      },
      clearLastCreatedFeedback: noop,
      closeRun: (...args: readonly unknown[]): void => {
        const [terminalId, fp, , state = "abandoned"] = args;
        closeRun.push([terminalId, fp, String(state)]);
      },
      dismissFeedbackCandidate: (candidate: unknown): void => {
        dismissFeedbackCandidate.push(candidate);
      },
      dismissPruneFailure: (item: unknown): void => {
        dismissPruneFailure.push(item);
      },
      focusTerminal: noop,
      interruptTerminal: noop,
      noteFeedbackCandidate: (candidate: unknown): void => {
        noteFeedbackCandidate.push(candidate);
      },
      openFeedbackForIntervention: (item: unknown): void => {
        openFeedbackForIntervention.push(item);
      },
      openFolder: (path: string): void => {
        openFolder.push(path);
      },
      openProductConfirm: (
        item: unknown,
        action: string,
        optionKey: string | null,
      ): void => {
        openProductConfirm.push([item, action, optionKey]);
      },
      openReply: (...args: readonly unknown[]): void => {
        const [fp, , prefill] = args;
        openReply.push([String(fp), prefill]);
      },
      openUrl: (url: string): void => {
        openUrl.push(url);
      },
      peekTerminal: noop,
      runArbitrate: noop,
      selectProductOption: (item: unknown, optionKey: string): void => {
        selectProductOption.push([item, optionKey]);
      },
      setArbitrateRepo: noop,
      setFeedbackTarget: noop,
      setHoveredRow: noop,
      submitFeedbackCreate: noop,
      submitProductDecision: (item: unknown): void => {
        submitProductDecision.push(item);
      },
      submitReply: (item: unknown, retry: boolean): void => {
        submitReply.push([item, retry]);
      },
      submitReplyOption: (
        item: unknown,
        option: unknown,
        retry: boolean,
      ): void => {
        submitReplyOption.push([item, option, retry]);
      },
      submitSavedDraft: (
        item: unknown,
        draftText: string,
        retry: boolean,
      ): void => {
        submitSavedDraft.push([item, draftText, retry]);
      },
      toggleArbitrateDrawer: (): void => {
        toggleArbitrateDrawer.push(1);
      },
      toggleDecisionExpand: (fp: string): void => {
        toggleDecisionExpand.push(fp);
      },
      toggleSection: (id: string): void => {
        toggleSection.push(id);
      },
      triageIssue: (action: string, item: unknown): void => {
        triageIssue.push([action, item]);
      },
    },
  };
}

describe("cockpit 'For you' / 'À toi' tab (#81, absorbing #69)", () => {
  test("registers the 'yours' tab with localized EN/FR labels and folds bottom sections by default", () => {
    expect(getTabs("en").find((tab) => tab.id === "yours")?.label).toBe(
      "For you",
    );
    expect(getTabs("fr").find((tab) => tab.id === "yours")?.label).toBe(
      "À toi",
    );
    expect(DEFAULT_FOLDED_SECTIONS).toContain(YOURS_TRIAGE_SECTION_ID);
    expect(DEFAULT_FOLDED_SECTIONS).toContain(YOURS_FEEDBACK_SECTION_ID);

    expect(msg("en", "yours.decisions")).toBe("Decisions");
    expect(msg("fr", "yours.decisions")).toBe("Décisions");
    expect(msg("en", "yours.question")).toBe("Agent question");
    expect(msg("fr", "yours.question")).toBe("Question d'un agent");
    expect(msg("en", "yours.toHandle")).toBe("To handle");
    expect(msg("fr", "yours.toHandle")).toBe("À traiter");
    expect(msg("en", "yours.draftPreserved")).toBe("Draft preserved");
    expect(msg("fr", "yours.draftPreserved")).toBe("Brouillon conservé");
    expect(msg("en", "yours.feedbackSection")).toBe("Feedback to capture");
    expect(msg("fr", "yours.feedbackSection")).toBe("Retours à noter");
  });

  test("v2-1 model partitions 2 decisions, 1 question, 1 to-handle into 'For you (4)' plus triage (2) and feedback (2)", () => {
    const vm = buildViewModel(
      makeV21State(),
      [{ address: "t-pol641", state: "live", status: "idle" }],
      NOW_MS,
      {},
      "fr",
    );
    const counts = vm?.counts as { readonly yours: number } | undefined;
    expect(counts?.yours).toBe(4);

    const yours = buildYoursViewModel(vm);
    expect(yours.totalCount).toBe(4);
    expect(yours.decisions).toHaveLength(2);
    expect(yours.questions).toHaveLength(1);
    expect(yours.toHandleInterventions).toHaveLength(1);
    expect(yours.lostRuns).toHaveLength(0);
    expect(yours.toHandleCount).toBe(1);
    expect(yours.triage).toHaveLength(2);
    expect(yours.feedbackCandidates).toHaveLength(2);
  });

  test("v2-1 view renders ordered sections with bottom Triage and Feedback collapsed by default", () => {
    const vm = buildViewModel(
      makeV21State(),
      [{ address: "t-pol641", state: "live", status: "idle" }],
      NOW_MS,
      {},
      "fr",
    );
    const { handlers } = makeHandlers();
    const tree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ locale: "fr" }),
      handlers,
    );
    const rootNode = unwrapNode(tree);
    const sectionIds = rootNode?.children
      .map((child) => unwrapNode(child)?.id)
      .filter((id): id is string => typeof id === "string");

    expect(sectionIds).toEqual([
      "yours-sec-decisions",
      "yours-sec-questions",
      "yours-sec-handle",
      "yours-sec-triage",
      "yours-sec-feedback",
    ]);
    expect(collectText(findById(tree, "yours-hdr-decisions"))).toContain(
      "Décisions (2)",
    );
    expect(collectText(findById(tree, "yours-hdr-questions"))).toContain(
      "Question d'un agent (1)",
    );
    expect(collectText(findById(tree, "yours-hdr-handle"))).toContain(
      "À traiter (1)",
    );
    expect(collectText(findById(tree, "yours-hdr-triage"))).toContain(
      "À trier · 2",
    );
    expect(findById(tree, "yours-sec-triage")?.kind).toBe("collapsible");
    expect(findById(tree, "yours-sec-triage")?.open).toBe(false);
    expect(findById(tree, "yours-triage-search")).toBeNull();
    expect(findById(tree, "yours-triage-github-link")).toBeNull();
    expect(collectText(findById(tree, "yours-hdr-feedback"))).toContain(
      "Retours à noter (2)",
    );
    expect(
      findById(tree, "yours-triage-github:acme/webapp/issues/49"),
    ).toBeNull();
    expect(findById(tree, "fb-cand-fb-cand-1")).toBeNull();
    expect(findById(tree, "arbitrator-bar")).toBeNull();
    assertSoberPalette(tree);
  });

  test("decision summary formats recommended option and preserves #69 no-recommendation fallback", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "fr");
    const [d002, d003] = buildYoursViewModel(vm).decisions;

    expect(getRecommendedDecisionOption(d002)).toEqual({
      fromProposal: false,
      key: "A",
      label: "integrate a single PA endpoint",
    });
    expect(formatDecisionSummaryLine(d002, "fr")).toBe(
      "Recommandé : A · integrate a single PA endpoint",
    );
    expect(formatDecisionSummaryLine(d002, "en")).toBe(
      "Recommended: A · integrate a single PA endpoint",
    );
    expect(decisionPrimaryAction(d002, "fr")).toEqual({
      action: "decide",
      label: "Décider",
      optionKey: "A",
    });

    expect(getRecommendedDecisionOption(d003)).toBeNull();
    expect(formatDecisionSummaryLine(d003, "fr")).toBe("2 options");
    expect(decisionPrimaryAction(d003, "en")).toEqual({
      action: "decide",
      label: "Decide",
      optionKey: null,
    });
    expect(
      formatDecisionSummaryLine(
        {
          origin: "product",
          product: { options: [{ key: "A", label: "One" }] },
        },
        "en",
      ),
    ).toBe("1 option");
    expect(
      formatDecisionSummaryLine(
        { origin: "product", product: { options: [] } },
        "fr",
      ),
    ).toBe("Aucune recommandation");
  });

  test("decision cards (#69) keep expand strictly separate from confirmation", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "fr");
    const { calls, handlers } = makeHandlers();
    const collapsedTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ locale: "fr" }),
      handlers,
    );

    expect(findById(collapsedTree, "yours-dec-summary-fp-d002")).not.toBeNull();
    expect(findById(collapsedTree, "yours-dec-details-fp-d002")).toBeNull();

    findById(collapsedTree, "yours-dec-toggle-fp-d002")?.onClick?.(
      {},
      makeFakeCx(),
    );
    expect(calls.toggleDecisionExpand).toEqual(["fp-d002"]);
    expect(calls.openProductConfirm).toHaveLength(0);
    expect(calls.submitProductDecision).toHaveLength(0);

    findById(collapsedTree, "yours-dec-primary-fp-d002")?.onClick?.(
      {},
      makeFakeCx(),
    );
    expect(calls.openProductConfirm).toHaveLength(1);
    expect(calls.openProductConfirm[0]?.[1]).toBe("decide");
    expect(calls.openProductConfirm[0]?.[2]).toBe("A");
    assertSoberPalette(collapsedTree);
  });

  test("expanded decision card (#69) exposes scope, full options, and option selection", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "fr");
    const { calls, handlers } = makeHandlers();
    const expandedTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ expandedDecisions: new Set(["fp-d002"]), locale: "fr" }),
      handlers,
    );
    const detailsText = collectText(
      findById(expandedTree, "yours-dec-details-fp-d002"),
    );
    expect(detailsText).toContain("D002");
    expect(detailsText).toContain("Portée");
    expect(detailsText).toContain("Débloque POL-610, POL-612");
    expect(detailsText).toContain("Impacte billing-api, mobile");
    findById(expandedTree, "yours-opt-fp-d002-B")?.onClick?.({}, makeFakeCx());
    expect(calls.selectProductOption[0]?.[1]).toBe("B");
    assertSoberPalette(expandedTree);
  });

  test("decision with arbitrator proposal shows Approve/Valider and keeps Arbitrator drawer on-demand", () => {
    const state = makeV21State();
    const baseInterventions = state.interventions as readonly ReadonlyDict[];
    const interventions: ReadonlyDict[] = [];
    for (const item of baseInterventions) {
      if (item.fingerprint === "fp-d002") {
        interventions.push({
          ...item,
          proposal: {
            fingerprint: "fp-d002",
            option_key: "B",
            rationale: "Lower migration risk",
            repo: "acme/webapp",
            suggested_answer: "Choose option B for lower risk.",
          },
        });
      } else {
        interventions.push(item);
      }
    }
    const vm = buildViewModel(
      { ...state, interventions },
      [],
      NOW_MS,
      {},
      "fr",
    );
    const [d002] = buildYoursViewModel(vm).decisions;
    expect(decisionPrimaryAction(d002, "fr")).toEqual({
      action: "decide",
      label: "Valider",
      optionKey: "B",
    });

    const { calls, handlers } = makeHandlers();
    const closedTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ arbitrateDrawerOpen: false, locale: "fr" }),
      handlers,
    );
    expect(findById(closedTree, "arbitrator-bar")).toBeNull();
    findById(closedTree, "yours-arb-toggle")?.onClick?.({}, makeFakeCx());
    expect(calls.toggleArbitrateDrawer).toHaveLength(1);

    const openTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ arbitrateDrawerOpen: true, locale: "fr" }),
      handlers,
    );
    expect(findById(openTree, "arbitrator-bar")).not.toBeNull();
    assertSoberPalette(openTree);
  });

  test("agent question card renders vivid title, full question, options A/B, preserved draft, and Send", () => {
    const vm = buildViewModel(
      makeV21State(),
      [{ address: "t-pol641", state: "live", status: "idle" }],
      NOW_MS,
      {},
      "fr",
    );
    const [question] = buildYoursViewModel(vm).questions;
    const savedDraft = "Use option B with a 5 min cap and log every backoff.";

    expect(
      resolveQuestionDraftState(question, {
        lastDraftByFp: { "fp-q1": savedDraft },
        replyDraft: "",
        replyingFp: null,
      }),
    ).toEqual({
      canSend: true,
      draftText: savedDraft,
      hasDraft: true,
      isReplying: false,
      storedDraft: savedDraft,
    });

    const { calls, handlers } = makeHandlers();
    const previewTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        lastDraftByFp: { "fp-q1": savedDraft },
        locale: "fr",
        replyingFp: null,
      }),
      handlers,
    );

    const titleNode = findById(previewTree, "yours-q-title-fp-q1");
    expect(titleNode?.textColor).toBe(TEST_THEME.blocked);
    expect(collectText(titleNode)).toContain("POL-641");
    expect(collectText(titleNode)).not.toContain("t-pol641");
    expect(collectText(findById(previewTree, "yours-q-body-fp-q1"))).toContain(
      "Which option should I implement?",
    );
    expect(
      collectText(findById(previewTree, "yours-q-draft-badge-fp-q1")),
    ).toContain("Brouillon conservé");

    findById(previewTree, "yours-q-opt-fp-q1-0")?.onClick?.({}, makeFakeCx());
    expect(calls.submitReplyOption).toHaveLength(1);
    findById(previewTree, "yours-q-send-fp-q1")?.onClick?.({}, makeFakeCx());
    expect(calls.submitSavedDraft[0]?.[1]).toBe(savedDraft);
    assertSoberPalette(previewTree);
  });

  test("agent question keeps full question visible while replying in live Textarea", () => {
    const vm = buildViewModel(
      makeV21State(),
      [{ address: "t-pol641", state: "live", status: "idle" }],
      NOW_MS,
      {},
      "fr",
    );
    const savedDraft = "Keep exponential backoff.";
    const { calls, handlers } = makeHandlers();
    const replyingTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        lastDraftByFp: { "fp-q1": savedDraft },
        locale: "fr",
        replyDraft: savedDraft,
        replyingFp: "fp-q1",
      }),
      handlers,
    );

    expect(collectText(findById(replyingTree, "yours-q-body-fp-q1"))).toContain(
      "Which option should I implement?",
    );
    expect(
      walkNodes(replyingTree).some((node) => node.kind === "textarea"),
    ).toBe(true);
    expect(
      collectText(findById(replyingTree, "yours-q-draft-badge-fp-q1")),
    ).toContain("Brouillon conservé");
    findById(replyingTree, "yours-q-send-fp-q1")?.onClick?.({}, makeFakeCx());
    expect(calls.submitReply).toHaveLength(1);
    assertSoberPalette(replyingTree);
  });

  test("prune failure shows cause first, repo · worktree, Open folder, Dismiss, and Report… opening #66 form", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "fr");
    const [pruneItem] = buildYoursViewModel(vm).toHandleInterventions;
    expect(formatPruneFailureDisplay(pruneItem, "fr")).toEqual({
      headline:
        "Impossible de supprimer le worktree : untracked files are present.",
      path: "/Users/sebastien/Code/herdr-cockpit-wt/issue-38",
      subtitle: "herdr-cockpit · issue-38",
    });
    expect(formatPruneFailureDisplay(pruneItem, "en")).toEqual({
      headline: "Unable to remove worktree: untracked files are present.",
      path: "/Users/sebastien/Code/herdr-cockpit-wt/issue-38",
      subtitle: "herdr-cockpit · issue-38",
    });

    const { calls, handlers } = makeHandlers();
    const tree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ locale: "fr" }),
      handlers,
    );
    expect(
      collectText(findById(tree, "yours-prune-cause-fp-prune-38")),
    ).toContain("Impossible de supprimer le worktree");
    expect(
      collectText(findById(tree, "yours-prune-meta-fp-prune-38")),
    ).toContain("herdr-cockpit · issue-38");

    findById(tree, "yours-open-wt-fp-prune-38")?.onClick?.({}, makeFakeCx());
    expect(calls.openFolder).toEqual([
      "/Users/sebastien/Code/herdr-cockpit-wt/issue-38",
    ]);
    findById(tree, "yours-dismiss-fp-prune-38")?.onClick?.({}, makeFakeCx());
    expect(calls.dismissPruneFailure).toHaveLength(1);
    findById(tree, "yours-report-fp-prune-38")?.onClick?.({}, makeFakeCx());
    expect(calls.openFeedbackForIntervention).toHaveLength(1);

    const withReportForm = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        feedbackDraft: {
          cockpitVersion: "0.4.0",
          count: 1,
          fingerprint: "fp-prune-38",
          initialTitle: "Worktree prune failed on /Users/seb/wt",
          key: "int:fp-prune-38",
          motif: "prune_failed",
          repo: "SebastienElet/herdr-cockpit",
          suggestedTarget: "cockpit",
          target: "cockpit",
        },
        feedbackTitleDraft: "Worktree prune failed on /Users/seb/wt",
        locale: "fr",
      }),
      handlers,
    );
    expect(findById(withReportForm, "fb-form-fp-prune-38")).not.toBeNull();
    assertSoberPalette(withReportForm);
  });

  test("feedback inline form shows only Cockpit/Harness targets, exact engine Public preview, disables Create while preview loads or without harness_repo (#125)", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "fr");
    const { handlers } = makeHandlers();
    const readyDraft = {
      cockpitVersion: "0.4.0",
      count: 1,
      fingerprint: "fp-prune-38",
      harnessFingerprint: null,
      initialTitle: "Worktree prune failed on /Users/seb/wt",
      key: "int:fp-prune-38",
      motif: "prune_failed",
      reason: null,
      repo: "SebastienElet/herdr-cockpit",
      runId: null,
      suggestedTarget: "cockpit" as const,
      target: "cockpit" as const,
      workId: null,
    };
    const inputKey = feedbackPreviewInputKey(
      readyDraft,
      "Worktree prune failed on /Users/seb/wt",
      "",
    );
    const withPublicPreview = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        feedbackDraft: readyDraft,
        feedbackPreview: {
          inputKey,
          preview: {
            body: "## Diagnostic context\n\n- **Category:** `prune_failed` (Worktree prune failed)",
            originRedacted: false,
            previewHash: `sha256:${"a".repeat(64)}`,
            targetPublic: true,
            targetRepo: "SebastienElet/herdr-cockpit",
            title: "Worktree prune failed (herdr-cockpit)",
          },
          reqId: 1,
          status: "ready",
        },
        feedbackTitleDraft: "Worktree prune failed on /Users/seb/wt",
        locale: "fr",
      }),
      handlers,
    );
    expect({
      bodyHasMotif: collectText(
        findById(withPublicPreview, "fb-preview-body-fp-prune-38"),
      ).includes("prune_failed"),
      createClickable:
        findById(withPublicPreview, "fb-create-fp-prune-38")?.onClick !== null,
      hasCockpit: findById(withPublicPreview, "fb-target-cockpit") !== null,
      hasCurrentRepo:
        findById(withPublicPreview, "fb-target-current_repo") !== null,
      hasHarness: findById(withPublicPreview, "fb-target-harness") !== null,
      publicLabel: collectText(
        findById(withPublicPreview, "fb-preview-public-fp-prune-38"),
      ),
      titleHasPath: collectText(
        findById(withPublicPreview, "fb-preview-title-fp-prune-38"),
      ).includes("/Users/seb"),
    }).toEqual({
      bodyHasMotif: true,
      createClickable: true,
      hasCockpit: true,
      hasCurrentRepo: false,
      hasHarness: true,
      publicLabel: "Public",
      titleHasPath: false,
    });
    assertSoberPalette(withPublicPreview);

    const loadingPreviewForm = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        feedbackDraft: readyDraft,
        feedbackPreview: { inputKey, reqId: 1, status: "loading" },
        feedbackTitleDraft: "Worktree prune failed on /Users/seb/wt",
        locale: "fr",
      }),
      handlers,
    );
    expect({
      createClickable:
        findById(loadingPreviewForm, "fb-create-fp-prune-38")?.onClick !== null,
      hasLoading:
        findById(loadingPreviewForm, "fb-preview-loading-fp-prune-38") !== null,
    }).toEqual({
      createClickable: false,
      hasLoading: true,
    });
    assertSoberPalette(loadingPreviewForm);

    const unconfiguredHarnessForm = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        feedbackDraft: {
          cockpitVersion: "0.4.0",
          count: 2,
          fingerprint: "fp-prune-38",
          initialTitle: "Blocked terminal",
          key: "int:fp-prune-38",
          motif: "terminal_blocked",
          repo: "acme/private-app",
          suggestedTarget: "harness",
          target: null,
        },
        feedbackTitleDraft: "Blocked terminal",
        locale: "fr",
      }),
      handlers,
    );
    expect({
      cockpitSelected: collectText(
        findById(unconfiguredHarnessForm, "fb-target-cockpit"),
      ).includes("(•)"),
      createClickable:
        findById(unconfiguredHarnessForm, "fb-create-fp-prune-38")?.onClick !==
        null,
      hasHint:
        findById(unconfiguredHarnessForm, "fb-target-hint-fp-prune-38") !==
        null,
      hasPreview:
        findById(unconfiguredHarnessForm, "fb-preview-fp-prune-38") !== null,
    }).toEqual({
      cockpitSelected: false,
      createClickable: false,
      hasHint: true,
      hasPreview: false,
    });
    assertSoberPalette(unconfiguredHarnessForm);
  });

  test("places lost terminals and validations in To handle", () => {
    const baseState = makeV21State();
    const withValidationAndLost = makeV21State({
      interventions: [
        ...(baseState.interventions as readonly ReadonlyDict[]),
        {
          body: "Confirm deployment approval for release 2.4.",
          category: "validation",
          delivery: "none",
          fingerprint: "fp-val-1",
          observed_at: "2026-12-31T22:29:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-val",
          title: "Release 2.4 validation",
        },
      ],
      runs: [
        ...(baseState.runs as readonly ReadonlyDict[]),
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-lost-1",
          sha: null,
          started_at: "2026-12-31T21:00:00Z",
          state: "lost",
          terminal_id: "t-gone",
          updated_at: "2026-12-31T22:00:00Z",
          verdict: null,
          work_id: "github:acme/webapp/issues/77",
        },
      ],
    });
    const vm = buildViewModel(
      withValidationAndLost,
      [
        { address: "t-pol641", state: "live", status: "idle" },
        { address: "t-val", state: "live", status: "idle" },
      ],
      NOW_MS,
      {},
      "en",
    );

    const yours = buildYoursViewModel(vm);
    expect(yours.toHandleInterventions).toHaveLength(2);
    expect(yours.lostRuns).toHaveLength(1);
    expect(yours.toHandleCount).toBe(3);
    expect(yours.totalCount).toBe(6);

    const { calls, handlers } = makeHandlers();
    const tree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ locale: "en" }),
      handlers,
    );
    expect(findById(tree, "yours-handle-fp-val-1")).not.toBeNull();
    expect(findById(tree, "yours-lost-run-lost-1")).not.toBeNull();
    findById(tree, "yours-close-lost-run-lost-1")?.onClick?.({}, makeFakeCx());
    expect(calls.closeRun).toEqual([["t-gone", "run-lost-1", "abandoned"]]);
    assertSoberPalette(tree);
  });

  test("expands bottom Triage and Feedback sections to expose #49 and #66 actions", () => {
    const vm = buildViewModel(makeV21State(), [], NOW_MS, {}, "en");
    const { calls, handlers } = makeHandlers();
    const expandedTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ foldedSections: new Set<string>(), locale: "en" }),
      handlers,
    );

    findById(
      expandedTree,
      "yours-triage-assign-github:acme/webapp/issues/49",
    )?.onClick?.({}, makeFakeCx());
    findById(
      expandedTree,
      "yours-triage-close-github:acme/webapp/issues/49",
    )?.onClick?.({}, makeFakeCx());
    expect(calls.triageIssue.map(([action]) => action)).toEqual([
      "assign",
      "close",
    ]);

    findById(expandedTree, "fb-note-fb-cand-1")?.onClick?.({}, makeFakeCx());
    expect(findById(expandedTree, "fb-dismiss-fb-cand-1")).toBeNull();
    expect(calls.noteFeedbackCandidate).toHaveLength(1);

    const hoveredTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        foldedSections: new Set<string>(),
        hoveredRow: "fb-cand-fb-cand-1",
        locale: "en",
      }),
      handlers,
    );
    findById(hoveredTree, "fb-dismiss-fb-cand-1")?.onClick?.({}, makeFakeCx());
    expect(calls.dismissFeedbackCandidate).toHaveLength(1);

    findById(expandedTree, "yours-hdr-triage")?.onClick?.({}, makeFakeCx());
    findById(expandedTree, "yours-hdr-feedback")?.onClick?.({}, makeFakeCx());
    expect(calls.toggleSection).toEqual([
      YOURS_TRIAGE_SECTION_ID,
      YOURS_FEEDBACK_SECTION_ID,
    ]);
    assertSoberPalette(expandedTree);
  });

  test("renders readable deduplicated French feedback row with clickable link, hover-only Ignorer, zero technical IDs, and one-time target picker (#122)", () => {
    const commitSha = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const state = makeV21State({
      capacity: {
        active: 0,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 1,
            public: false,
          },
        },
      },
      feedback: {
        candidates: [
          {
            cockpit_version: "0.4.0",
            count: 3,
            fingerprint: "cand1131",
            harness_fingerprint: "sha256:fcf395999999",
            last_observed_at: "2026-12-31T22:25:00Z",
            motif: "post_pr_fix_cycle",
            reason: "3 post-PR fix cycle(s) on #1131",
            repo: "SebastienElet/dotfiles",
            run_id: "fixrun11319",
            sha: commitSha,
            suggested_target: "harness",
            title: "Post-PR fix cycle on #1131 (dotfiles)",
            url: "https://github.com/SebastienElet/dotfiles/pull/1131",
            work_id: "github:SebastienElet/dotfiles/pull/1131",
          },
        ],
        cockpit_version: "0.4.0",
        harness_fingerprint: "sha256:fcf395999999",
        mode: "manual",
        targets: {
          cockpit_repo: "SebastienElet/herdr-cockpit",
          harness_repo: null,
        },
      },
    });
    const vm = buildViewModel(state, [], NOW_MS, {}, "fr");
    const { calls, handlers } = makeHandlers();
    const tree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ foldedSections: new Set<string>(), locale: "fr" }),
      handlers,
    );

    const feedbackSec = findById(tree, "yours-sec-feedback");
    const sectionText = collectText(feedbackSec);
    expect([
      sectionText.includes("dotfiles#1131"),
      sectionText.includes("3 fois"),
      sectionText.includes("Noter"),
      sectionText.includes("fcf395"),
      sectionText.includes("fixrun11319"),
      sectionText.includes(commitSha),
      sectionText.includes("0.4.0"),
      sectionText.includes("Post-PR"),
      sectionText.includes("Automatique"),
    ]).toEqual([true, true, true, false, false, false, false, false, false]);
    expect(findById(tree, "settings-feedback-mode")).toBeNull();
    expect(findById(tree, "fb-dismiss-cand1131")).toBeNull();

    findById(tree, "fb-link-cand1131")?.onClick?.({}, makeFakeCx());
    expect(calls.openUrl).toEqual([
      "https://github.com/SebastienElet/dotfiles/pull/1131",
    ]);

    const pickerTree = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        feedbackTargetPicker: { fingerprint: "cand1131" },
        foldedSections: new Set<string>(),
        locale: "fr",
      }),
      handlers,
    );
    expect(findById(pickerTree, "fb-target-picker-cand1131")).not.toBeNull();
    expect(findById(pickerTree, "fb-form-cand1131")).toBeNull();
    findById(pickerTree, "fb-pick-target-SebastienElet/dotfiles")?.onClick?.(
      {},
      makeFakeCx(),
    );
    expect(calls.chooseFeedbackTargetAndNote[0]?.[1]).toBe(
      "SebastienElet/dotfiles",
    );
    assertSoberPalette(pickerTree);
  });

  test("caps expanded triage in For you to 5 newest items out of 300 and searches all items (#121)", () => {
    const baseMs = Date.parse("2026-12-31T22:25:00Z");
    const manyTriage = Array.from({ length: 300 }, (_entry, index) => {
      const number = 2001 + index;
      return {
        author: "alice",
        body_excerpt: number === 2004 ? "Older archive migration" : "",
        created_at: new Date(baseMs - (299 - index) * 60_000).toISOString(),
        labels: [],
        number,
        repo: "acme/webapp",
        title:
          number === 2004
            ? "Older archive migration"
            : `Triage candidate ${number}`,
        url: `https://github.com/acme/webapp/issues/${number}`,
        work_id: `github:acme/webapp/issues/${number}`,
      };
    });
    const vm = buildViewModel(
      makeV21State({ triage: manyTriage }),
      [],
      NOW_MS,
      {},
      "fr",
    );
    const { handlers } = makeHandlers();
    const expanded = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({ foldedSections: new Set<string>(), locale: "fr" }),
      handlers,
    );
    expect(findById(expanded, "yours-triage-list")?.children).toHaveLength(5);
    const assignBtn = findById(
      expanded,
      "yours-triage-assign-github:acme/webapp/issues/2300",
    );
    const closeBtn = findById(
      expanded,
      "yours-triage-close-github:acme/webapp/issues/2300",
    );
    expect([
      assignBtn?.kind,
      assignBtn?.bg,
      assignBtn?.hasBorder,
      closeBtn?.kind,
      closeBtn?.bg,
      closeBtn?.hasBorder,
      findById(expanded, "yours-triage-search")?.bg,
      findById(expanded, "yours-triage-github-link")?.href,
      collectText(findById(expanded, "yours-triage-github-link")),
    ]).toEqual([
      "button",
      null,
      false,
      "button",
      null,
      false,
      TEST_THEME.background,
      "https://github.com/acme/webapp/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee",
      "Voir les 300 sur GitHub ↗",
    ]);

    const searched = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        foldedSections: new Set<string>(),
        locale: "fr",
        triageSearchQuery: "archive migration",
      }),
      handlers,
    );
    expect(
      findById(searched, "yours-triage-list")?.children.map(
        (child) => unwrapNode(child)?.id,
      ),
    ).toEqual(["yours-triage-github:acme/webapp/issues/2004"]);
  });
});

import { describe, expect, mock, test } from "bun:test";

interface FakeNode {
  kind: string;
  id: string | null;
  role: string | null;
  bg: string | null;
  borderColor: string | null;
  hasBorder: boolean;
  textColor: string | null;
  textSize: number | null;
  tooltip: string | null;
  disabled: boolean;
  open: boolean | null;
  anchor: string | null;
  trigger: unknown;
  content: unknown;
  hoverBg: string | null;
  hoverBorderColor: string | null;
  hoverTextColor: string | null;
  onClick: ((event: unknown, cx: unknown) => void) | null;
  onOpenChange: ((open: boolean, cx: unknown) => void) | null;
  children: unknown[];
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol("fake-native-rows-node");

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

function noop(): null {
  return null;
}

function isTruthy(value: unknown): boolean {
  return (
    value !== false &&
    value !== null &&
    value !== undefined &&
    value !== 0 &&
    value !== ""
  );
}

function makeElement(
  kind: string,
  options: Readonly<{ id?: string; role?: string; text?: string }> = {},
): unknown {
  const node: FakeNode = {
    anchor: null,
    bg: null,
    borderColor: null,
    children: options.text === undefined ? [] : [options.text],
    content: null,
    disabled: false,
    hasBorder: false,
    hoverBg: null,
    hoverBorderColor: null,
    hoverTextColor: null,
    id: options.id ?? null,
    kind,
    onClick: null,
    onOpenChange: null,
    open: null,
    role: options.role ?? null,
    textColor: null,
    textSize: null,
    tooltip: null,
    trigger: null,
  };
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  const handlers: Readonly<
    Record<string, (...args: readonly unknown[]) => unknown>
  > = {
    anchor: (value: unknown): unknown => {
      node.anchor = String(value);
      return proxyRef;
    },
    bg: (value: unknown): unknown => {
      node.bg = String(value);
      return proxyRef;
    },
    border_1: (): unknown => {
      node.hasBorder = true;
      return proxyRef;
    },
    border_b_1: (): unknown => {
      node.hasBorder = true;
      return proxyRef;
    },
    border_color: (value: unknown): unknown => {
      node.borderColor = String(value);
      return proxyRef;
    },
    border_t_1: (): unknown => {
      node.hasBorder = true;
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
      node.content = value;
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
        if (hoverNode.hasBorder) {
          node.hasBorder = true;
        }
      }
      return proxyRef;
    },
    id: (value: unknown): unknown => {
      node.id = String(value);
      return proxyRef;
    },
    on_click: (fn: unknown): unknown => {
      node.onClick = fn as (event: unknown, cx: unknown) => void;
      return proxyRef;
    },
    on_open_change: (fn: unknown): unknown => {
      node.onOpenChange = fn as (open: boolean, cx: unknown) => void;
      return proxyRef;
    },
    open: (value: unknown): unknown => {
      node.open = Boolean(value);
      return proxyRef;
    },
    role: (value: unknown): unknown => {
      node.role = String(value);
      return proxyRef;
    },
    text_color: (value: unknown): unknown => {
      node.textColor = String(value);
      return proxyRef;
    },
    text_size: (value: unknown): unknown => {
      node.textSize = Number(value);
      return proxyRef;
    },
    tooltip: (value: unknown): unknown => {
      node.tooltip = String(value);
      return proxyRef;
    },
    trigger: (value: unknown): unknown => {
      node.trigger = value;
      return proxyRef;
    },
    when: (condition: unknown, branch: unknown): unknown =>
      isTruthy(condition)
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
  svg: (path: string): unknown => makeElement("svg", { text: path }),
}));

await mock.module("gpui-base", () => ({
  Button: {
    new: (id: string | number): unknown =>
      makeElement("button", { id: String(id), role: "button" }),
  },
  Collapsible: { new: (): unknown => makeElement("collapsible") },
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  Link: {
    new: (id: string | number): unknown =>
      makeElement("link", { id: String(id) }),
  },
  Popover: {
    new: (id: string | number): unknown =>
      makeElement("popover", { id: String(id) }),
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

const { DEFAULT_LOCALE, normalizeLocale } =
  await import("../../mods/cockpit/i18n.js");
const { buildViewModel, createLaunchDrawer } =
  await import("../../mods/cockpit/model.js");
const { renderBanners, renderLaunchDrawer } =
  await import("../../mods/cockpit/views.js");
const { renderLaunchTab } = await import("../../mods/cockpit/views-launch.js");
const { renderYoursTab } = await import("../../mods/cockpit/views-yours.js");
const { renderActivityView } =
  await import("../../mods/cockpit/views-activity.js");
const { renderFeedbackSection } =
  await import("../../mods/cockpit/views-feedback.js");
const { renderSettingsView } =
  await import("../../mods/cockpit/views-settings.js");
const { renderQuickLaunchView } =
  await import("../../mods/cockpit/views-quick-launch.js");

function walkAll(root: unknown): readonly ReadonlyFakeNode[] {
  const out: ReadonlyFakeNode[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    const node = unwrapNode(value);
    if (!node) {
      return;
    }
    out.push(node);
    if (node.trigger !== null) {
      visit(node.trigger);
    }
    if (node.content !== null) {
      visit(node.content);
    }
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out;
}

function collectTexts(root: unknown): readonly string[] {
  const out: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      out.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    const node = unwrapNode(value);
    if (!node) {
      return;
    }
    if (node.trigger !== null) {
      visit(node.trigger);
    }
    if (node.content !== null) {
      visit(node.content);
    }
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out;
}

function findById(root: unknown, id: string): ReadonlyFakeNode | null {
  return walkAll(root).find((node) => node.id === id) ?? null;
}

function noopHandlers(): ReadonlyDict {
  return new Proxy(
    {},
    {
      get: (): (() => null) => noop,
    },
  );
}

function okSource(): ReadonlyDict {
  return {
    complete: true,
    error: null,
    observed_at: "2026-12-31T22:30:00Z",
    ok: true,
  };
}

function makeRichState(): ReadonlyDict {
  return {
    activity: [
      {
        at: "2026-12-31T22:25:00Z",
        event: "auto_launched",
        repo: "acme/webapp",
        work_id: "github:acme/webapp/issues/310",
      },
    ],
    arbitrator: {
      active_repos: [],
      full_auto_available: false,
      full_auto_blocker_codes: [],
      full_auto_blockers: [],
    },
    auto_merged_pull_requests: [],
    capacity: {
      active: 1,
      max_active: 3,
      repos: {
        "acme/webapp": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: true,
        },
      },
    },
    errors: [],
    feedback: {
      candidates: [
        {
          cockpit_version: "0.4.0",
          count: 2,
          fingerprint: "fb-1",
          motif: "run_no_pr",
          observed_at: "2026-12-31T22:15:00Z",
          repo: "acme/webapp",
          suggested_target: "harness",
          title: "Run without PR",
          url: "https://github.com/acme/webapp/issues/310",
          work_id: "github:acme/webapp/issues/310",
        },
      ],
      config: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: null,
      },
      mode: "manual",
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: null,
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [
      {
        body: "2026-12-30. Choose storage engine. A (recommended): SQLite. B: JSON files.",
        category: "decision",
        delivery: "none",
        fingerprint: "fp-dec-1",
        observed_at: "2026-12-31T20:00:00Z",
        origin: "product",
        product: {
          affects: ["storage"],
          id: "D001",
          options: [
            {
              key: "A",
              label: "SQLite",
              recommended: true,
              source_date: "2026-12-30",
            },
            {
              key: "B",
              label: "JSON files",
              recommended: false,
            },
          ],
          project: "garden",
          revision: "rev-1",
          unlocks: ["GAR-12"],
        },
        repo: "acme/webapp",
        title: "D001 · Stockage",
      },
      {
        body: "Which layout should I implement?\nA: Texte libre\nB: Deux colonnes",
        category: "human_action",
        delivery: "none",
        fingerprint: "fp-q-1",
        observed_at: "2026-12-31T22:20:00Z",
        options: [
          { key: "A", label: "Texte libre" },
          { key: "B", label: "Deux colonnes" },
        ],
        origin: "agent",
        repo: "acme/webapp",
        terminal_id: "term-q",
        title: "GAR-41 · Question",
      },
      {
        body: "Worktree has untracked files.",
        category: "human_action",
        delivery: "none",
        fingerprint: "fp-prune-1",
        observed_at: "2026-12-31T22:18:00Z",
        origin: "agent",
        prune_failure: {
          cause: "untracked files",
          path: "/tmp/wt/issue-310",
          repo: "acme/webapp",
          worktree: "issue-310",
        },
        repo: "acme/webapp",
        title: "Prune failed",
      },
      {
        body: "Waiting for manual validation.",
        category: "validation",
        delivery: "none",
        fingerprint: "fp-val-1",
        observed_at: "2026-12-31T22:22:00Z",
        origin: "agent",
        repo: "acme/webapp",
        terminal_id: "term-val",
        title: "Validation required",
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
        run_id: "run-lost-1",
        sha: null,
        started_at: "2026-12-31T21:00:00Z",
        state: "lost",
        terminal_id: "term-gone",
        updated_at: "2026-12-31T22:00:00Z",
        verdict: null,
        work_id: "github:acme/webapp/issues/311",
      },
    ],
    sources: {
      hc: okSource(),
      inbox: okSource(),
      repos: {
        "acme/webapp": {
          forge: okSource(),
          tracker: okSource(),
          triage: okSource(),
        },
      },
    },
    tickets: [
      {
        blocked_by: [],
        key: "#310",
        pr: null,
        priority: "P1",
        repo: "acme/webapp",
        run_id: null,
        state: "ready",
        title: "Native rows and ghost buttons",
        tracker: "github",
        updated_at: "2026-12-31T20:00:00Z",
        url: "https://github.com/acme/webapp/issues/310",
        work_id: "github:acme/webapp/issues/310",
      },
      {
        blocked_by: [],
        key: "#312",
        pr: null,
        priority: "P2",
        repo: "acme/webapp",
        run_id: null,
        state: "ready",
        title: "Second ticket",
        tracker: "github",
        updated_at: "2026-12-31T20:05:00Z",
        url: "https://github.com/acme/webapp/issues/312",
        work_id: "github:acme/webapp/issues/312",
      },
    ],
    triage: [
      {
        author: "alice",
        body_excerpt: "Check unassigned ticket",
        created_at: "2026-12-31T21:00:00Z",
        labels: [],
        number: 315,
        repo: "acme/webapp",
        title: "Unassigned request",
        url: "https://github.com/acme/webapp/issues/315",
        work_id: "github:acme/webapp/issues/315",
      },
    ],
    v: 1,
  };
}

function makeUi(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    activityEventFilter: "all",
    activityRepoFilter: "all",
    arbitrateDrawerOpen: false,
    arbitrateRepo: "acme/webapp",
    busyAction: null,
    busyConfig: null,
    compact: false,
    drawer: null,
    expandedActivityKey: null,
    expandedDecisions: new Set<string>(),
    feedbackDraft: null,
    feedbackNoteInput: {},
    feedbackTargetPicker: null,
    feedbackTitleDraft: "",
    feedbackTitleInput: {},
    foldedSections: new Set<string>(),
    hoveredRow: null,
    lastCreatedFeedback: null,
    lastDraftByFp: {},
    nowMs: NOW_MS,
    openLaunchMenuId: null,
    productConfirm: null,
    replyDraft: "",
    replyInput: {},
    replyingFp: null,
    triageErrors: {},
    ...overrides,
  };
}

function makeDefaultVm(): unknown {
  return buildViewModel(
    makeRichState(),
    [
      { address: "term-q", state: "live", status: "idle" },
      { address: "term-val", state: "live", status: "idle" },
    ],
    NOW_MS,
    {},
  );
}

function assertStringsPresent(
  text: string,
  expected: readonly string[],
  forbidden: readonly string[],
): void {
  for (const needle of expected) {
    expect(text).toContain(needle);
  }
  for (const needle of forbidden) {
    expect(text).not.toContain(needle);
  }
}

function requireNode(root: unknown, id: string): ReadonlyFakeNode {
  const found = findById(root, id);
  if (found === null) {
    throw new Error(`Expected node with id ${id}`);
  }
  return found;
}

describe("cockpit native rows, ghost buttons, Popover menu, and French default (#120)", () => {
  test("defaults locale to French while preserving explicit English normalization", () => {
    expect(DEFAULT_LOCALE).toBe("fr");
    expect([
      normalizeLocale(),
      normalizeLocale(""),
      normalizeLocale("de-DE"),
      normalizeLocale("fr-FR"),
      normalizeLocale("en"),
      normalizeLocale("en-US"),
    ]).toEqual(["fr", "fr", "fr", "fr", "en", "en"]);

    const vm = makeDefaultVm();
    const yoursText = collectTexts(
      renderYoursTab(TEST_THEME, vm, makeUi(), noopHandlers()),
    ).join(" | ");
    const launchText = collectTexts(
      renderLaunchTab(
        TEST_THEME,
        vm,
        makeUi({
          openLaunchMenuId: "launch-ticket-github:acme/webapp/issues/310",
        }),
        noopHandlers(),
      ),
    ).join(" | ");
    const settingsText = collectTexts(
      renderSettingsView(TEST_THEME, vm, makeUi(), noopHandlers()),
    ).join(" | ");
    const activityText = collectTexts(
      renderActivityView(TEST_THEME, vm, makeUi(), noopHandlers()),
    ).join(" | ");

    assertStringsPresent(
      yoursText,
      ["Décider", "À trier"],
      ["Decide", "To triage"],
    );
    assertStringsPresent(
      launchText,
      ["Lancer", "M'assigner", "Fermer", "Passer en #1"],
      ["Launch", "Assign to me", "Pin to top"],
    );
    assertStringsPresent(
      settingsText,
      ["Réglages", "Capacité globale"],
      ["Settings", "Global capacity"],
    );
    assertStringsPresent(activityText, ["Historique"], ["History"]);
  });

  test("no cockpit action has a border or t.solid background, and no cockpit text uses 10.5px", () => {
    const vm = makeDefaultVm();
    const drawer = createLaunchDrawer(
      {
        actionKey: "launch:github:acme/webapp/issues/310",
        branch: "issue-310",
        kind: "ticket",
        modeLabel: "Manuel",
        repo: "acme/webapp",
        template: "codex",
        title: "Native rows",
        typeLabel: "Ticket",
        workId: "github:acme/webapp/issues/310",
      },
      "/tmp/prompt.md",
    );

    const trees = [
      renderYoursTab(
        TEST_THEME,
        vm,
        makeUi({
          arbitrateDrawerOpen: true,
          expandedDecisions: new Set(["fp-dec-1"]),
          feedbackTargetPicker: { fingerprint: "fb-1" },
          hoveredRow: "fb-cand-fb-1",
          productConfirm: {
            action: "decide",
            fp: "fp-dec-1",
            optionKey: "A",
          },
        }),
        noopHandlers(),
      ),
      renderLaunchTab(
        TEST_THEME,
        vm,
        makeUi({
          openLaunchMenuId: "launch-ticket-github:acme/webapp/issues/310",
        }),
        noopHandlers(),
      ),
      renderLaunchDrawer(TEST_THEME, drawer, makeUi(), noopHandlers()),
      renderBanners(
        TEST_THEME,
        vm,
        NOW_MS,
        false,
        { detail: null, level: "warn", text: "Attention" },
        noop,
        {
          expiresAt: NOW_MS + 5000,
          fingerprint: "fp-1",
          id: 1,
          kind: "close",
          runId: "r-1",
          staged: null,
          startedAt: NOW_MS,
          status: "pending",
          targetLabel: "#310",
          terminalId: "t1",
          workId: "github:acme/webapp/issues/310",
        },
        noop,
      ),
      renderActivityView(
        TEST_THEME,
        vm,
        makeUi({ expandedActivityKey: "0" }),
        noopHandlers(),
      ),
      renderSettingsView(TEST_THEME, vm, makeUi(), noopHandlers()),
      renderFeedbackSection(
        TEST_THEME,
        vm,
        makeUi({
          lastCreatedFeedback: {
            issueUrl: "https://github.com/acme/webapp/issues/500",
            targetRepo: "acme/webapp",
            title: "Created",
          },
        }),
        noopHandlers(),
      ),
      renderQuickLaunchView(
        TEST_THEME,
        {
          agent: "codex",
          filteredProjects: [{ detail: "/tmp/app", id: "p1", name: "webapp" }],
          mode: "main",
          selectedProject: { detail: "/tmp/app", id: "p1", name: "webapp" },
        },
        {
          branchFocused: false,
          branchInput: {},
          busy: false,
          error: null,
          handle: {},
          projectSearchFocused: false,
          projectSearchInput: {},
          promptFocused: false,
          promptInput: {},
        },
        noopHandlers(),
      ),
    ];

    for (const tree of trees) {
      for (const node of walkAll(tree)) {
        expect(node.bg).not.toBe(TEST_THEME.solid);
        expect(node.hoverBg).not.toBe(TEST_THEME.solid);
        expect(node.textSize).not.toBe(10.5);

        const isAction =
          node.kind === "button" ||
          node.role === "button" ||
          node.role === "menu_item";
        if (isAction) {
          expect(node.hasBorder).toBe(false);
          expect(node.borderColor).toBeNull();
          expect(node.hoverBorderColor).toBeNull();
        }
      }
    }

    const launchBtn = requireNode(
      trees[1],
      "launch-btn-github:acme/webapp/issues/310",
    );
    expect({
      bg: launchBtn.bg,
      hoverBg: launchBtn.hoverBg,
      kind: launchBtn.kind,
      textColor: launchBtn.textColor,
    }).toEqual({
      bg: null,
      hoverBg: TEST_THEME.hover,
      kind: "button",
      textColor: TEST_THEME.foreground,
    });
  });

  test("decisions, questions, and drawers have no cards, use t.hover/t.selected, and render option letters in t.raised pills", () => {
    const vm = makeDefaultVm();
    const yoursCollapsed = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi(),
      noopHandlers(),
    );
    const yoursExpanded = renderYoursTab(
      TEST_THEME,
      vm,
      makeUi({
        arbitrateDrawerOpen: true,
        expandedDecisions: new Set(["fp-dec-1"]),
        replyingFp: "fp-q-1",
      }),
      noopHandlers(),
    );

    const decRow = requireNode(yoursCollapsed, "yours-dec-fp-dec-1");
    expect({
      bg: decRow.bg,
      expandedBg: requireNode(yoursExpanded, "yours-dec-fp-dec-1").bg,
      hasBorder: decRow.hasBorder,
      toggleHover: requireNode(yoursCollapsed, "yours-dec-toggle-fp-dec-1")
        .hoverBg,
    }).toEqual({
      bg: null,
      expandedBg: TEST_THEME.selected,
      hasBorder: false,
      toggleHover: TEST_THEME.hover,
    });

    const idleQuestion = requireNode(yoursCollapsed, "yours-q-fp-q-1");
    const activeQuestion = requireNode(yoursExpanded, "yours-q-fp-q-1");
    expect({
      activeBg: activeQuestion.bg,
      hasBorder: idleQuestion.hasBorder,
      idleBg: idleQuestion.bg,
      idleHover: idleQuestion.hoverBg,
    }).toEqual({
      activeBg: TEST_THEME.selected,
      hasBorder: false,
      idleBg: null,
      idleHover: TEST_THEME.hover,
    });

    const qOpt = requireNode(yoursCollapsed, "yours-q-opt-fp-q-1-0");
    const letterPill = walkAll(qOpt).find(
      (node) => collectTexts(node).join("") === "A",
    );
    expect({
      drawerBorder: requireNode(yoursExpanded, "arbitrator-bar").hasBorder,
      hasBorder: qOpt.hasBorder,
      hoverBg: qOpt.hoverBg,
      letterBg: letterPill?.bg ?? null,
      role: qOpt.role,
    }).toEqual({
      drawerBorder: false,
      hasBorder: false,
      hoverBg: TEST_THEME.hover,
      letterBg: TEST_THEME.raised,
      role: "button",
    });
  });

  test("launch rows have no card, highlight hover/selection, and render issue numbers as plain text", () => {
    const vm = makeDefaultVm();
    const launchClosed = renderLaunchTab(
      TEST_THEME,
      vm,
      makeUi({ hoveredRow: "launch-ticket-github:acme/webapp/issues/310" }),
      noopHandlers(),
    );
    const launchList = requireNode(launchClosed, "launch-items-list");
    const hoveredRow = requireNode(
      launchClosed,
      "launch-ticket-github:acme/webapp/issues/310",
    );
    const hasRaisedNumberPill = walkAll(hoveredRow).some(
      (node) =>
        node.bg === TEST_THEME.raised &&
        collectTexts(node).some((txt) => txt.includes("#310")),
    );

    expect({
      hasRaisedNumberPill,
      hasTextPrefix: collectTexts(hoveredRow).some((txt) =>
        txt.includes("#310 ·"),
      ),
      listBg: launchList.bg,
      listHasBorder: launchList.hasBorder,
      rowHoverBg: hoveredRow.bg,
    }).toEqual({
      hasRaisedNumberPill: false,
      hasTextPrefix: true,
      listBg: null,
      listHasBorder: false,
      rowHoverBg: TEST_THEME.hover,
    });
  });

  test("overflow menu opens in a floating Popover without shifting or adding rows in the launch list", () => {
    const vm = buildViewModel(makeRichState(), [], NOW_MS, {});
    const events: unknown[] = [];
    const handlers = {
      ...noopHandlers(),
      openUrl: (url: unknown): number => events.push(["open", url]),
      toggleLaunchMenu: (id: unknown): number => events.push(["menu", id]),
      togglePin: (workId: unknown, pin: unknown): number =>
        events.push(["pin", workId, pin]),
    };

    const closedTree = renderLaunchTab(
      TEST_THEME,
      vm,
      makeUi({ openLaunchMenuId: null }),
      handlers,
    );
    const openTree = renderLaunchTab(
      TEST_THEME,
      vm,
      makeUi({
        openLaunchMenuId: "launch-ticket-github:acme/webapp/issues/310",
      }),
      handlers,
    );

    const closedList = requireNode(closedTree, "launch-items-list");
    const openList = requireNode(openTree, "launch-items-list");
    const closedFirst = unwrapNode(closedList.children[0]);
    const openFirst = unwrapNode(openList.children[0]);
    const closedPopover = requireNode(
      closedTree,
      "launch-menu-popover-github:acme/webapp/issues/310",
    );
    const openPopover = requireNode(
      openTree,
      "launch-menu-popover-github:acme/webapp/issues/310",
    );

    expect({
      firstChildCountMatch:
        openFirst?.children.length === closedFirst?.children.length,
      firstId: openFirst?.id,
      firstSelectedBg: openFirst?.bg,
      hasContent:
        findById(
          openPopover.content,
          "launch-menu-github:acme/webapp/issues/310",
        ) !== null,
      hasTrigger:
        findById(
          openPopover.trigger,
          "launch-menu-btn-github:acme/webapp/issues/310",
        ) !== null,
      listCountMatch: openList.children.length === closedList.children.length,
      popoverClosedOpen: closedPopover.open,
      popoverKind: openPopover.kind,
      popoverOpen: openPopover.open,
    }).toEqual({
      firstChildCountMatch: true,
      firstId: "launch-ticket-github:acme/webapp/issues/310",
      firstSelectedBg: TEST_THEME.selected,
      hasContent: true,
      hasTrigger: true,
      listCountMatch: true,
      popoverClosedOpen: false,
      popoverKind: "popover",
      popoverOpen: true,
    });

    const fakeCx = { stop_propagation: noop };
    closedPopover.onOpenChange?.(true, fakeCx);
    openPopover.onOpenChange?.(false, fakeCx);
    requireNode(
      openPopover.content,
      "launch-menu-pin-github:acme/webapp/issues/310",
    ).onClick?.({}, fakeCx);
    requireNode(
      openPopover.content,
      "launch-menu-open-github:acme/webapp/issues/310",
    ).onClick?.({}, fakeCx);

    expect(events).toEqual([
      ["menu", "launch-ticket-github:acme/webapp/issues/310"],
      ["menu", null],
      ["menu", null],
      ["pin", "github:acme/webapp/issues/310", true],
      ["menu", null],
      ["open", "https://github.com/acme/webapp/issues/310"],
    ]);
  });
});

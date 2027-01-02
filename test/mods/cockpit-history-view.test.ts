import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  formatActivityActionTitle,
  formatActivityDetailLine,
  formatActivityMetaLine,
} from "../../mods/cockpit/activity-model.js";
import type Cockpit from "../../mods/cockpit/main.js";
import { buildViewModel } from "../../mods/cockpit/model.js";
import { getTabs } from "../../mods/cockpit/i18n.js";
import type { renderActivityView } from "../../mods/cockpit/views-activity.js";

interface FakeNode {
  bg: string | null;
  borderColor: string | null;
  children: unknown[];
  id: string | null;
  kind: string;
  onClick: ((event: unknown, cx: unknown) => void) | null;
  role: string | null;
  textColor: string | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

interface FakeInputControl {
  blurCount: number;
  focusCount: number;
  readonly blur: () => void;
  readonly focus: () => void;
  readonly on: () => unknown;
  readonly release: () => unknown;
  readonly set_value: (nextValue: string) => void;
  readonly value: () => string;
}

interface MockModuleSnapshot {
  readonly gpuiBase: ReadonlyDict | null;
  readonly gpuiKit: ReadonlyDict | null;
  readonly herdr: ReadonlyDict | null;
}

const NODE_KEY = Symbol("history-fake-node");
const NOW_MS = Date.parse("2027-01-01T16:40:00.000Z");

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

const SAMPLE_ACTIVITY = [
  {
    at: "2027-01-01T16:32:00.000Z",
    branch: "issue-45",
    event: "auto_closed",
    kind: "ticket",
    reason: "no_change",
    repo: "acme/herdr-cockpit",
    run_id: "20270101T162000Z-a1b2c3",
    work_id: "github:acme/herdr-cockpit/issues/45",
  },
  {
    at: "2027-01-01T16:28:00.000Z",
    branch: "fix/pr-44",
    event: "auto_launched",
    kind: "fix",
    reason: "auto_rebase",
    repo: "acme/herdr-cockpit",
    run_id: "20270101T162800Z-d4e5f6",
    sha: "1234567890abcdef1234567890abcdef12345678",
    work_id: "github:acme/herdr-cockpit/pull/44",
  },
  {
    at: "2027-01-01T16:15:00.000Z",
    event: "auto_skipped",
    kind: "fix",
    reason: "auto_rebase_disabled",
    repo: "work/api",
    run_id: null,
    work_id: "bitbucket:work/api/pull-requests/89",
  },
  {
    at: "2027-01-01T15:50:00.000Z",
    branch: "issue-38",
    event: "auto_pruned",
    kind: "ticket",
    reason: "worktree_removed",
    repo: "acme/herdr-cockpit",
    run_id: null,
    work_id: "github:acme/herdr-cockpit/issues/38",
  },
  {
    at: "2027-01-01T15:20:00.000Z",
    branch: "feat/124",
    event: "auto_merged",
    kind: "fix",
    reason: "auto_merge_ready",
    repo: "work/api",
    run_id: null,
    work_id: "github:work/api/pull/124",
  },
  {
    at: "2026-12-30T10:00:00.000Z",
    detail: "fatal: locked worktree",
    event: "prune_failed",
    reason: "worktree_prune_failed",
    repo: "acme/herdr-cockpit",
    run_id: null,
    work_id: "linear:ENG-38",
  },
] as const;

let previousMocks: MockModuleSnapshot = {
  gpuiBase: null,
  gpuiKit: null,
  herdr: null,
};
let renderActivityViewFn: typeof renderActivityView | null = null;
let CockpitViewClass: typeof Cockpit | null = null;

function noop(): null {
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

function isFakeElement(
  value: unknown,
): value is Readonly<Record<typeof NODE_KEY, FakeNode>> {
  return typeof value === "object" && value !== null && NODE_KEY in value;
}

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  return isFakeElement(value) ? value[NODE_KEY] : null;
}

function createFakeNode(kind: string, initialText?: string): FakeNode {
  return {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    id: null,
    kind,
    onClick: null,
    role: null,
    textColor: null,
  };
}

function makeFakeElement(kind: string, initialText?: string): unknown {
  const node = createFakeNode(kind, initialText);
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  const handlers: Readonly<
    Record<string, (...args: readonly unknown[]) => unknown>
  > = {
    bg: (color: unknown): unknown => {
      node.bg = String(color);
      return proxyRef;
    },
    border_color: (color: unknown): unknown => {
      node.borderColor = String(color);
      return proxyRef;
    },
    child: (child: unknown): unknown => {
      if (child !== null && child !== undefined && child !== false) {
        node.children.push(child);
      }
      return proxyRef;
    },
    children: (items: unknown): unknown => {
      for (const item of items as Iterable<unknown>) {
        if (item !== null && item !== undefined && item !== false) {
          node.children.push(item);
        }
      }
      return proxyRef;
    },
    id: (nextId: unknown): unknown => {
      node.id = String(nextId);
      return proxyRef;
    },
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as (event: unknown, cx: unknown) => void;
      return proxyRef;
    },
    role: (nextRole: unknown): unknown => {
      node.role = String(nextRole);
      return proxyRef;
    },
    text_color: (color: unknown): unknown => {
      node.textColor = String(color);
      return proxyRef;
    },
    when: (condition: unknown, branch: unknown): unknown =>
      isTruthyCondition(condition)
        ? (branch as (el: unknown) => unknown)(proxyRef)
        : proxyRef,
  };

  proxyRef = new Proxy(
    { [NODE_KEY]: node },
    {
      get(target, prop): unknown {
        if (prop === NODE_KEY) {
          return target[NODE_KEY];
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
  public readonly fakeView = true;
}

function createFakeInputState(
  opts?: Readonly<{ value?: string }>,
): FakeInputControl {
  let current = opts?.value ?? "";
  const control: FakeInputControl = {
    blurCount: 0,
    focusCount: 0,
    blur(): void {
      control.blurCount += 1;
    },
    focus(): void {
      control.focusCount += 1;
    },
    on: noop,
    release: noop,
    set_value(nextValue: string): void {
      current = nextValue;
    },
    value(): string {
      return current;
    },
  };
  return control;
}

async function tryImportModule(
  specifier: string,
): Promise<ReadonlyDict | null> {
  try {
    return { ...(await import(specifier)) } as ReadonlyDict;
  } catch {
    return null;
  }
}

beforeAll(async () => {
  previousMocks = {
    gpuiBase: await tryImportModule("gpui-base"),
    gpuiKit: await tryImportModule("gpui-kit"),
    herdr: await tryImportModule("herdr"),
  };

  await mock.module("gpui-kit", () => ({
    View: FakeView,
    div: (): unknown => makeFakeElement("div"),
    svg: (path: string): unknown => makeFakeElement("svg", path),
  }));

  await mock.module("gpui-base", () => ({
    Button: {
      new: (id: string | number): unknown =>
        (makeFakeElement("button") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    Collapsible: { new: (): unknown => makeFakeElement("collapsible") },
    Input: { new: (): unknown => makeFakeElement("input") },
    InputState: { new: createFakeInputState },
    Link: {
      new: (id: string | number): unknown =>
        (makeFakeElement("link") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    Popover: {
      new: (id: string | number): unknown =>
        (makeFakeElement("popover") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    ScrollHandle: { new: (): ReadonlyDict => ({}) },
    Textarea: { new: (): unknown => makeFakeElement("textarea") },
    TextareaState: { new: createFakeInputState },
    h_flex: (): unknown => makeFakeElement("h_flex"),
    v_flex: (): unknown => makeFakeElement("v_flex"),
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
    props: (): null => null,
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

  const viewsActivity = await import("../../mods/cockpit/views-activity.js");
  const mainMod = await import("../../mods/cockpit/main.js");
  renderActivityViewFn = viewsActivity.renderActivityView;
  CockpitViewClass = mainMod.default;
});

afterAll(async () => {
  if (previousMocks.gpuiKit !== null) {
    const saved = previousMocks.gpuiKit;
    await mock.module("gpui-kit", () => saved);
  }
  if (previousMocks.gpuiBase !== null) {
    const saved = previousMocks.gpuiBase;
    await mock.module("gpui-base", () => saved);
  }
  if (previousMocks.herdr !== null) {
    const saved = previousMocks.herdr;
    await mock.module("herdr", () => saved);
  }
});

function walkNodes(root: unknown): readonly ReadonlyFakeNode[] {
  const nodes: ReadonlyFakeNode[] = [];
  const visit = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const entry of item) {
        visit(entry);
      }
      return;
    }
    const node = unwrapNode(item);
    if (node === null) {
      return;
    }
    nodes.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return nodes;
}

function findById(root: unknown, id: string): ReadonlyFakeNode | null {
  return walkNodes(root).find((node) => node.id === id) ?? null;
}

function collectText(node: ReadonlyFakeNode | null): string {
  if (node === null) {
    return "";
  }
  const parts: string[] = [];
  const visit = (item: unknown): void => {
    if (typeof item === "string" || typeof item === "number") {
      parts.push(String(item));
      return;
    }
    const unwrapped = unwrapNode(item);
    if (unwrapped === null) {
      return;
    }
    for (const child of unwrapped.children) {
      visit(child);
    }
  };
  for (const child of node.children) {
    visit(child);
  }
  return parts.join(" ");
}

function assertOnlyErrorInVividColor(
  tree: unknown,
  expectedErrorText: string,
): void {
  const nodes = walkNodes(tree);
  const attentionNodes = nodes.filter(
    (node) =>
      node.bg === TEST_THEME.blocked ||
      node.borderColor === TEST_THEME.blocked ||
      node.textColor === TEST_THEME.blocked,
  );
  expect(attentionNodes).toHaveLength(1);
  expect(collectText(attentionNodes[0] ?? null)).toContain(expectedErrorText);
  for (const node of nodes) {
    expect(FORBIDDEN_COLORS).not.toContain(node.bg ?? "");
    expect(FORBIDDEN_COLORS).not.toContain(node.borderColor ?? "");
    expect(FORBIDDEN_COLORS).not.toContain(node.textColor ?? "");
  }
}

function makeState(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    activity: SAMPLE_ACTIVITY,
    capacity: { active: 1, max_active: 4, repos: {} },
    errors: [],
    generated_at: "2027-01-01T16:39:00.000Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [
      {
        attempt: 1,
        kind: "fix",
        repo: "acme/herdr-cockpit",
        run_id: "20270101T162800Z-d4e5f6",
        sha: "1234567890abcdef1234567890abcdef12345678",
        started_at: "2027-01-01T16:28:00.000Z",
        state: "active",
        terminal_id: "t44",
        updated_at: "2027-01-01T16:29:00.000Z",
        verdict: null,
        work_id: "github:acme/herdr-cockpit/pull/44",
      },
    ],
    sources: {
      hc: {
        complete: true,
        error: null,
        observed_at: "2027-01-01T16:39:00.000Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2027-01-01T16:39:00.000Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
    ...overrides,
  };
}

function makeCx(): Readonly<{
  readonly focus_handle: () => Readonly<{ readonly focus: () => void }>;
  readonly getCounts: () => Readonly<{
    readonly handleFocus: number;
    readonly notified: number;
    readonly openedUrls: readonly string[];
    readonly stopped: number;
  }>;
  readonly notify: () => void;
  readonly open_url: (url: string) => void;
  readonly stop_propagation: () => void;
}> {
  let handleFocus = 0;
  let notified = 0;
  let stopped = 0;
  const openedUrls: string[] = [];
  return {
    focus_handle: () => ({
      focus(): void {
        handleFocus += 1;
      },
    }),
    getCounts: () => ({
      handleFocus,
      notified,
      openedUrls,
      stopped,
    }),
    notify(): void {
      notified += 1;
    },
    open_url(url: string): void {
      openedUrls.push(url);
    },
    stop_propagation(): void {
      stopped += 1;
    },
  };
}

function makeCockpitInstance(locale: "en" | "fr" = "fr"): Readonly<{
  readonly cockpit: Cockpit;
  readonly cx: ReturnType<typeof makeCx>;
}> {
  if (CockpitViewClass === null) {
    throw new Error("Cockpit class not initialized");
  }
  const cx = makeCx();
  const cockpit = new CockpitViewClass();
  cockpit.init({ locale, tab: "yours" }, cx);
  cockpit.parsed = {
    error: null,
    kind: "ready",
    state: makeState(),
  };
  return { cockpit, cx };
}

function renderHistory(
  vm: unknown,
  uiOverrides: Readonly<Record<string, unknown>>,
  handlers: Readonly<Record<string, unknown>>,
): unknown {
  if (renderActivityViewFn === null) {
    throw new Error("renderActivityView not initialized");
  }
  return renderActivityViewFn(
    TEST_THEME,
    vm,
    {
      activityEventFilter: "all",
      activityRepoFilter: "all",
      expandedActivityKey: null,
      hoveredRow: null,
      locale: "fr",
      nowMs: NOW_MS,
      ...uiOverrides,
    },
    handlers,
  );
}

describe("cockpit History secondary view (#83)", () => {
  test("formats French and English action titles and repo-reason metadata for all 6 event types", () => {
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[0], "fr")).toBe(
      "Clôture auto · #45",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[1], "fr")).toBe(
      "Lancement auto · PR #44",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[2], "fr")).toBe(
      "Ignoré · PR #89",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[3], "fr")).toBe(
      "Nettoyage auto · #38",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[4], "fr")).toBe(
      "Fusion auto · PR #124",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[5], "fr")).toBe(
      "Échec du nettoyage · ENG-38",
    );
    expect(formatActivityActionTitle(SAMPLE_ACTIVITY[0], "en")).toBe(
      "Auto-closed · #45",
    );
    expect(formatActivityMetaLine(SAMPLE_ACTIVITY[0], "fr")).toBe(
      "herdr-cockpit · ticket · no_change · worktree terminé",
    );
    expect(formatActivityMetaLine(SAMPLE_ACTIVITY[2], "en")).toBe(
      "api · fix · auto_rebase off",
    );
  });

  test("renders History back bar, filters, 24h count, expandable technical detail, Open targets, and error-only vivid color", () => {
    const vm = buildViewModel(
      makeState(),
      [{ address: "t44", state: "live" }],
      NOW_MS,
      {},
      "fr",
    );
    const events: string[] = [];
    const expandedKey =
      "2027-01-01T16:28:00.000Z:auto_launched:github:acme/herdr-cockpit/pull/44:20270101T162800Z-d4e5f6:1";
    const tree = renderHistory(
      vm,
      { expandedActivityKey: expandedKey },
      {
        closeSecondary: (): void => {
          events.push("close");
        },
        focusTerminal: (terminalId: string): void => {
          events.push(`terminal:${terminalId}`);
        },
        openUrl: (url: string): void => {
          events.push(`url:${url}`);
        },
        setActivityEvent: noop,
        setActivityRepo: noop,
        setHoveredRow: noop,
        toggleActivityRow: (rowKey: string): void => {
          events.push(`toggle:${rowKey}`);
        },
      },
    );

    const backButton = findById(tree, "secondary-back");
    expect(collectText(backButton)).toContain("‹ Cockpit");
    backButton?.onClick?.({}, makeCx());
    expect(events).toContain("close");

    const filterText = collectText(findById(tree, "activity-filters"));
    expect(filterText).toContain("Tous les dépôts");
    expect(filterText).toContain("Tous les événements");
    expect(filterText).toContain("Dernières 24 h · 5 événements");

    expect(collectText(findById(tree, `act-detail-${expandedKey}`))).toBe(
      formatActivityDetailLine(SAMPLE_ACTIVITY[1]),
    );

    const clickCx = makeCx();
    findById(tree, "act-open-1")?.onClick?.({}, clickCx);
    findById(tree, "act-open-0")?.onClick?.({}, clickCx);
    expect(findById(tree, "act-open-5")).toBeNull();
    expect(events).toEqual([
      "close",
      "terminal:t44",
      "url:https://github.com/acme/herdr-cockpit/issues/45",
    ]);
    expect(clickCx.getCounts().stopped).toBe(2);
    assertOnlyErrorInVividColor(tree, "Échec du nettoyage · ENG-38");
  });

  test("combines repo and event filters in the History view and renders empty-filtered copy when none match", () => {
    const vm = buildViewModel(makeState(), [], NOW_MS, {}, "en");
    const noopHandlers = {
      closeSecondary: noop,
      focusTerminal: noop,
      openUrl: noop,
      setActivityEvent: noop,
      setActivityRepo: noop,
      setHoveredRow: noop,
      toggleActivityRow: noop,
    };

    const filteredTree = renderHistory(
      vm,
      {
        activityEventFilter: "auto_merged",
        activityRepoFilter: "work/api",
        locale: "en",
      },
      noopHandlers,
    );
    const listText = collectText(findById(filteredTree, "activity-list"));
    expect(listText).toContain("Auto-merged · PR #124");
    expect(listText).not.toContain("Auto-closed · #45");
    expect(collectText(findById(filteredTree, "activity-filters"))).toContain(
      "Last 24h · 1 event",
    );

    const emptyTree = renderHistory(
      vm,
      {
        activityEventFilter: "auto_merged",
        activityRepoFilter: "acme/herdr-cockpit",
        locale: "en",
      },
      noopHandlers,
    );
    expect(findById(emptyTree, "activity-list")).toBeNull();
    expect(collectText(findById(emptyTree, "activity-view"))).toContain(
      "No activity matches the active filters.",
    );
  });

  test("opens History from footer without adding a tab, highlights footer icon button, and restores active tab on back", () => {
    expect(getTabs("fr").some((tab) => tab.id === "history")).toBe(false);
    const { cockpit, cx } = makeCockpitInstance("fr");
    cockpit.selectTab("launch", cx);

    const beforeTree = cockpit.render(cx);
    const footerBefore = findById(beforeTree, "footer-secondary-history");
    expect(footerBefore).not.toBeNull();
    expect(footerBefore?.bg).toBeNull();
    expect(findById(beforeTree, "activity-view")).toBeNull();

    footerBefore?.onClick?.({}, cx);
    expect(cockpit.nav).toEqual({
      activeTab: "launch",
      secondaryView: "history",
    });

    const historyTree = cockpit.render(cx);
    const footerActive = findById(historyTree, "footer-secondary-history");
    expect(footerActive?.bg).toBe(TEST_THEME.selected);
    expect(findById(historyTree, "activity-view")).not.toBeNull();

    findById(historyTree, "secondary-back")?.onClick?.({}, cx);
    expect(cockpit.nav).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });
  });

  test("preserves reply draft and hides launch drawer across History round-trip while allowing Escape exit", () => {
    const { cockpit, cx } = makeCockpitInstance("fr");
    const replyInput = cockpit.replyInput as unknown as FakeInputControl;
    cockpit.replyingFp = "fp-agent-1";
    cockpit.replyInput.set_value("Keep the stricter schema validation.");
    cockpit.lastDraftByFp = { "fp-other": "Earlier unsent answer" };
    cockpit.drawer = {
      actionKey: "launch:github:acme/herdr-cockpit/issues/45",
      blockReason: null,
      kind: "ticket",
      promptExpanded: false,
      promptLoading: false,
      promptText: "Prompt",
      repo: "acme/herdr-cockpit",
      template: "claude",
      title: "Issue 45",
      workId: "github:acme/herdr-cockpit/issues/45",
    };

    cockpit.toggleSecondaryView("history", cx);
    expect(cockpit.nav.secondaryView).toBe("history");
    expect(replyInput.blurCount).toBeGreaterThanOrEqual(1);
    expect(cx.getCounts().handleFocus).toBeGreaterThanOrEqual(1);

    const historyRender = cockpit.render(cx);
    expect(findById(historyRender, "activity-view")).not.toBeNull();
    expect(findById(historyRender, "launch-drawer")).toBeNull();

    cockpit.onKeyDown({ key: "escape" }, cx);
    expect(cockpit.nav).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(cockpit.replyingFp).toBe("fp-agent-1");
    expect(cockpit.replyInput.value()).toBe(
      "Keep the stricter schema validation.",
    );
    expect(cockpit.lastDraftByFp["fp-other"]).toBe("Earlier unsent answer");
    expect(cockpit.drawer?.actionKey).toBe(
      "launch:github:acme/herdr-cockpit/issues/45",
    );
    expect(replyInput.focusCount).toBeGreaterThanOrEqual(1);
  });

  test("preserves product confirmation and feedback drafts when opening and closing History", () => {
    const { cockpit, cx } = makeCockpitInstance("fr");
    const titleInput =
      cockpit.feedbackTitleInput as unknown as FakeInputControl;
    const noteInput = cockpit.feedbackNoteInput as unknown as FakeInputControl;

    cockpit.productConfirm = {
      action: "decide",
      fp: "fp-prod-1",
      optionKey: "a",
    };
    cockpit.replyInput.set_value("Ship option A first.");
    cockpit.openSecondaryView("history", cx);
    cockpit.closeSecondaryView(cx);
    expect(cockpit.productConfirm?.fp).toBe("fp-prod-1");
    expect(cockpit.replyInput.value()).toBe("Ship option A first.");

    cockpit.productConfirm = null;
    cockpit.feedbackDraft = {
      fingerprint: "fp-fb",
      key: "cand:fp-fb",
      target: "cockpit",
    };
    cockpit.feedbackTitleInput.set_value("History preserves drafts");
    cockpit.feedbackNoteInput.set_value("Unsent note text");

    cockpit.openSecondaryView("history", cx);
    cockpit.closeSecondaryView(cx);
    expect(cockpit.feedbackDraft?.fingerprint).toBe("fp-fb");
    expect(cockpit.feedbackTitleInput.value()).toBe("History preserves drafts");
    expect(cockpit.feedbackNoteInput.value()).toBe("Unsent note text");
    expect(titleInput.focusCount).toBeGreaterThanOrEqual(1);
    expect(noteInput.blurCount).toBeGreaterThanOrEqual(1);
  });
});

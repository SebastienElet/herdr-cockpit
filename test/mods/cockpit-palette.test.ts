import { describe, expect, mock, test } from "bun:test";

interface FakeNode {
  kind: string;
  id: string | null;
  bg: string | null;
  borderColor: string | null;
  textColor: string | null;
  size: number | null;
  tooltip: string | null;
  children: unknown[];
  hoverBg: string | null;
  hoverBorderColor: string | null;
  hoverTextColor: string | null;
  onClick: ((event: unknown, cx: unknown) => unknown) | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol.for("herdr-cockpit.test.fake-node");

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

const FORBIDDEN_PREFIXES: readonly string[] = [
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

function createFakeNode(kind: string, initialText?: string): FakeNode {
  return {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    hoverBg: null,
    hoverBorderColor: null,
    hoverTextColor: null,
    id: null,
    kind,
    onClick: null,
    size: null,
    textColor: null,
    tooltip: null,
  };
}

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

function makeElement(kind: string, initialText?: string): unknown {
  const node = createFakeNode(kind, initialText);
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  const handlers: Readonly<
    Record<string, (...args: readonly unknown[]) => unknown>
  > = {
    bg: (value: unknown): unknown => {
      node.bg = String(value);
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
    id: (value: unknown): unknown => {
      node.id = String(value);
      return proxyRef;
    },
    map: (transform: unknown): unknown =>
      (transform as (element: unknown) => unknown)(proxyRef),
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as (event: unknown, cx: unknown) => unknown;
      return proxyRef;
    },
    size: (value: unknown): unknown => {
      node.size = Number(value);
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
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  ScrollHandle: { new: (): ReadonlyDict => ({}) },
  Textarea: { new: (): unknown => makeElement("textarea") },
  TextareaState: { new: makeFakeInputState },
  h_flex: (): unknown => makeElement("h_flex"),
  v_flex: (): unknown => makeElement("v_flex"),
}));

let mockLayoutValue: unknown = null;
let mockPropsValue: ReadonlyDict = {};
let mockSharedValues: Readonly<Record<string, unknown>> = {};
const mockRunCalls: {
  readonly command: string;
  readonly args: unknown;
}[] = [];

await mock.module("herdr", () => ({
  agents: (): readonly unknown[] => [],
  checking: (): boolean => true,
  closeOverlay: noop,
  exec: (): Promise<ReadonlyDict> =>
    Promise.resolve({ code: 0, stderr: "", stdout: "" }),
  focused: (): null => null,
  home: (): string => "/Users/tester",
  layout: (): unknown => mockLayoutValue,
  nextCommand: (): Promise<string> => Promise.resolve(""),
  openOverlay: noop,
  props: (): ReadonlyDict => mockPropsValue,
  readTextFile: (): Promise<null> => Promise.resolve(null),
  run: (command: string, args?: unknown): null => {
    mockRunCalls.push({ args, command });
    return null;
  },
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (key: string): unknown => mockSharedValues[key],
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { buildViewModel } = await import("../../mods/cockpit/model.js");
const { buildSidebarViewModel } =
  await import("../../mods/cockpit/unified-sidebar-model.js");
const {
  renderArbitrerTab,
  renderBanners,
  renderFileTab,
  renderLaunchDrawer,
  renderPrsTab,
  renderTicketsTab,
} = await import("../../mods/cockpit/views.js");
const { renderActivityView } =
  await import("../../mods/cockpit/views-activity.js");
const { renderFeedbackSection } =
  await import("../../mods/cockpit/views-feedback.js");
const { renderSettingsView } =
  await import("../../mods/cockpit/views-settings.js");
const { renderUnifiedSidebar } =
  await import("../../mods/cockpit/unified-sidebar.js");
const { default: Cockpit } = await import("../../mods/cockpit/main.js");

function walkNodes(root: unknown): readonly ReadonlyFakeNode[] {
  const out: ReadonlyFakeNode[] = [];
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
    out.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out;
}

function nodeText(node: ReadonlyFakeNode): string {
  const parts: string[] = [];
  const visit = (item: unknown): void => {
    if (typeof item === "string" || typeof item === "number") {
      parts.push(String(item));
      return;
    }
    const child = unwrapNode(item);
    if (child === null) {
      return;
    }
    for (const nested of child.children) {
      visit(nested);
    }
  };
  visit(node);
  return parts.join(" ");
}

function allColorStrings(node: ReadonlyFakeNode): readonly string[] {
  return [
    node.bg,
    node.borderColor,
    node.textColor,
    node.hoverBg,
    node.hoverBorderColor,
    node.hoverTextColor,
  ].filter((value): value is string => typeof value === "string");
}

function assertNodeColors(node: ReadonlyFakeNode): void {
  for (const color of allColorStrings(node)) {
    const lower = color.toLowerCase();
    for (const forbidden of FORBIDDEN_PREFIXES) {
      expect(lower.startsWith(forbidden)).toBe(false);
    }
    if (lower.startsWith(TEST_THEME.blocked)) {
      expect(lower).toBe(TEST_THEME.blocked);
    }
  }
  if (node.borderColor !== null) {
    expect(node.borderColor.toLowerCase().startsWith(TEST_THEME.blocked)).toBe(
      false,
    );
  }
  if (node.hoverBorderColor !== null) {
    expect(
      node.hoverBorderColor.toLowerCase().startsWith(TEST_THEME.blocked),
    ).toBe(false);
  }
  if (node.bg !== null && node.bg.toLowerCase() === TEST_THEME.blocked) {
    expect(node.size !== null && node.size <= 8).toBe(true);
  }
}

function assertSoberPaletteInvariants(tree: unknown): void {
  for (const node of walkNodes(tree)) {
    assertNodeColors(node);
  }
}

function findAttentionNodes(tree: unknown): readonly ReadonlyFakeNode[] {
  return walkNodes(tree).filter((node) =>
    allColorStrings(node).some((color) =>
      color.toLowerCase().startsWith(TEST_THEME.blocked),
    ),
  );
}

function findById(tree: unknown, id: string): ReadonlyFakeNode | null {
  return walkNodes(tree).find((node) => node.id === id) ?? null;
}

function noopHandlers(): ReadonlyDict {
  return new Proxy(
    {},
    {
      get: (): (() => null) => noop,
    },
  );
}

function baseUi(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    actionableOnly: false,
    arbitrateDrawerOpen: false,
    arbitrateRepo: "acme/webapp",
    busyAction: null,
    busyConfig: null,
    compact: false,
    drawer: null,
    feedbackDraft: null,
    feedbackNoteInput: {},
    feedbackTitleDraft: "",
    feedbackTitleInput: {},
    foldedSections: new Set<string>(),
    hoveredRow: null,
    lastCreatedFeedback: null,
    locale: "en",
    nowMs: NOW_MS,
    originFilter: "all",
    productConfirm: null,
    replyDraft: "",
    replyInput: {},
    replyingFp: null,
    triageErrors: {},
    ...overrides,
  };
}

function makeBaseState(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    auto_merged_pull_requests: [],
    capacity: {
      active: 1,
      max_active: 3,
      repos: {
        "acme/webapp": {
          active: 1,
          auto_merge: true,
          auto_review: true,
          auto_tickets: true,
          forge: "github",
          max_active: 2,
          public: false,
        },
      },
    },
    errors: [],
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [],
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
      repos: {
        "acme/webapp": {
          forge: {
            complete: true,
            error: null,
            observed_at: "2026-12-31T22:29:58Z",
            ok: true,
          },
          tracker: {
            complete: true,
            error: null,
            observed_at: "2026-12-31T22:29:58Z",
            ok: true,
          },
        },
      },
    },
    tickets: [],
    triage: [],
    v: 1,
    ...overrides,
  };
}

type CockpitOverrides = Readonly<{
  readonly locale?: string;
  readonly busyConfig?: string | null;
  readonly refreshing?: boolean;
  readonly parsed?: Readonly<{
    readonly kind: string;
    readonly state: unknown;
    readonly error: string | null;
  }>;
}>;

function makeCockpitInstance(
  overrides: CockpitOverrides = {},
): InstanceType<typeof Cockpit> {
  const view = new Cockpit();
  view.locale = overrides.locale ?? "en";
  view.busyConfig = overrides.busyConfig ?? null;
  view.refreshing = overrides.refreshing ?? false;
  view.width = 420;
  view.nav = { activeTab: "arbitrer", secondaryView: null };
  view.parsed = overrides.parsed ?? {
    error: null,
    kind: "missing",
    state: null,
  };
  return view;
}

function requireById(tree: unknown, id: string): ReadonlyFakeNode {
  const found = findById(tree, id);
  if (found === null) {
    throw new Error(`Expected node with id ${id}`);
  }
  return found;
}

function buildFoldedRailFixtureVm(): ReturnType<typeof buildSidebarViewModel> {
  return buildSidebarViewModel({
    agents: [
      {
        address: "t-wait",
        app: "claude-code",
        focused: false,
        pane: "p-wait",
        pane_name: null,
        pinned: false,
        program: { agent: true, key: "claude", name: "Claude Code" },
        seq: 1,
        since: NOW_MS - 10 * 60 * 1000,
        space: "sp-42",
        space_name: "#42",
        status: "blocked",
        tab: "tab-1",
        tab_index: 1,
        tab_name: "1",
        title: "Waiting",
      },
      {
        address: "t-run",
        app: "claude-code",
        focused: true,
        pane: "p-run",
        pane_name: null,
        pinned: false,
        program: { agent: true, key: "claude", name: "Claude Code" },
        seq: 2,
        since: NOW_MS - 30 * 60 * 1000,
        space: "sp-46",
        space_name: "#46",
        status: "working",
        tab: "tab-2",
        tab_index: 1,
        tab_name: "1",
        title: "Working",
      },
    ],
    focused: { pane: "p-run", space: "sp-46", terminal: "t-run" },
    locale: "fr",
    nowMs: NOW_MS,
    otherSpacesExpanded: true,
    parsedKind: "ready",
    spaces: [
      {
        active: false,
        branch: "issue-42",
        folder: "/Users/tester/Code/herdr-cockpit-wt-42",
        id: "sp-42",
        index: 0,
        machine: null,
        name: "#42",
        named: true,
        status: "blocked",
        tabs: [],
      },
      {
        active: true,
        branch: "issue-46",
        folder: "/Users/tester/Code/herdr-cockpit-wt-46",
        id: "sp-46",
        index: 1,
        machine: null,
        name: "#46",
        named: true,
        status: "working",
        tabs: [],
      },
      {
        active: false,
        branch: "main",
        folder: "/Users/tester/Code/dotfiles",
        id: "sp-dotfiles",
        index: 2,
        machine: null,
        name: "dotfiles",
        named: true,
        status: null,
        tabs: [],
      },
    ],
    state: makeBaseState({
      interventions: [
        {
          body: "Need confirmation",
          category: "human_action",
          delivery: "pending",
          fingerprint: "fp-42",
          observed_at: "2026-12-31T22:20:00Z",
          origin: "agent",
          repo: "SebastienElet/herdr-cockpit",
          terminal_id: "t-wait",
          title: "#42 Confirm rail",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "SebastienElet/herdr-cockpit",
          run_id: "run-42",
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t-wait",
          updated_at: "2026-12-31T22:20:00Z",
          work_id: "github:SebastienElet/herdr-cockpit/issues/42",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "SebastienElet/herdr-cockpit",
          run_id: "run-46",
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t-run",
          updated_at: "2026-12-31T22:25:00Z",
          work_id: "github:SebastienElet/herdr-cockpit/issues/46",
        },
      ],
      tickets: [
        {
          key: "#42",
          pr: null,
          priority: "high",
          repo: "SebastienElet/herdr-cockpit",
          run_id: "run-42",
          state: "started",
          title: "Confirm rail",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/SebastienElet/herdr-cockpit/issues/42",
          work_id: "github:SebastienElet/herdr-cockpit/issues/42",
        },
        {
          key: "#46",
          pr: null,
          priority: "medium",
          repo: "SebastienElet/herdr-cockpit",
          run_id: "run-46",
          state: "started",
          title: "Running work",
          updated_at: "2026-12-31T22:25:00Z",
          url: "https://github.com/SebastienElet/herdr-cockpit/issues/46",
          work_id: "github:SebastienElet/herdr-cockpit/issues/46",
        },
      ],
    }),
    terminals: [
      { address: "t-wait", state: "running", status: "blocked" },
      { address: "t-run", state: "running", status: "working" },
    ],
  });
}

function renderFoldedRailFixture(
  extraHandlers: Readonly<Record<string, unknown>> = {},
): unknown {
  return renderUnifiedSidebar(
    TEST_THEME,
    buildFoldedRailFixtureVm(),
    {
      canExpand: true,
      handle: {},
      narrow: true,
      overlay: null,
      refreshing: false,
      scroll: {},
      searchFocused: false,
      searchInput: {},
      showHeader: false,
    },
    { ...noopHandlers(), ...extraHandlers },
  );
}

describe("cockpit sober grey palette (#67)", () => {
  test("header stays neutral below capacity and in Auto/Paused/transition, and uses t.blocked only at global capacity limit", () => {
    const underCapVm = buildViewModel(makeBaseState(), [], NOW_MS, {}, "en");
    const view = makeCockpitInstance();

    for (const busyConfig of [null, "cfg:paused"]) {
      view.busyConfig = busyConfig;
      const header = view.renderHeader(TEST_THEME, underCapVm);
      assertSoberPaletteInvariants(header);
      expect(findAttentionNodes(header)).toHaveLength(0);
    }

    const pausedVm = buildViewModel(
      makeBaseState({ paused: true }),
      [],
      NOW_MS,
      {},
      "en",
    );
    view.busyConfig = null;
    const pausedHeader = view.renderHeader(TEST_THEME, pausedVm);
    assertSoberPaletteInvariants(pausedHeader);
    expect(findAttentionNodes(pausedHeader)).toHaveLength(0);

    const atCapVm = buildViewModel(
      makeBaseState({
        capacity: { active: 3, max_active: 3, repos: {} },
      }),
      [],
      NOW_MS,
      {},
      "en",
    );
    const atCapHeader = view.renderHeader(TEST_THEME, atCapVm);
    assertSoberPaletteInvariants(atCapHeader);
    const attention = findAttentionNodes(atCapHeader);
    expect(attention).toHaveLength(1);
    const [capNode] = attention;
    expect(capNode).toBeDefined();
    expect(capNode === undefined ? "" : nodeText(capNode)).toBe("3/3");
  });

  test("empty state uses vivid t.blocked icon and title with neutral border for missing and invalid states, and grey while loading", () => {
    const loadingView = makeCockpitInstance({
      parsed: { error: null, kind: "loading", state: null },
    });
    const loadingTree = loadingView.renderEmptyState(TEST_THEME);
    assertSoberPaletteInvariants(loadingTree);
    expect(findAttentionNodes(loadingTree)).toHaveLength(0);

    for (const kind of ["missing", "invalid"] as const) {
      const view = makeCockpitInstance({
        parsed: {
          error: kind === "invalid" ? "Unexpected token" : null,
          kind,
          state: null,
        },
      });
      const tree = view.renderEmptyState(TEST_THEME);
      assertSoberPaletteInvariants(tree);
      const attention = findAttentionNodes(tree);
      expect(attention.length).toBeGreaterThanOrEqual(2);
      expect(attention.some((node) => node.kind === "svg")).toBe(true);
      expect(
        attention.some(
          (node) =>
            node.kind === "div" && node.textColor === TEST_THEME.blocked,
        ),
      ).toBe(true);
    }
  });

  test("banners keep neutral borders/backgrounds, grey for success and undo, and t.blocked for warn, error, stale, and source errors", () => {
    const freshVm = buildViewModel(makeBaseState(), [], NOW_MS, {}, "en");

    const okAndUndo = renderBanners(
      TEST_THEME,
      freshVm,
      NOW_MS,
      false,
      { detail: null, level: "ok", text: "Saved" },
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
        targetLabel: "#42",
        terminalId: "t1",
        workId: "github:acme/webapp/issues/42",
      },
      noop,
    );
    assertSoberPaletteInvariants(okAndUndo);
    expect(findAttentionNodes(okAndUndo)).toHaveLength(0);

    for (const level of ["warn", "error"] as const) {
      const notices = renderBanners(
        TEST_THEME,
        freshVm,
        NOW_MS,
        false,
        { detail: null, level, text: "Check terminal" },
        noop,
      );
      assertSoberPaletteInvariants(notices);
      const attention = findAttentionNodes(notices);
      expect(attention).toHaveLength(1);
      expect(attention[0]?.textColor).toBe(TEST_THEME.blocked);
      expect(attention[0]?.bg).toBe(TEST_THEME.raised);
    }

    const staleAndDownVm = buildViewModel(
      makeBaseState({
        generated_at: "2026-12-31T21:00:00Z",
        sources: {
          hc: {
            complete: false,
            error: "hc down",
            observed_at: "2026-12-31T21:00:00Z",
            ok: false,
          },
          inbox: {
            complete: true,
            error: null,
            observed_at: "2026-12-31T21:00:00Z",
            ok: true,
          },
          repos: {},
        },
      }),
      [],
      NOW_MS,
      {},
      "en",
    );
    const alertBanners = renderBanners(
      TEST_THEME,
      staleAndDownVm,
      NOW_MS,
      false,
      null,
    );
    assertSoberPaletteInvariants(alertBanners);
    expect(findById(alertBanners, "banner-stale")).not.toBeNull();
    expect(findById(alertBanners, "banner-sources")).not.toBeNull();
    expect(findAttentionNodes(alertBanners).length).toBeGreaterThanOrEqual(3);
  });

  test("launch drawer keeps capacity-only block grey and highlights error block and fallback preview in t.blocked", () => {
    const capDrawer = renderLaunchDrawer(
      TEST_THEME,
      {
        actionKey: "launch:github:acme/webapp/issues/1",
        blockAttention: false,
        blockReason: "Machine cap reached (3/3)",
        kind: "ticket",
        preview: "Implement #1",
        previewStatus: "ready",
        promptExpanded: false,
        promptPath: "/tmp/ticket.md",
        repo: "acme/webapp",
        template: "agy",
        title: "Build thing",
      },
      baseUi(),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(capDrawer);
    expect(findAttentionNodes(capDrawer)).toHaveLength(0);

    const errAndFallbackDrawer = renderLaunchDrawer(
      TEST_THEME,
      {
        actionKey: "launch:github:acme/webapp/issues/2",
        blockAttention: true,
        blockReason: "Stale state",
        kind: "ticket",
        preview: "Fallback text",
        previewStatus: "fallback",
        promptExpanded: false,
        promptPath: "/tmp/ticket.md",
        repo: "acme/webapp",
        template: "agy",
        title: "Build thing",
      },
      baseUi(),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(errAndFallbackDrawer);
    expect(findAttentionNodes(errAndFallbackDrawer)).toHaveLength(2);
  });

  test("Arbitrer tab shows vivid dots for pending decisions, waiting sections, and lost runs, while graying Recommended, resolved items, and capacity-only arbitrator disablement", () => {
    const state = makeBaseState({
      capacity: {
        active: 3,
        max_active: 3,
        repos: {
          "acme/webapp": {
            active: 1,
            auto_merge: false,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 2,
            public: false,
          },
        },
      },
      interventions: [
        {
          body: "Pick strategy",
          category: "decision",
          delivery: "none",
          fingerprint: "fp-prod-pending",
          observed_at: "2026-12-31T22:20:00Z",
          origin: "product",
          product: {
            affects: [],
            id: "D002",
            options: [
              {
                key: "A",
                label: "Keep simple",
                recommended: true,
                source_date: "2026-12-30",
              },
              { key: "B", label: "Complex", recommended: false },
            ],
            project: "webapp",
            revision: "rev-1",
            unlocks: [],
          },
          repo: "acme/webapp",
          title: "D002 Choose approach",
        },
        {
          body: "Resolved decision",
          category: "decision",
          delivery: "applied",
          fingerprint: "fp-prod-done",
          observed_at: "2026-12-31T22:10:00Z",
          origin: "product",
          product: {
            affects: [],
            id: "D001",
            options: [],
            project: "webapp",
            revision: "rev-0",
            unlocks: [],
          },
          repo: "acme/webapp",
          title: "D001 Old choice",
        },
        {
          body: "Approve deploy?",
          category: "validation",
          delivery: "none",
          fingerprint: "fp-val-wait",
          observed_at: "2026-12-31T22:25:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-live",
          title: "Validation pending",
        },
        {
          body: "Already answered",
          category: "human_action",
          delivery: "applied",
          fingerprint: "fp-act-done",
          observed_at: "2026-12-31T22:15:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-live",
          title: "Resolved action",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-lost",
          started_at: "2026-12-31T22:00:00Z",
          state: "lost",
          terminal_id: "t-gone",
          updated_at: "2026-12-31T22:20:00Z",
          work_id: "github:acme/webapp/issues/99",
        },
      ],
    });
    const viewModel = buildViewModel(
      state,
      [{ address: "t-live", state: "running", status: "working" }],
      NOW_MS,
      {},
      "en",
    );
    const tree = renderArbitrerTab(
      TEST_THEME,
      viewModel,
      baseUi({
        arbitrateDrawerOpen: true,
        arbitrateRepo: "acme/webapp",
        lastCreatedFeedback: {
          issueUrl: "https://github.com/acme/webapp/issues/500",
          targetRepo: "acme/webapp",
          title: "Created",
        },
      }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(tree);

    expect(
      findAttentionNodes(findById(tree, "int-fp-prod-pending")),
    ).toHaveLength(1);
    expect(findAttentionNodes(findById(tree, "int-fp-prod-done"))).toHaveLength(
      0,
    );
    expect(findAttentionNodes(findById(tree, "sec-validation"))).toHaveLength(
      1,
    );
    expect(findAttentionNodes(findById(tree, "int-fp-val-wait"))).toHaveLength(
      1,
    );
    expect(findAttentionNodes(findById(tree, "sec-human_action"))).toHaveLength(
      0,
    );
    expect(findAttentionNodes(findById(tree, "int-fp-act-done"))).toHaveLength(
      0,
    );
    expect(findAttentionNodes(findById(tree, "sec-lost"))).toHaveLength(1);
    expect(findAttentionNodes(findById(tree, "lost-run-lost"))).toHaveLength(1);
    expect(findAttentionNodes(findById(tree, "arbitrator-bar"))).toHaveLength(
      0,
    );
    expect(
      findAttentionNodes(findById(tree, "fb-created-banner")),
    ).toHaveLength(0);
  });

  test("Arbitrer tab highlights missing-terminal actions and non-capacity arbitrator disablement, while keeping external_wait grey", () => {
    const state = makeBaseState({
      capacity: {
        active: 3,
        max_active: 3,
        repos: {
          "acme/webapp": {
            active: 1,
            auto_merge: false,
            auto_review: false,
            auto_tickets: false,
            forge: "github",
            max_active: 2,
            public: false,
          },
        },
      },
      interventions: [
        {
          body: "Missing terminal",
          category: "human_action",
          delivery: "none",
          fingerprint: "fp-missing-term",
          observed_at: "2026-12-31T22:25:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-missing",
          title: "Missing terminal action",
        },
        {
          body: "Waiting on CI",
          category: "external_wait",
          delivery: "none",
          fingerprint: "fp-ext-wait",
          observed_at: "2026-12-31T22:25:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t-live",
          title: "External wait",
        },
      ],
    });
    const viewModel = buildViewModel(
      state,
      [{ address: "t-live", state: "running", status: "working" }],
      NOW_MS,
      {},
      "en",
    );
    const tree = renderArbitrerTab(
      TEST_THEME,
      viewModel,
      baseUi({ arbitrateDrawerOpen: true, arbitrateRepo: "acme/webapp" }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(tree);
    expect(findAttentionNodes(findById(tree, "arbitrator-bar"))).toHaveLength(
      1,
    );
    expect(
      findAttentionNodes(findById(tree, "int-fp-missing-term")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(findAttentionNodes(findById(tree, "int-fp-ext-wait"))).toHaveLength(
      0,
    );
  });

  test("File tab keeps capacity counter, auto toggles, auto-ready rows, and capacity-blocked rows grey, while highlighting error-blocked rows", () => {
    const atCapState = makeBaseState({
      capacity: {
        active: 2,
        max_active: 2,
        repos: {
          "acme/webapp": {
            active: 2,
            auto_merge: true,
            auto_review: true,
            auto_tickets: true,
            forge: "github",
            max_active: 2,
            public: false,
          },
        },
      },
      queue: [
        {
          kind: "ticket",
          launchable: false,
          pinned: false,
          rank: 1,
          repo: "acme/webapp",
          title: "Blocked by cap only",
          wait: { code: "machine_cap_reached" },
          work_id: "github:acme/webapp/issues/10",
        },
        {
          kind: "ticket",
          launchable: false,
          pinned: false,
          rank: 2,
          repo: "acme/webapp",
          title: "Blocked by open dependency",
          work_id: "github:acme/webapp/issues/11",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#10",
          pr: null,
          priority: "high",
          repo: "acme/webapp",
          run_id: null,
          state: "ready",
          title: "Blocked by cap only",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/10",
          work_id: "github:acme/webapp/issues/10",
        },
        {
          blocked_by: ["github:acme/webapp/issues/9"],
          key: "#11",
          pr: null,
          priority: "high",
          repo: "acme/webapp",
          run_id: null,
          state: "ready",
          title: "Blocked by open dependency",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/11",
          work_id: "github:acme/webapp/issues/11",
        },
      ],
    });
    const viewModel = buildViewModel(atCapState, [], NOW_MS, {}, "en");
    const tree = renderFileTab(
      TEST_THEME,
      viewModel,
      baseUi({ busyConfig: "cfg:repo.acme/webapp.auto_tickets" }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(tree);

    expect(findById(tree, "sec-cap")).toBeNull();
    expect(findById(tree, "cap-repo-acme/webapp")).toBeNull();
    expect(
      findAttentionNodes(findById(tree, "q-1-github:acme/webapp/issues/10")),
    ).toHaveLength(0);
    expect(
      findAttentionNodes(findById(tree, "q-2-github:acme/webapp/issues/11"))
        .length,
    ).toBeGreaterThanOrEqual(2);

    const settingsTree = renderSettingsView(
      TEST_THEME,
      viewModel,
      baseUi({ busyConfig: "cfg:repo.acme/webapp.auto_tickets" }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(settingsTree);
    expect(findAttentionNodes(settingsTree)).toHaveLength(0);
  });

  test("Tickets tab keeps running, ready, and capacity-blocked tickets grey, and highlights lost and triage-error rows in t.blocked", () => {
    const state = makeBaseState({
      capacity: {
        active: 1,
        max_active: 1,
        repos: {
          "acme/webapp": {
            active: 1,
            auto_merge: false,
            auto_review: false,
            auto_tickets: true,
            forge: "github",
            max_active: 1,
            public: false,
          },
        },
      },
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-active",
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t-active",
          updated_at: "2026-12-31T22:25:00Z",
          work_id: "github:acme/webapp/issues/20",
        },
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-lost-tkt",
          started_at: "2026-12-31T22:00:00Z",
          state: "lost",
          terminal_id: "t-lost",
          updated_at: "2026-12-31T22:20:00Z",
          work_id: "github:acme/webapp/issues/22",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#20",
          pr: null,
          priority: "medium",
          repo: "acme/webapp",
          run_id: "run-active",
          state: "started",
          title: "Currently running",
          updated_at: "2026-12-31T22:25:00Z",
          url: "https://github.com/acme/webapp/issues/20",
          work_id: "github:acme/webapp/issues/20",
        },
        {
          blocked_by: [],
          key: "#21",
          pr: null,
          priority: "medium",
          repo: "acme/webapp",
          run_id: null,
          state: "ready",
          title: "Waiting for capacity",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/21",
          work_id: "github:acme/webapp/issues/21",
        },
        {
          blocked_by: [],
          key: "#22",
          pr: null,
          priority: "medium",
          repo: "acme/webapp",
          run_id: "run-lost-tkt",
          state: "started",
          title: "Lost terminal ticket",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/issues/22",
          work_id: "github:acme/webapp/issues/22",
        },
      ],
      triage: [
        {
          author: "alice",
          body_excerpt: "Needs triage",
          created_at: "2026-12-31T22:10:00Z",
          labels: [],
          number: 30,
          repo: "acme/webapp",
          title: "Triage issue",
          url: "https://github.com/acme/webapp/issues/30",
          work_id: "github:acme/webapp/issues/30",
        },
      ],
    });
    const viewModel = buildViewModel(
      state,
      [{ address: "t-active", state: "running", status: "working" }],
      NOW_MS,
      {},
      "en",
    );
    const tree = renderTicketsTab(
      TEST_THEME,
      viewModel,
      baseUi({
        triageErrors: {
          "github:acme/webapp/issues/30": {
            level: "warn",
            message: "Already assigned",
          },
        },
      }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(tree);

    expect(findAttentionNodes(findById(tree, "sec-tkt-running"))).toHaveLength(
      0,
    );
    expect(
      findAttentionNodes(findById(tree, "tkt-github:acme/webapp/issues/20")),
    ).toHaveLength(0);
    expect(
      findAttentionNodes(findById(tree, "tkt-github:acme/webapp/issues/21")),
    ).toHaveLength(0);
    expect(
      findAttentionNodes(findById(tree, "tkt-github:acme/webapp/issues/22"))
        .length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      findAttentionNodes(findById(tree, "triage-github:acme/webapp/issues/30"))
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("PRs tab renders normal/running/approved/auto-merged items completely grey, and uses t.blocked for PRs awaiting fix or review", () => {
    const normalState = makeBaseState({
      auto_merged_pull_requests: [
        {
          merged_at: "2026-12-31T22:15:00Z",
          number: 40,
          repo: "acme/webapp",
          title: "Auto merged PR",
          url: "https://github.com/acme/webapp/pull/40",
          work_id: "github:acme/webapp/pull/40",
        },
      ],
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat-clean",
          head_sha: "aaaaaaa",
          is_draft: false,
          mergeable: "mergeable",
          number: 41,
          repo: "acme/webapp",
          review: "approved",
          run_id: null,
          title: "Clean open PR",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/41",
          work_id: "github:acme/webapp/pull/41",
        },
        {
          base_ref: "main",
          ci: "fail",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat-fixing",
          head_sha: "bbbbbbb",
          is_draft: false,
          mergeable: "mergeable",
          number: 42,
          repo: "acme/webapp",
          review: "pending",
          run_id: "run-fixing",
          title: "PR actively being fixed",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:25:00Z",
          url: "https://github.com/acme/webapp/pull/42",
          work_id: "github:acme/webapp/pull/42",
        },
      ],
      reviews: [
        {
          author: "bob",
          ci: "pass",
          forge: "github",
          head_sha: "ccccccc",
          is_draft: false,
          number: 43,
          repo: "acme/webapp",
          run_id: null,
          title: "Approved PR",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/43",
          verdict: { sha: "ccccccc", value: "approved" },
          work_id: "github:acme/webapp/pull/43",
        },
        {
          author: "carol",
          ci: "pending",
          forge: "github",
          head_sha: "ddddddd",
          is_draft: false,
          number: 44,
          repo: "acme/webapp",
          run_id: null,
          title: "Commented PR",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/44",
          verdict: { sha: "ddddddd", value: "commented" },
          work_id: "github:acme/webapp/pull/44",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/webapp",
          run_id: "run-fixing",
          started_at: "2026-12-31T22:20:00Z",
          state: "active",
          terminal_id: "t-fix",
          updated_at: "2026-12-31T22:25:00Z",
          work_id: "github:acme/webapp/pull/42",
        },
      ],
    });
    const normalVm = buildViewModel(
      normalState,
      [{ address: "t-fix", state: "running", status: "working" }],
      NOW_MS,
      {},
      "en",
    );
    const normalTree = renderPrsTab(
      TEST_THEME,
      normalVm,
      baseUi({ actionableOnly: false }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(normalTree);
    expect(findAttentionNodes(normalTree)).toHaveLength(0);

    const attentionState = makeBaseState({
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "fail",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat-broken",
          head_sha: "eeeeeee",
          is_draft: false,
          mergeable: "mergeable",
          number: 45,
          repo: "acme/webapp",
          review: "pending",
          run_id: null,
          title: "Broken PR awaiting fix",
          unresolved_threads: 0,
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/45",
          work_id: "github:acme/webapp/pull/45",
        },
      ],
      reviews: [
        {
          author: "dave",
          ci: "pass",
          forge: "github",
          head_sha: "fffffff",
          is_draft: false,
          number: 46,
          repo: "acme/webapp",
          run_id: null,
          title: "PR waiting for my review",
          updated_at: "2026-12-31T22:20:00Z",
          url: "https://github.com/acme/webapp/pull/46",
          verdict: { sha: "oldsha0", value: "approved" },
          work_id: "github:acme/webapp/pull/46",
        },
      ],
    });
    const attentionVm = buildViewModel(attentionState, [], NOW_MS, {}, "en");
    const attentionTree = renderPrsTab(
      TEST_THEME,
      attentionVm,
      baseUi(),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(attentionTree);
    expect(
      findAttentionNodes(findById(attentionTree, "sec-pr-fix")),
    ).toHaveLength(1);
    expect(
      findAttentionNodes(
        findById(attentionTree, "fix-pr-github:acme/webapp/pull/45"),
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      findAttentionNodes(
        findById(attentionTree, "pr-github:acme/webapp/pull/46"),
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("unified sidebar renders alerts with neutral backgrounds/borders and t.blocked text, and feedback banner stays grey", () => {
    const sidebarVm = buildSidebarViewModel({
      locale: "en",
      nowMs: NOW_MS + 20 * 60 * 1000,
      parsedKind: "ready",
      state: makeBaseState(),
    });
    const sidebarTree = renderUnifiedSidebar(
      TEST_THEME,
      sidebarVm,
      {
        handle: {},
        overlay: null,
        refreshing: false,
        scroll: {},
        searchFocused: false,
        searchInput: {},
        showHeader: true,
      },
      noopHandlers(),
    );
    assertSoberPaletteInvariants(sidebarTree);
    const staleAlert = findById(sidebarTree, "sidebar-alert-stale");
    expect(staleAlert).not.toBeNull();
    expect(staleAlert?.bg).toBe(TEST_THEME.surface);
    expect(staleAlert?.borderColor).toBe(TEST_THEME.border);
    expect(staleAlert?.textColor).toBe(TEST_THEME.blocked);

    const feedbackVm = buildViewModel(makeBaseState(), [], NOW_MS, {}, "en");
    const feedbackTree = renderFeedbackSection(
      TEST_THEME,
      feedbackVm,
      baseUi({
        lastCreatedFeedback: {
          issueUrl: "https://github.com/acme/webapp/issues/777",
          targetRepo: "acme/webapp",
          title: "Feedback",
        },
      }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(feedbackTree);
    expect(findAttentionNodes(feedbackTree)).toHaveLength(0);

    const activityVm = buildViewModel(
      makeBaseState({
        activity: [
          {
            at: "2026-12-31T22:25:00Z",
            event: "auto_launched",
            repo: "acme/webapp",
            work_id: "github:acme/webapp/issues/1",
          },
          {
            at: "2026-12-31T22:24:00Z",
            event: "auto_merged",
            repo: "acme/webapp",
            work_id: "github:acme/webapp/pull/2",
          },
          {
            at: "2026-12-31T22:23:00Z",
            event: "prune_failed",
            repo: "acme/webapp",
            work_id: "github:acme/webapp/issues/3",
          },
        ],
      }),
      [],
      NOW_MS,
      {},
      "en",
    );
    const activityTree = renderActivityView(
      TEST_THEME,
      activityVm,
      baseUi({
        activityEventFilter: "all",
        activityRepoFilter: "all",
        expandedActivityKey: null,
      }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(activityTree);
    expect(findAttentionNodes(activityTree)).toHaveLength(1);
  });

  test("unified sidebar folded rail renders compact items with t.blocked attention dot and sober palette", () => {
    const activated: unknown[] = [];
    const railTree = renderFoldedRailFixture({
      activateWorkItem: (row: unknown): void => {
        activated.push(row);
      },
    });

    assertSoberPaletteInvariants(railTree);
    expect(findById(railTree, "sidebar-search-bar")).toBeNull();
    expect(findById(railTree, "sidebar-rail-list")).not.toBeNull();

    const waitCell = requireById(
      railTree,
      "sidebar-rail-work-github:SebastienElet/herdr-cockpit/issues/42",
    );
    expect(nodeText(waitCell)).toContain("#42");
    const attentionDot = requireById(
      railTree,
      "sidebar-rail-attention-github:SebastienElet/herdr-cockpit/issues/42",
    );
    expect(attentionDot.bg).toBe(TEST_THEME.blocked);
    expect(attentionDot.size).toBe(5);
    waitCell.onClick?.({}, {});
    expect(activated).toHaveLength(1);

    const runCell = requireById(
      railTree,
      "sidebar-rail-work-github:SebastienElet/herdr-cockpit/issues/46",
    );
    expect(runCell.bg).toBe(TEST_THEME.selected);
    expect(
      findById(
        railTree,
        "sidebar-rail-attention-github:SebastienElet/herdr-cockpit/issues/46",
      ),
    ).toBeNull();
  });

  test("unified sidebar folded rail supports other spaces toggle, space selection, and » expand control", () => {
    const activated: unknown[] = [];
    let expandClicks = 0;
    let otherSpaceToggles = 0;
    const railTree = renderFoldedRailFixture({
      activateOtherSpace: (row: unknown): void => {
        activated.push(row);
      },
      expandSidebar: (): void => {
        expandClicks += 1;
      },
      toggleOtherSpaces: (): void => {
        otherSpaceToggles += 1;
      },
    });

    const otherSpacesToggle = requireById(
      railTree,
      "sidebar-rail-other-spaces-toggle",
    );
    otherSpacesToggle.onClick?.({}, {});
    expect(otherSpaceToggles).toBe(1);

    const otherSpaceCell = requireById(
      railTree,
      "sidebar-rail-space-sp-dotfiles",
    );
    expect(nodeText(otherSpaceCell)).toContain("DO");
    otherSpaceCell.onClick?.({}, {});
    expect(activated).toHaveLength(1);

    const expandBtn = requireById(railTree, "sidebar-rail-expand");
    expect(nodeText(expandBtn)).toBe("»");
    expect(expandBtn.tooltip).toBe("Déplier la barre latérale");
    expandBtn.onClick?.({}, {});
    expect(expandClicks).toBe(1);
  });

  test("Cockpit sidebar view renders folded rail at 76px and expands sidebar via layout.resize on » click", () => {
    const prev = {
      layout: mockLayoutValue,
      props: mockPropsValue,
      shared: mockSharedValues,
    };
    mockRunCalls.length = 0;
    try {
      mockPropsValue = { mode: "sidebar" };
      mockLayoutValue = {
        children: [{ id: "sidebar", size: { px: 76 } }],
        id: "root",
      };
      mockSharedValues = {
        layout: "cockpit-usage",
        [JSON.stringify(["sidebar.width", "cockpit-usage"])]: 284,
      };
      const view = new (
        Cockpit as unknown as new () => {
          init: (initialProps: unknown, cx: unknown) => void;
          render: (cx: unknown) => unknown;
        }
      )();
      const cx = {
        focus_handle: (): ReadonlyDict => ({ focus: noop }),
        notify: noop,
        stop_propagation: noop,
      };
      view.init({ mode: "sidebar" }, cx);
      const rendered = view.render(cx);
      assertSoberPaletteInvariants(rendered);
      requireById(rendered, "sidebar-rail-list");
      requireById(rendered, "sidebar-rail-expand").onClick?.({}, cx);
      expect(mockRunCalls).toEqual([
        { args: { id: "sidebar", px: 284 }, command: "layout.resize" },
      ]);
    } finally {
      mockLayoutValue = prev.layout;
      mockPropsValue = prev.props;
      mockSharedValues = prev.shared;
      mockRunCalls.length = 0;
    }
  });
});

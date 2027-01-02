import { describe, expect, mock, test } from "bun:test";

interface FakeNode {
  kind: string;
  id: string | null;
  bg: string | null;
  borderColor: string | null;
  textColor: string | null;
  size: number | null;
  tooltip: string | null;
  open: boolean | null;
  contentNode: unknown;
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
    contentNode: null,
    hoverBg: null,
    hoverBorderColor: null,
    hoverTextColor: null,
    id: null,
    kind,
    onClick: null,
    open: null,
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
    content: (value: unknown): unknown => {
      node.contentNode = value ?? null;
      return proxyRef;
    },
    open: (value: unknown): unknown => {
      node.open = Boolean(value);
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
    trigger: (value: unknown): unknown => {
      if (value !== null && value !== undefined) {
        node.children.push(value);
      }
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
      (makeElement("button") as { id: (v: string) => unknown }).id(String(id)),
  },
  Collapsible: { new: (): unknown => makeElement("collapsible") },
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  Link: {
    new: (id: string | number): unknown =>
      (makeElement("link") as { id: (v: string) => unknown }).id(String(id)),
  },
  Popover: {
    new: (id: string | number): unknown =>
      (makeElement("popover") as { id: (v: string) => unknown }).id(String(id)),
  },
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
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (key: string): unknown => mockSharedValues[key],
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { buildViewModel } = await import("../../mods/cockpit/model.js");
const { buildSpacesModel } = await import("../../mods/cockpit/spaces-model.js");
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
const { renderSpacesSidebar } =
  await import("../../mods/cockpit/views-spaces.js");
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
    if (node.contentNode !== null && node.open !== false) {
      visit(node.contentNode);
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
    if (child.contentNode !== null && child.open !== false) {
      visit(child.contentNode);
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
    const isSmallDot = node.size !== null && node.size <= 8;
    const isCapacityFill = node.id === "footer-capacity-fill";
    expect(isSmallDot || isCapacityFill).toBe(true);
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
  view.nav = { activeTab: "yours", secondaryView: null };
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

function buildFoldedRailFixtureVm(): ReturnType<typeof buildSpacesModel> {
  return buildSpacesModel({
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
  return renderSpacesSidebar(
    TEST_THEME,
    buildFoldedRailFixtureVm(),
    {
      canExpand: true,
      colors: {},
      handle: {},
      narrow: true,
      overlay: null,
      parsedKind: "ready",
      refreshing: false,
      scroll: {},
      showHeader: false,
      spaceMarks: "neutral",
    },
    { ...noopHandlers(), ...extraHandlers },
  );
}

describe("cockpit sober grey palette (#67)", () => {
  test("footer stays neutral below capacity and in Auto/Paused/transition, and uses t.blocked only at global capacity limit", () => {
    const underCapVm = buildViewModel(makeBaseState(), [], NOW_MS, {}, "en");
    const view = makeCockpitInstance();

    for (const busyConfig of [null, "cfg:paused"]) {
      view.busyConfig = busyConfig;
      const footer = view.renderFooter(TEST_THEME, underCapVm, NOW_MS);
      assertSoberPaletteInvariants(footer);
      expect(findAttentionNodes(footer)).toHaveLength(0);
    }

    const pausedVm = buildViewModel(
      makeBaseState({ paused: true }),
      [],
      NOW_MS,
      {},
      "en",
    );
    view.busyConfig = null;
    const pausedFooter = view.renderFooter(TEST_THEME, pausedVm, NOW_MS);
    assertSoberPaletteInvariants(pausedFooter);
    expect(findAttentionNodes(pausedFooter)).toHaveLength(0);

    const atCapVm = buildViewModel(
      makeBaseState({
        capacity: { active: 3, max_active: 3, repos: {} },
      }),
      [],
      NOW_MS,
      {},
      "en",
    );
    const atCapFooter = view.renderFooter(TEST_THEME, atCapVm, NOW_MS);
    assertSoberPaletteInvariants(atCapFooter);
    const attention = findAttentionNodes(atCapFooter);
    expect(attention.map((node) => node.id)).toEqual([
      "footer-capacity-dot",
      "footer-capacity-label",
      "footer-capacity-value",
      "footer-capacity-fill",
    ]);
    const capValue = attention.find(
      (node) => node.id === "footer-capacity-value",
    );
    expect(capValue === undefined ? "" : nodeText(capValue)).toBe("3/3");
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

  test("For you tab keeps decisions/feedback/capacity-blocked arbitrator grey and highlights questions, to-handle, and lost runs in t.blocked", () => {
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
    const tree = renderYoursTab(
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

    expect(findById(tree, "yours-dec-fp-prod-pending")).not.toBeNull();
    expect(findById(tree, "yours-handle-fp-val-wait")).not.toBeNull();
    expect(findById(tree, "yours-lost-run-lost")).not.toBeNull();
    expect(
      findAttentionNodes(findById(tree, "yours-sec-handle")).length,
    ).toBeGreaterThanOrEqual(1);
    expect(findAttentionNodes(findById(tree, "arbitrator-bar"))).toHaveLength(
      0,
    );
    expect(
      findAttentionNodes(findById(tree, "fb-created-banner")),
    ).toHaveLength(0);
  });

  test("To launch tab and Settings view keep capacity-blocked items and toggles grey, while highlighting error-blocked and triage-error rows in t.blocked", () => {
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
    const viewModel = buildViewModel(atCapState, [], NOW_MS, {}, "en");
    const tree = renderLaunchTab(
      TEST_THEME,
      viewModel,
      baseUi({
        busyConfig: "cfg:repo.acme/webapp.auto_tickets",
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

    expect(
      findAttentionNodes(
        findById(tree, "launch-ticket-github:acme/webapp/issues/10"),
      ),
    ).toHaveLength(0);
    expect(
      findAttentionNodes(
        findById(tree, "launch-ticket-github:acme/webapp/issues/11"),
      ).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      findAttentionNodes(
        findById(tree, "launch-triage-github:acme/webapp/issues/30"),
      ).length,
    ).toBeGreaterThanOrEqual(1);

    const settingsTree = renderSettingsView(
      TEST_THEME,
      viewModel,
      baseUi({ busyConfig: "cfg:repo.acme/webapp.auto_tickets" }),
      noopHandlers(),
    );
    assertSoberPaletteInvariants(settingsTree);
    expect(findAttentionNodes(settingsTree)).toHaveLength(0);
  });

  test("Spaces sidebar renders alerts with neutral backgrounds/borders and t.blocked text, and feedback banner stays grey", () => {
    const sidebarVm = buildSpacesModel({
      locale: "fr",
      nowMs: NOW_MS + 20 * 60 * 1000,
      spaces: [],
      state: makeBaseState(),
    });
    const sidebarTree = renderSpacesSidebar(
      TEST_THEME,
      sidebarVm,
      {
        colors: {},
        handle: {},
        overlay: null,
        parsedKind: "ready",
        refreshing: false,
        scroll: {},
        showHeader: true,
        spaceMarks: "neutral",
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

  test("Spaces sidebar folded rail renders compact items with t.blocked attention dot, grey spinner, and sober palette", () => {
    const activated: unknown[] = [];
    let expandClicks = 0;
    const railTree = renderFoldedRailFixture({
      activateRow: (row: unknown): void => {
        activated.push(row);
      },
      expandSidebar: (): void => {
        expandClicks += 1;
      },
    });

    assertSoberPaletteInvariants(railTree);
    expect(findById(railTree, "sidebar-rail-list")).not.toBeNull();

    expect(
      requireById(railTree, "spaces-rail-indicator-waiting-sp-42").bg,
    ).toBe(TEST_THEME.blocked);
    requireById(railTree, "spaces-rail-row-sp-42").onClick?.({}, {});
    requireById(railTree, "spaces-rail-row-sp-dotfiles").onClick?.({}, {});
    expect(activated).toHaveLength(2);

    expect(requireById(railTree, "spaces-rail-row-sp-46").bg).toBe(
      TEST_THEME.selected,
    );
    expect(
      findById(railTree, "spaces-rail-indicator-waiting-sp-46"),
    ).toBeNull();
    expect(
      findById(railTree, "spaces-rail-indicator-working-sp-46"),
    ).not.toBeNull();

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

  test("Cockpit.onKeyDown preserves typing while triage search is focused and handles Escape to clear then blur (#121)", () => {
    const view = new Cockpit();
    const counters = { blurred: 0, focusedHandle: 0, notified: 0, stopped: 0 };
    let currentValue = "legacy";
    const cx = {
      focus_handle: (): ReadonlyDict => ({
        focus: (): void => {
          counters.focusedHandle += 1;
        },
      }),
      notify: (): void => {
        counters.notified += 1;
      },
      stop_propagation: (): void => {
        counters.stopped += 1;
      },
    };
    view.init({ tab: "launch" }, cx);
    view.selectTab("launch", cx);
    counters.notified = 0;
    view.triageSearchInput = {
      blur: (): void => {
        counters.blurred += 1;
      },
      focus: (): void => {
        counters.focusedHandle += 0;
      },
      set_value: (nextValue: string): void => {
        currentValue = nextValue;
      },
      value: (): string => currentValue,
    };
    view.triageSearchFocused = true;

    view.onKeyDown({ key: "h" }, cx);
    view.onKeyDown({ key: "l" }, cx);
    view.onKeyDown({ key: "1" }, cx);
    expect([view.nav.activeTab, counters.stopped]).toEqual(["launch", 0]);

    view.onKeyDown({ key: "escape" }, cx);
    expect([
      currentValue,
      view.triageSearchFocused,
      counters.blurred,
      counters.stopped,
      counters.notified,
    ]).toEqual(["", true, 0, 1, 1]);

    view.onKeyDown({ key: "escape" }, cx);
    expect([
      view.triageSearchFocused,
      counters.blurred,
      counters.focusedHandle,
      counters.stopped,
      counters.notified,
    ]).toEqual([false, 1, 1, 2, 2]);
  });
});

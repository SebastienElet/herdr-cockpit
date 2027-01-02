import { SOURCE_ICONS, buildViewModel } from "../../mods/cockpit/model.js";
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import type Cockpit from "../../mods/cockpit/main.js";
import type { buildFooterModel } from "../../mods/cockpit/navigation.js";
import { join } from "node:path";
import { msg } from "../../mods/cockpit/i18n.js";

interface FakeNode {
  accessibilityLabel: string | null;
  ariaSelected: boolean | null;
  bg: string | null;
  borderColor: string | null;
  children: unknown[];
  height: number | null;
  hoverBg: string | null;
  id: string | null;
  kind: string;
  onClick: ((event: unknown, cx: unknown) => void) | null;
  onMouseDown: ((event: unknown, cx: unknown) => void) | null;
  role: string | null;
  rounded: number | null;
  size: number | null;
  spinMs: number | null;
  textColor: string | null;
  tooltip: string | null;
  width: number | string | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

interface MockModuleSnapshot {
  readonly gpuiBase: ReadonlyDict | null;
  readonly gpuiKit: ReadonlyDict | null;
  readonly herdr: ReadonlyDict | null;
}

interface LayoutNode {
  readonly id?: string;
  readonly type?: string;
  readonly hidden?: boolean;
  readonly background?: string;
  readonly divider?: unknown;
  readonly corners?: {
    readonly radii?: readonly number[];
    readonly outside?: string;
  };
  readonly size?: { readonly px?: number };
  readonly content?: {
    readonly mod?: string;
    readonly props?: ReadonlyDict;
  };
  readonly children?: readonly LayoutNode[];
}

const NODE_KEY = Symbol("panel-chrome-fake-node");
const REPO_ROOT = join(import.meta.dir, "..", "..");
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

const TEST_THEME = {
  accent: "#3b82f6",
  accent_foreground: "#ffffff",
  background: "#ffffff",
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

function noop(): void {
  // Intentional empty stub.
}

class FakeView {
  public readonly fakeView = true;
}

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const found = (value as Record<symbol, unknown>)[NODE_KEY];
  if (typeof found === "object" && found !== null) {
    return found as ReadonlyFakeNode;
  }
  if ("children" in value && Array.isArray((value as FakeNode).children)) {
    return value as ReadonlyFakeNode;
  }
  return null;
}

function makeFakeNode(kind: string, initialText?: string): FakeNode {
  return {
    accessibilityLabel: null,
    ariaSelected: null,
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    height: null,
    hoverBg: null,
    id: null,
    kind,
    onClick: null,
    onMouseDown: null,
    role: null,
    rounded: null,
    size: null,
    spinMs: null,
    textColor: null,
    tooltip: null,
    width: null,
  };
}

function createFakeElement(kind: string, initialText?: string): unknown {
  const node = makeFakeNode(kind, initialText);
  let proxy: unknown = null;
  const self = (): unknown => proxy;
  const stringField =
    (
      key:
        | "accessibilityLabel"
        | "bg"
        | "borderColor"
        | "id"
        | "role"
        | "textColor"
        | "tooltip",
    ) =>
    (value: unknown): unknown => {
      node[key] = typeof value === "string" ? value : null;
      return proxy;
    };
  const numberField =
    (key: "height" | "rounded" | "size" | "spinMs") =>
    (value: unknown): unknown => {
      node[key] = typeof value === "number" ? value : null;
      return proxy;
    };
  const handlers = new Map<string, (...args: readonly unknown[]) => unknown>([
    ["h", numberField("height")],
    [
      "w",
      (value: unknown): unknown => {
        node.width =
          typeof value === "number" || typeof value === "string" ? value : null;
        return proxy;
      },
    ],
    ["accessibility_label", stringField("accessibilityLabel")],
    [
      "aria_selected",
      (value: unknown): unknown => {
        node.ariaSelected = typeof value === "boolean" ? value : null;
        return proxy;
      },
    ],
    ["bg", stringField("bg")],
    ["border_color", stringField("borderColor")],
    [
      "child",
      (child: unknown): unknown => {
        if (child !== null && child !== undefined) {
          node.children.push(child);
        }
        return proxy;
      },
    ],
    [
      "children",
      (items: unknown): unknown => {
        if (Array.isArray(items)) {
          for (const item of items) {
            if (item !== null && item !== undefined) {
              node.children.push(item);
            }
          }
        }
        return proxy;
      },
    ],
    [
      "hover",
      (builder: unknown): unknown => {
        const hoverEl = createFakeElement("hover");
        (builder as (el: unknown) => unknown)(hoverEl);
        const hoverNode = unwrapNode(hoverEl);
        if (hoverNode !== null) {
          node.hoverBg = hoverNode.bg;
        }
        return proxy;
      },
    ],
    ["id", stringField("id")],
    [
      "on_click",
      (fn: unknown): unknown => {
        if (typeof fn === "function") {
          node.onClick = fn as (event: unknown, cx: unknown) => void;
        }
        return proxy;
      },
    ],
    [
      "on_mouse_down",
      (_button: unknown, fn: unknown): unknown => {
        if (typeof fn === "function") {
          node.onMouseDown = fn as (event: unknown, cx: unknown) => void;
        }
        return proxy;
      },
    ],
    ["role", stringField("role")],
    ["rounded", numberField("rounded")],
    ["size", numberField("size")],
    ["spin", numberField("spinMs")],
    ["text_color", stringField("textColor")],
    ["tooltip", stringField("tooltip")],
    [
      "when",
      (condition: unknown, builder: unknown): unknown =>
        condition !== false &&
        condition !== null &&
        condition !== undefined &&
        condition !== 0 &&
        condition !== ""
          ? (builder as (el: unknown) => unknown)(proxy)
          : proxy,
    ],
  ]);
  proxy = new Proxy(
    {},
    {
      get(_target, prop): unknown {
        if (prop === NODE_KEY) {
          return node;
        }
        if (typeof prop === "string") {
          const handler = handlers.get(prop);
          if (handler !== undefined) {
            return handler;
          }
        }
        return self;
      },
    },
  );
  return proxy;
}

function collectNodes(root: unknown): readonly ReadonlyFakeNode[] {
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
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out;
}

function findById(root: unknown, id: string): ReadonlyFakeNode | null {
  return collectNodes(root).find((node) => node.id === id) ?? null;
}

function collectText(root: unknown): string {
  const parts: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      parts.push(value);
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
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return parts.join(" ");
}

function createFakeInput(initial = ""): {
  readonly blur: () => void;
  readonly focus: () => void;
  readonly on: () => unknown;
  readonly release: () => unknown;
  readonly set_value: (next: string) => void;
  readonly value: () => string;
} {
  let text = initial;
  const control = {
    blur: noop,
    focus: noop,
    on: (): unknown => control,
    release: (): unknown => undefined,
    set_value: (next: string): void => {
      text = next;
    },
    value: (): string => text,
  };
  return control;
}

function makeCx(): {
  readonly focus_handle: () => { readonly focus: () => void };
  readonly notify: () => void;
  readonly open_url: () => void;
  readonly stop_propagation: () => void;
} {
  return {
    focus_handle: (): { readonly focus: () => void } => ({ focus: noop }),
    notify: noop,
    open_url: noop,
    stop_propagation: noop,
  };
}

let mockPropsValue: ReadonlyDict | null = null;
let mockLayoutTree: ReadonlyDict = {
  children: [{ hidden: true, id: "cockpit" }],
  id: "root",
};
const mockSharedStore = new Map<string, unknown>();
const mockRunCalls: { command: string; args: unknown }[] = [];

let CockpitClass: typeof Cockpit | null = null;
let buildFooterModelFn: typeof buildFooterModel | null = null;
let previousMocks: MockModuleSnapshot | null = null;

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
    div: (): unknown => createFakeElement("div"),
    svg: (path: string): unknown => createFakeElement("svg", path),
  }));

  await mock.module("gpui-base", () => ({
    Button: {
      new: (id: string | number): unknown =>
        (createFakeElement("button") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    Collapsible: { new: (): unknown => createFakeElement("collapsible") },
    Input: { new: (): unknown => createFakeElement("input") },
    InputState: {
      new: (opts?: { readonly value?: string }): unknown =>
        createFakeInput(opts?.value ?? ""),
    },
    Link: {
      new: (id: string | number): unknown =>
        (createFakeElement("link") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    Popover: {
      new: (id: string | number): unknown =>
        (createFakeElement("popover") as { id: (v: string) => unknown }).id(
          String(id),
        ),
    },
    ScrollHandle: { new: (): ReadonlyDict => ({}) },
    Textarea: { new: (): unknown => createFakeElement("textarea") },
    TextareaState: {
      new: (opts?: { readonly value?: string }): unknown =>
        createFakeInput(opts?.value ?? ""),
    },
    h_flex: (): unknown => createFakeElement("h_flex"),
    v_flex: (): unknown => createFakeElement("v_flex"),
  }));

  await mock.module("herdr", () => ({
    agents: (): readonly unknown[] => [],
    checking: (): boolean => true,
    closeOverlay: noop,
    exec: (): Promise<ReadonlyDict> =>
      Promise.resolve({ code: 0, stderr: "", stdout: "{}" }),
    focused: (): null => null,
    home: (): string => "/tmp/tester",
    layout: (): ReadonlyDict => mockLayoutTree,
    nextCommand: (): Promise<never> => new Promise<never>(noop),
    openOverlay: noop,
    props: (): ReadonlyDict | null => mockPropsValue,
    readTextFile: (): Promise<string> => Promise.resolve(""),
    run: (command: string, args: unknown): void => {
      mockRunCalls.push({ args, command });
    },
    setShared: (key: string, value: unknown): null => {
      mockSharedStore.set(key, value);
      return null;
    },
    settings: (): ReadonlyDict => ({ zoom: 1 }),
    shared: (key: string): unknown => mockSharedStore.get(key) ?? null,
    spaces: (): readonly unknown[] => [],
    terminals: (): readonly unknown[] => [],
    theme: (): Readonly<Record<string, string>> => TEST_THEME,
    watchFolder: (): ReadonlyDict => ({ cancel: noop }),
    window: (): ReadonlyDict => ({ visible: true }),
  }));

  const [mainModule, navigationModule] = await Promise.all([
    import("../../mods/cockpit/main.js"),
    import("../../mods/cockpit/navigation.js"),
  ]);
  CockpitClass = mainModule.default;
  buildFooterModelFn = navigationModule.buildFooterModel;
});

afterAll(async () => {
  if (!previousMocks) {
    return;
  }
  if (previousMocks.gpuiKit) {
    const saved = previousMocks.gpuiKit;
    await mock.module("gpui-kit", () => saved);
  }
  if (previousMocks.gpuiBase) {
    const saved = previousMocks.gpuiBase;
    await mock.module("gpui-base", () => saved);
  }
  if (previousMocks.herdr) {
    const saved = previousMocks.herdr;
    await mock.module("herdr", () => saved);
  }
});

function makeState(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    capacity: {
      active: 3,
      max_active: 10,
      repos: {},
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
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
    ...overrides,
  };
}

function makeSampleWorkState(): ReadonlyDict {
  return makeState({
    interventions: [
      {
        body: "Pick A or B",
        category: "decision",
        delivery: "none",
        fingerprint: "fp-1",
        observed_at: "2026-12-31T22:20:00Z",
        origin: "product",
        repo: "acme/webapp",
        terminal_id: null,
        title: "Decision 1",
      },
    ],
    tickets: [
      {
        key: "#12",
        pr: null,
        priority: "high",
        repo: "acme/webapp",
        run_id: null,
        state: "ready",
        title: "Ready ticket",
        updated_at: "2026-12-31T22:20:00Z",
        url: "https://github.com/acme/webapp/issues/12",
        work_id: "github:acme/webapp/issues/12",
      },
    ],
  });
}

function makeVm(
  overrides: Readonly<Record<string, unknown>> = {},
  locale: "en" | "fr" = "fr",
): Readonly<Record<string, unknown>> {
  const vm = buildViewModel(
    makeState(overrides),
    [],
    FIXTURE_NOW_MS,
    {},
    locale,
  );
  if (!vm) {
    throw new Error("expected buildViewModel to return a view model");
  }
  return vm;
}

function makeCockpit(
  modProps: ReadonlyDict,
  stateOverride?: ReadonlyDict,
): { cockpit: InstanceType<typeof Cockpit>; cx: ReturnType<typeof makeCx> } {
  if (!CockpitClass) {
    throw new Error("Cockpit class not initialized");
  }
  const cx = makeCx();
  mockPropsValue = modProps;
  const cockpit = new CockpitClass();
  cockpit.init(modProps, cx);
  cockpit.parsed = {
    error: null,
    kind: "ready",
    state: stateOverride ?? makeState(),
  };
  mockPropsValue = null;
  return { cockpit, cx };
}

function findLayoutNode(
  node: LayoutNode | null | undefined,
  id: string,
): LayoutNode | null {
  if (!node) {
    return null;
  }
  if (node.id === id) {
    return node;
  }
  for (const child of node.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) {
      return found;
    }
  }
  return null;
}

function resetHostState(panelHidden: boolean): void {
  mockSharedStore.clear();
  mockRunCalls.length = 0;
  mockLayoutTree = {
    children: [{ hidden: panelHidden, id: "cockpit" }],
    id: "root",
  };
}

describe("cockpit native on-demand right panel (#119)", () => {
  test("layout places tab bar full width above terminal sheet and hidden chrome cockpit panel without top divider", () => {
    const layout = JSON.parse(
      readFileSync(join(REPO_ROOT, "layouts", "cockpit-usage.json"), "utf8"),
    ) as LayoutNode;

    const work = findLayoutNode(layout, "work");
    const workTop = findLayoutNode(work, "work-top");
    const cockpitTabs = findLayoutNode(workTop, "cockpit-tabs");
    const sheet = findLayoutNode(work, "sheet");
    const cockpit = findLayoutNode(
      findLayoutNode(work, "work-body"),
      "cockpit",
    );

    expect(work?.type).toBe("column");
    expect(work?.divider).toBeUndefined();
    expect(workTop?.type).toBe("row");
    expect(workTop?.size?.px).toBe(46);
    expect(workTop?.divider).toBeUndefined();
    expect(workTop?.children?.map((child) => child.id)).toEqual([
      "tabs",
      "cockpit-tabs",
    ]);
    expect(cockpitTabs?.content).toEqual({
      mod: "cockpit",
      props: { mode: "tabs" },
    });
    expect(sheet?.background).toBe("background");
    expect(sheet?.corners).toEqual({
      outside: "chrome",
      radii: [11, 11, 11, 11],
    });
    expect(findLayoutNode(sheet, "cockpit")).toBeNull();
    expect(cockpit).toMatchObject({
      background: "chrome",
      content: { mod: "cockpit" },
      hidden: true,
    });
  });

  test("panel renders on t.chrome without internal header, internal tabs, refresh button, or close button", () => {
    resetHostState(false);
    const { cockpit, cx } = makeCockpit({ locale: "fr" });
    const tree = cockpit.render(cx);

    const root = findById(tree, "cockpit-root");
    const panel = findById(tree, "cockpit-panel");
    const footer = findById(tree, "cockpit-footer");
    expect(root?.bg).toBe(TEST_THEME.chrome);
    expect(panel?.bg).toBe(TEST_THEME.chrome);
    expect(footer?.bg).toBe(TEST_THEME.chrome);
    expect(footer?.height).toBeNull();

    expect(findById(tree, "cockpit-header")).toBeNull();
    expect(findById(tree, "cockpit-tablist")).toBeNull();
    expect(findById(tree, "cockpit-sheet")).toBeNull();
    expect(findById(tree, "cockpit-refresh")).toBeNull();
    expect(findById(tree, "cockpit-close")).toBeNull();
    expect(findById(tree, "footer-refresh-loader")).toBeNull();
  });

  test("standalone overlay window renders a local tab bar and switches tabs without touching shared panel nav", () => {
    resetHostState(true);
    mockSharedStore.set("cockpit.nav", {
      activeTab: "yours",
      secondaryView: null,
    });
    const { cockpit: overlayCockpit, cx } = makeCockpit(
      { locale: "fr", overlay: "overlay-cockpit-1" },
      makeSampleWorkState(),
    );

    const initialTree = overlayCockpit.render(cx);
    expect(findById(initialTree, "cockpit-tablist")).toMatchObject({
      bg: TEST_THEME.chrome,
      role: "tab_list",
    });
    expect(findById(initialTree, "cockpit-tab-btn-yours")).toMatchObject({
      ariaSelected: true,
      bg: TEST_THEME.selected,
      height: 28,
      role: "tab",
      rounded: 7,
      textColor: TEST_THEME.foreground,
    });
    expect(findById(initialTree, "cockpit-tab-btn-launch")).toMatchObject({
      ariaSelected: false,
      bg: null,
      height: 28,
      role: "tab",
      rounded: 7,
      textColor: TEST_THEME.muted,
    });
    expect(collectText(findById(initialTree, "cockpit-tablist"))).toContain(
      "À toi 1 À lancer 1",
    );
    expect(findById(initialTree, "yours-tab")).not.toBeNull();
    expect(findById(initialTree, "launch-tab")).toBeNull();

    findById(initialTree, "cockpit-tab-btn-launch")?.onClick?.({}, cx);
    const afterLaunchClick = overlayCockpit.render(cx);
    expect(findById(afterLaunchClick, "launch-tab")).not.toBeNull();
    expect(findById(afterLaunchClick, "yours-tab")).toBeNull();
    expect(findById(afterLaunchClick, "cockpit-tab-btn-launch")).toMatchObject({
      ariaSelected: true,
      bg: TEST_THEME.selected,
    });
    expect(mockSharedStore.get("cockpit.nav")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(mockRunCalls).toEqual([]);
  });

  test("standalone tab bar keeps window open on active click, exits secondary views, and isolates standalone tabs", () => {
    resetHostState(true);
    const state = makeSampleWorkState();
    const { cockpit: overlayCockpit, cx } = makeCockpit(
      { locale: "fr", overlay: "overlay-cockpit-1" },
      state,
    );

    findById(overlayCockpit.render(cx), "cockpit-tab-btn-yours")?.onClick?.(
      {},
      cx,
    );
    expect(findById(overlayCockpit.render(cx), "yours-tab")).not.toBeNull();
    expect(mockRunCalls).toEqual([]);

    overlayCockpit.openSecondaryView("history", cx);
    const historyTree = overlayCockpit.render(cx);
    expect(findById(historyTree, "cockpit-tab-btn-yours")?.ariaSelected).toBe(
      false,
    );
    expect(findById(historyTree, "cockpit-tab-btn-launch")?.ariaSelected).toBe(
      false,
    );
    findById(historyTree, "cockpit-tab-btn-launch")?.onClick?.({}, cx);
    expect(findById(overlayCockpit.render(cx), "launch-tab")).not.toBeNull();

    const { cockpit: tabCockpit } = makeCockpit(
      { locale: "fr", standalone: true },
      state,
    );
    const tabTree = tabCockpit.render(cx);
    expect(findById(tabTree, "cockpit-tablist")).not.toBeNull();
    findById(tabTree, "cockpit-tab-btn-launch")?.onClick?.({}, cx);
    mockSharedStore.set("cockpit.nav", {
      activeTab: "yours",
      secondaryView: null,
    });
    expect(findById(tabCockpit.render(cx), "launch-tab")).not.toBeNull();
    expect(mockRunCalls).toEqual([]);
  });

  test("tab bar buttons match native sheet-tabs style and open panel on click", () => {
    resetHostState(true);
    const state = makeSampleWorkState();
    const { cockpit: tabBar, cx } = makeCockpit(
      { locale: "fr", mode: "tabs" },
      state,
    );

    const closedTree = tabBar.render(cx);
    const yoursBtn = findById(closedTree, "cockpit-tab-btn-yours");
    const launchBtn = findById(closedTree, "cockpit-tab-btn-launch");
    expect(yoursBtn).toMatchObject({
      bg: null,
      height: 28,
      hoverBg: TEST_THEME.hover,
      rounded: 7,
      textColor: TEST_THEME.muted,
    });
    expect(launchBtn).toMatchObject({
      bg: null,
      height: 28,
      rounded: 7,
    });
    expect(collectText(yoursBtn)).toContain("À toi");
    expect(collectText(yoursBtn)).toContain("1");
    expect(collectText(launchBtn)).toContain("À lancer");
    expect(collectText(launchBtn)).toContain("1");

    yoursBtn?.onClick?.({}, cx);
    expect(mockSharedStore.get("cockpit.nav")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(mockRunCalls).toEqual([
      { args: { id: "cockpit" }, command: "layout.show" },
    ]);
  });

  test("tab bar buttons switch between single active views and close on active click", () => {
    resetHostState(false);
    mockSharedStore.set("cockpit.nav", {
      activeTab: "yours",
      secondaryView: null,
    });
    const state = makeSampleWorkState();
    const { cockpit: tabBar, cx } = makeCockpit(
      { locale: "fr", mode: "tabs" },
      state,
    );
    const { cockpit: panelView } = makeCockpit({ locale: "fr" }, state);

    const yoursTabs = tabBar.render(cx);
    expect(findById(yoursTabs, "cockpit-tab-btn-yours")?.bg).toBe(
      TEST_THEME.selected,
    );
    expect(findById(panelView.render(cx), "yours-tab")).not.toBeNull();
    expect(findById(panelView.render(cx), "launch-tab")).toBeNull();

    findById(yoursTabs, "cockpit-tab-btn-launch")?.onClick?.({}, cx);
    expect(mockRunCalls).toEqual([]);
    expect(findById(panelView.render(cx), "launch-tab")).not.toBeNull();
    expect(findById(panelView.render(cx), "yours-tab")).toBeNull();

    const launchTabs = tabBar.render(cx);
    expect(findById(launchTabs, "cockpit-tab-btn-launch")?.bg).toBe(
      TEST_THEME.selected,
    );
    findById(launchTabs, "cockpit-tab-btn-launch")?.onClick?.({}, cx);
    expect(mockRunCalls).toEqual([
      { args: { id: "cockpit" }, command: "layout.hide" },
    ]);
  });

  test("clicking tab bar button while on History returns to that tab without closing the panel", () => {
    resetHostState(false);
    mockSharedStore.set("cockpit.nav", {
      activeTab: "yours",
      secondaryView: "history",
    });
    const { cockpit: tabBar, cx } = makeCockpit(
      { locale: "fr", mode: "tabs" },
      makeSampleWorkState(),
    );

    const secondaryTabs = tabBar.render(cx);
    expect(findById(secondaryTabs, "cockpit-tab-btn-yours")?.bg).toBeNull();
    expect(findById(secondaryTabs, "cockpit-tab-btn-launch")?.bg).toBeNull();
    findById(secondaryTabs, "cockpit-tab-btn-yours")?.onClick?.({}, cx);
    expect(mockSharedStore.get("cockpit.nav")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(mockRunCalls).toEqual([]);
  });

  test("footer renders grey Agents gauge until saturated, discreet Auto row, and 26px History and Settings icon buttons", () => {
    resetHostState(false);
    const { cockpit, cx } = makeCockpit(
      { locale: "fr" },
      makeState({
        capacity: { active: 3, max_active: 10, repos: {} },
        paused: false,
      }),
    );
    const tree = cockpit.render(cx);

    expect(findById(tree, "cockpit-footer")?.height).toBeNull();
    expect(collectText(findById(tree, "footer-capacity"))).toContain("Agents");
    expect(collectText(findById(tree, "footer-capacity"))).toContain("3/10");
    expect(findById(tree, "footer-capacity-fill")).toMatchObject({
      bg: TEST_THEME.muted,
      width: "30%",
    });
    expect(findById(tree, "footer-toggle-pause")?.textColor).toBe(
      TEST_THEME.muted,
    );
    expect(findById(tree, "footer-secondary-history")?.size).toBe(26);
    expect(findById(tree, "footer-secondary-settings")?.size).toBe(26);

    const { cockpit: atCapCockpit } = makeCockpit(
      { locale: "fr" },
      makeState({ capacity: { active: 10, max_active: 10, repos: {} } }),
    );
    const atCapTree = atCapCockpit.render(cx);
    expect(findById(atCapTree, "footer-capacity-fill")).toMatchObject({
      bg: TEST_THEME.blocked,
      width: "100%",
    });
    expect(findById(atCapTree, "footer-capacity-value")?.textColor).toBe(
      TEST_THEME.blocked,
    );
  });

  test("shows native spinning loader during refresh in both panel footer and tab bar without refresh buttons", () => {
    resetHostState(false);
    const { cockpit, cx } = makeCockpit({ locale: "fr" });
    cockpit.refreshing = true;
    const panelTree = cockpit.render(cx);
    expect(findById(panelTree, "footer-refresh-loader")).toMatchObject({
      spinMs: 900,
      textColor: TEST_THEME.muted,
    });
    expect(findById(panelTree, "cockpit-refresh")).toBeNull();

    const { cockpit: tabBar } = makeCockpit({ locale: "fr", mode: "tabs" });
    tabBar.refreshing = true;
    const tabTree = tabBar.render(cx);
    expect(findById(tabTree, "tabs-refresh-loader")).toMatchObject({
      spinMs: 900,
      textColor: TEST_THEME.muted,
    });
  });

  test("mod.json preserves Cockpit: Toggle panel command for palette close and registers history/settings icons", () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as {
      readonly palette: readonly {
        readonly args?: ReadonlyDict;
        readonly command: string;
        readonly group?: string;
        readonly title: string;
        readonly words?: string;
      }[];
    };
    const toggle = manifest.palette.find(
      (entry) => entry.title === "Cockpit: Toggle panel",
    );
    expect(toggle).toEqual({
      args: { id: "cockpit" },
      command: "layout.toggle",
      group: "Cockpit",
      title: "Cockpit: Toggle panel",
      words: "panel panneau sidebar",
    });

    const openTab = manifest.palette.find(
      (entry) => entry.title === "Cockpit: Open in new tab",
    );
    expect(openTab?.args).toEqual({
      mod: "cockpit",
      name: "Cockpit",
      props: { standalone: true },
    });

    const historyIcon = SOURCE_ICONS.history ?? "";
    const settingsIcon = SOURCE_ICONS.settings ?? "";
    expect(historyIcon).toBe("mods/cockpit/icons/history.svg");
    expect(settingsIcon).toBe("mods/cockpit/icons/settings.svg");
    expect(existsSync(join(REPO_ROOT, historyIcon))).toBe(true);
    expect(existsSync(join(REPO_ROOT, settingsIcon))).toBe(true);
    expect(msg("fr", "footer.agents")).toBe("Agents");
    expect(msg("en", "footer.agents")).toBe("Agents");
  });

  test("buildFooterModel computes gauge percentage, saturation tone, and fail-closed secondary icons", () => {
    if (!buildFooterModelFn) {
      throw new Error("buildFooterModel not initialized");
    }
    const vm = makeVm({ capacity: { active: 3, max_active: 10, repos: {} } });
    const footer = buildFooterModelFn({
      activeSecondary: "history",
      busyConfig: null,
      locale: "fr",
      refreshing: false,
      registeredViews: {
        history: () => null,
        settings: () => null,
      },
      vm,
    });
    expect(footer.capacity).toEqual({
      active: 3,
      atCap: false,
      clickable: true,
      label: "3/10",
      maxActive: 10,
      pct: 30,
      title: "Agents",
      tone: "muted",
      tooltip: "Agents actifs sur ce Mac (3/10)",
    });
    expect(footer.secondaryActions).toEqual([
      {
        active: true,
        icon: "history",
        id: "history",
        kind: "icon",
        label: "Historique",
        tooltip: "Historique des décisions automatiques",
      },
      {
        active: false,
        icon: "settings",
        id: "settings",
        kind: "icon",
        label: "Réglages",
        tooltip: "Réglages du cockpit",
      },
    ]);

    const emptyRegFooter = buildFooterModelFn({
      locale: "en",
      registeredViews: {},
      vm,
    });
    expect(emptyRegFooter.secondaryActions).toEqual([]);
    expect(emptyRegFooter.capacity?.clickable).toBe(false);
  });
});

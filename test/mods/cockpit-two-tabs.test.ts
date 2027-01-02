import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  buildViewModel,
  parseState,
  pickNextFocusTarget,
} from "../../mods/cockpit/model.js";
import {
  createNavigationState,
  resolveActiveView,
  selectTab,
  stepTab,
} from "../../mods/cockpit/navigation.js";
import type Cockpit from "../../mods/cockpit/main.js";
import { getTabs } from "../../mods/cockpit/i18n.js";
import { join } from "node:path";
import { readFileSync } from "node:fs";

interface FakeNode {
  ariaSelected: boolean | null;
  children: unknown[];
  id: string | null;
  kind: string;
  onClick: ((event: unknown, cx: unknown) => void) | null;
  role: string | null;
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

const NODE_KEY = Symbol("two-tabs-fake-node");
const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const NOW_MS = Date.parse("2026-12-31T22:31:00Z");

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

function noop(): void {
  // Intentional empty stub.
}

class FakeView {
  public readonly fakeView = true;
}

function createFakeElement(kind: string): unknown {
  const node: FakeNode = {
    ariaSelected: null,
    children: [],
    id: null,
    kind,
    onClick: null,
    role: null,
  };

  const proxy: unknown = new Proxy(
    {},
    {
      get(_target, prop): unknown {
        if (prop === NODE_KEY) {
          return node;
        }
        if (prop === "id") {
          return (value: unknown): unknown => {
            node.id = typeof value === "string" ? value : null;
            return proxy;
          };
        }
        if (prop === "role") {
          return (value: unknown): unknown => {
            node.role = typeof value === "string" ? value : null;
            return proxy;
          };
        }
        if (prop === "aria_selected") {
          return (value: unknown): unknown => {
            node.ariaSelected = typeof value === "boolean" ? value : null;
            return proxy;
          };
        }
        if (prop === "on_click") {
          return (fn: unknown): unknown => {
            if (typeof fn === "function") {
              node.onClick = fn as (event: unknown, cx: unknown) => void;
            }
            return proxy;
          };
        }
        if (prop === "child") {
          return (child: unknown): unknown => {
            node.children.push(child);
            return proxy;
          };
        }
        if (prop === "children") {
          return (items: unknown): unknown => {
            if (Array.isArray(items)) {
              for (const item of items) {
                node.children.push(item);
              }
            }
            return proxy;
          };
        }
        if (prop === "when") {
          return (
            condition: boolean,
            builder: (el: unknown) => unknown,
          ): unknown => (condition ? builder(proxy) : proxy);
        }
        return (): unknown => proxy;
      },
    },
  );
  return proxy;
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

let mockTerminals: readonly ReadonlyDict[] = [];
let mockPropsValue: ReadonlyDict | null = null;
const mockRunCalls: { command: string; args: unknown }[] = [];

let CockpitClass: typeof Cockpit | null = null;
let viewsModule: ReadonlyDict | null = null;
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
    svg: (): unknown => createFakeElement("svg"),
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
    layout: (): ReadonlyDict => ({ children: [{ id: "cockpit" }], id: "root" }),
    nextCommand: (): Promise<never> => new Promise<never>(noop),
    openOverlay: noop,
    props: (): ReadonlyDict | null => mockPropsValue,
    readTextFile: (): Promise<string> => Promise.resolve(""),
    run: (command: string, args: unknown): void => {
      mockRunCalls.push({ args, command });
    },
    setShared: noop,
    settings: (): ReadonlyDict => ({ zoom: 1 }),
    shared: (): null => null,
    spaces: (): readonly unknown[] => [],
    terminals: (): readonly ReadonlyDict[] => mockTerminals,
    theme: (): Readonly<Record<string, string>> => TEST_THEME,
    watchFolder: (): ReadonlyDict => ({ cancel: noop }),
    window: (): ReadonlyDict => ({ visible: true }),
  }));

  const [mainMod, viewsMod] = await Promise.all([
    import("../../mods/cockpit/main.js"),
    import("../../mods/cockpit/views.js"),
  ]);
  CockpitClass = mainMod.default;
  viewsModule = viewsMod;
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

function fixtureState(): ReadonlyDict {
  const parsed = parseState(STATE_FIXTURE_TEXT);
  if (!parsed.state) {
    throw new Error("expected fixture state.json to parse");
  }
  return parsed.state;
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

function makeCockpit(
  locale: "en" | "fr",
  initialTab?: string | null,
  stateOverride?: ReadonlyDict,
): { cockpit: InstanceType<typeof Cockpit>; cx: ReturnType<typeof makeCx> } {
  if (!CockpitClass) {
    throw new Error("Cockpit class not initialized");
  }
  const cx = makeCx();
  const baseState = fixtureState();
  mockPropsValue =
    initialTab === undefined ? { locale } : { locale, tab: initialTab };
  const cockpit = new CockpitClass();
  cockpit.init(mockPropsValue, cx);
  cockpit.parsed = {
    error: null,
    kind: "ready",
    state: stateOverride ?? baseState,
  };
  mockPropsValue = null;
  return { cockpit, cx };
}

describe("cockpit two-tab consolidation (#82)", () => {
  test("exposes only For you (default) and To launch in getTabs (en/fr)", () => {
    expect(getTabs("en")).toEqual([
      { id: "yours", label: "For you" },
      { id: "launch", label: "To launch" },
    ]);
    expect(getTabs("fr")).toEqual([
      { id: "yours", label: "À toi" },
      { id: "launch", label: "À lancer" },
    ]);
  });

  test("redirects legacy tab IDs on creation and selection without ever opening an empty screen", () => {
    expect(createNavigationState()).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    for (const legacyYoursId of ["arbitrer", "Arbitrer", "arbitrate"]) {
      expect(createNavigationState(legacyYoursId)).toEqual({
        activeTab: "yours",
        secondaryView: null,
      });
    }
    for (const legacyLaunchId of [
      "file",
      "File",
      "queue",
      "tickets",
      "Tickets",
      "prs",
      "PRs",
    ]) {
      expect(createNavigationState(legacyLaunchId)).toEqual({
        activeTab: "launch",
        secondaryView: null,
      });
    }
    expect(createNavigationState("nonexistent")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });

    const onYours = createNavigationState("yours");
    for (const legacyLaunchId of ["tickets", "file", "prs"]) {
      expect(selectTab(onYours, legacyLaunchId)).toEqual({
        activeTab: "launch",
        secondaryView: null,
      });
    }
    const onLaunch = createNavigationState("launch");
    expect(selectTab(onLaunch, "arbitrer")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(selectTab(onLaunch, "does-not-exist")).toBe(onLaunch);
  });

  test("steps between the two tabs and resolves legacy activeTab renderers safely", () => {
    const onYours = createNavigationState("yours");
    const onLaunch = createNavigationState("launch");
    expect(stepTab(onYours, 1)).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });
    expect(stepTab(onLaunch, 1)).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(stepTab(onYours, -1)).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });

    const renderYours = (): string => "yours";
    const renderLaunch = (): string => "launch";
    const tabRenderers = { launch: renderLaunch, yours: renderYours };
    expect(
      resolveActiveView(
        { activeTab: "arbitrer", secondaryView: null },
        { secondaryViews: {}, tabRenderers },
      ),
    ).toEqual({ id: "yours", kind: "tab", render: renderYours });
    expect(
      resolveActiveView(
        { activeTab: "tickets", secondaryView: null },
        { secondaryViews: {}, tabRenderers },
      ),
    ).toEqual({ id: "launch", kind: "tab", render: renderLaunch });
    expect(
      resolveActiveView(
        { activeTab: "unknown", secondaryView: null },
        { secondaryViews: {}, tabRenderers },
      ),
    ).toEqual({ id: "launch", kind: "tab", render: renderLaunch });
  });

  test("renders no internal tabs in Cockpit panel, exposes only yours/launch in tab bar mode, and redirects legacy init props", () => {
    mockTerminals = [
      { address: "t1m", state: "running" },
      { address: "t1n", state: "running" },
    ];
    const { cockpit, cx } = makeCockpit("fr", "arbitrer");
    expect(cockpit.nav).toEqual({ activeTab: "yours", secondaryView: null });

    const yoursTree = cockpit.render(cx);
    const tabs = collectNodes(yoursTree).filter((node) => node.role === "tab");
    expect(tabs).toEqual([]);
    expect(findById(yoursTree, "cockpit-tablist")).toBeNull();
    expect(findById(yoursTree, "tab-arbitrer")).toBeNull();
    expect(findById(yoursTree, "tab-file")).toBeNull();
    expect(findById(yoursTree, "tab-tickets")).toBeNull();
    expect(findById(yoursTree, "tab-prs")).toBeNull();
    expect(findById(yoursTree, "yours-tab")).not.toBeNull();
    expect(findById(yoursTree, "launch-tab")).toBeNull();

    for (const legacyTab of ["file", "tickets", "prs"]) {
      const { cockpit: redirected, cx: rcx } = makeCockpit("en", legacyTab);
      expect(redirected.nav.activeTab).toBe("launch");
      const tree = redirected.render(rcx);
      expect(findById(tree, "launch-tab")).not.toBeNull();
    }
  });

  test("supports keyboard navigation across the two tabs and ignores out-of-range digit keys", () => {
    const { cockpit, cx } = makeCockpit("fr");
    expect(cockpit.nav.activeTab).toBe("yours");

    cockpit.onKeyDown({ key: "2" }, cx);
    expect(cockpit.nav.activeTab).toBe("launch");
    expect(findById(cockpit.render(cx), "launch-tab")).not.toBeNull();

    cockpit.onKeyDown({ key: "3" }, cx);
    cockpit.onKeyDown({ key: "4" }, cx);
    expect(cockpit.nav.activeTab).toBe("launch");

    cockpit.onKeyDown({ key: "1" }, cx);
    expect(cockpit.nav.activeTab).toBe("yours");

    cockpit.onKeyDown({ key: "right" }, cx);
    expect(cockpit.nav.activeTab).toBe("launch");

    cockpit.onKeyDown({ key: "left" }, cx);
    expect(cockpit.nav.activeTab).toBe("yours");

    cockpit.onKeyDown({ key: "end" }, cx);
    expect(cockpit.nav.activeTab).toBe("launch");

    cockpit.onKeyDown({ key: "home" }, cx);
    expect(cockpit.nav.activeTab).toBe("yours");
  });

  test("exposes only yours and launch in vm.counts and routes pickNextFocusTarget to the right tab", () => {
    const baseState = fixtureState();
    const live = [
      { address: "t1m", state: "running" },
      { address: "t1n", state: "running" },
    ];
    const vm = buildViewModel(baseState, live, NOW_MS, {}, "en");
    expect(Object.keys((vm?.counts ?? {}) as ReadonlyDict).toSorted()).toEqual([
      "launch",
      "yours",
    ]);
    expect(pickNextFocusTarget(vm)).toEqual({
      kind: "terminal",
      tab: "yours",
      terminal: "t1n",
    });

    const decisionOnlyVm = buildViewModel(
      {
        ...baseState,
        interventions: [
          {
            body: "Pick option A or B",
            category: "decision",
            delivery: "none",
            fingerprint: "fp-prod-1",
            observed_at: "2026-12-31T22:20:00Z",
            origin: "product",
            repo: "acme/webapp",
            terminal_id: null,
            title: "Product decision",
          },
        ],
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "acme/webapp",
            run_id: "run-bg",
            started_at: "2026-12-31T22:00:00Z",
            state: "active",
            terminal_id: "t1m",
            updated_at: "2026-12-31T22:25:00Z",
            work_id: "github:acme/webapp/issues/1",
          },
        ],
      },
      live,
      NOW_MS,
      {},
      "en",
    );
    expect(pickNextFocusTarget(decisionOnlyVm)).toEqual({
      kind: "tab",
      tab: "yours",
    });

    const launchOnlyVm = buildViewModel(
      { ...baseState, interventions: [], runs: [] },
      [],
      NOW_MS,
      {},
      "en",
    );
    expect(pickNextFocusTarget(launchOnlyVm)).toEqual({
      kind: "tab",
      tab: "launch",
    });

    const activeRunOnlyVm = buildViewModel(
      {
        ...baseState,
        interventions: [],
        my_pull_requests: [],
        queue: [],
        reviews: [],
        runs: [
          {
            attempt: 1,
            kind: "ticket",
            repo: "acme/webapp",
            run_id: "run-bg",
            started_at: "2026-12-31T22:00:00Z",
            state: "active",
            terminal_id: "t1m",
            updated_at: "2026-12-31T22:25:00Z",
            work_id: "github:acme/webapp/issues/1",
          },
        ],
        tickets: [],
      },
      live,
      NOW_MS,
      {},
      "en",
    );
    expect(pickNextFocusTarget(activeRunOnlyVm)).toEqual({
      kind: "terminal",
      tab: "launch",
      terminal: "t1m",
    });

    const emptyVm = buildViewModel(
      {
        ...baseState,
        interventions: [],
        my_pull_requests: [],
        queue: [],
        reviews: [],
        runs: [],
        tickets: [],
      },
      [],
      NOW_MS,
      {},
      "en",
    );
    expect(pickNextFocusTarget(emptyVm)).toEqual({
      kind: "tab",
      tab: "yours",
    });

    const { cockpit, cx } = makeCockpit("fr", "yours", {
      ...baseState,
      interventions: [],
      runs: [],
    });
    cockpit.openSecondaryView("history", cx);
    expect(cockpit.nav).toEqual({
      activeTab: "yours",
      secondaryView: "history",
    });
    (
      cockpit as unknown as { focusNextUrgent: (nextCx: unknown) => void }
    ).focusNextUrgent(cx);
    expect(cockpit.nav).toEqual({ activeTab: "launch", secondaryView: null });
  });

  test("removes dead old tab renderers from views.js while preserving shared helpers", () => {
    expect(viewsModule?.renderArbitrerTab).toBeUndefined();
    expect(viewsModule?.renderFileTab).toBeUndefined();
    expect(viewsModule?.renderTicketsTab).toBeUndefined();
    expect(viewsModule?.renderPrsTab).toBeUndefined();

    expect(typeof viewsModule?.iconFor).toBe("function");
    expect(typeof viewsModule?.actionButton).toBe("function");
    expect(typeof viewsModule?.chipButton).toBe("function");
    expect(typeof viewsModule?.renderBanners).toBe("function");
    expect(typeof viewsModule?.renderLaunchDrawer).toBe("function");
    expect(typeof viewsModule?.renderProposalBlock).toBe("function");
    expect(typeof viewsModule?.renderProductConfirmDrawer).toBe("function");
    expect(typeof viewsModule?.renderArbitratorDrawer).toBe("function");
  });

  test("preserves 5-second undo banner for Stop and Clore from the For you tab", () => {
    mockTerminals = [{ address: "t42", state: "running" }];
    const baseState = fixtureState();
    const state = {
      ...baseState,
      interventions: [
        {
          body: "Should we proceed?",
          category: "human_action",
          delivery: "none",
          fingerprint: "fp-undo-42",
          observed_at: "2026-12-31T22:29:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t42",
          title: "Question on #42",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/webapp",
          run_id: "run-42",
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "t42",
          updated_at: "2026-12-31T22:10:00Z",
          work_id: "github:acme/webapp/issues/42",
        },
      ],
    };
    const { cockpit, cx } = makeCockpit("fr", "yours", state);
    const tree = cockpit.render(cx);
    expect(findById(tree, "yours-q-stop-fp-undo-42")).not.toBeNull();
    expect(findById(tree, "yours-q-close-fp-undo-42")).not.toBeNull();

    (cockpit as unknown as { pendingUndo: unknown }).pendingUndo = {
      expiresAt: NOW_MS + 5000,
      fingerprint: "fp-undo-42",
      id: 1,
      kind: "close",
      runId: "run-42",
      status: "pending",
      targetLabel: "#42",
      terminalId: "t42",
      workId: "github:acme/webapp/issues/42",
    };
    const withUndoTree = cockpit.render(cx);
    const banner = findById(withUndoTree, "banner-undo");
    expect(banner).not.toBeNull();
    expect(collectText(banner)).toContain("#42");
    expect(findById(withUndoTree, "banner-undo-cancel")).not.toBeNull();
    expect(findById(withUndoTree, "yours-q-stop-fp-undo-42")).toBeNull();
  });

  test("mod.json contains updated search keywords and no legacy tab props", () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as {
      readonly palette: readonly {
        readonly args?: ReadonlyDict;
        readonly command: string;
        readonly words?: string;
      }[];
    };
    for (const entry of manifest.palette) {
      const propsArg = entry.args?.props as ReadonlyDict | undefined;
      expect(propsArg?.tab).toBeUndefined();
    }
    const focusEntry = manifest.palette.find(
      (entry) => entry.command === "cockpit.focus-next",
    );
    expect(focusEntry?.words).toContain("yours");
    expect(focusEntry?.words).toContain("launch");
  });
});

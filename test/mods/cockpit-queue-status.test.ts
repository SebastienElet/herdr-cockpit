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
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol("fake-queue-status-node");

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

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  if (isFakeElement(value)) {
    return value[NODE_SYM];
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "children" in value &&
    Array.isArray((value as FakeNode).children)
  ) {
    return value as ReadonlyFakeNode;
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

function makeElement(kind: string, initialText?: string): unknown {
  const node: FakeNode = {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    id: null,
    kind,
    size: null,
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
    id: (value: unknown): unknown => {
      node.id = String(value);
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

const { buildViewModel } = await import("../../mods/cockpit/model.js");
const { renderLaunchTab } = await import("../../mods/cockpit/views-launch.js");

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

function findTooltipNode(
  root: unknown,
  tooltip: string,
): ReadonlyFakeNode | null {
  return collectNodes(root).find((node) => node.tooltip === tooltip) ?? null;
}

function makeQueueTabState(): ReadonlyDict {
  return {
    capacity: {
      active: 0,
      max_active: 5,
      repos: {
        "acme/gh-auto": {
          active: 0,
          auto_merge: true,
          auto_rebase: false,
          auto_review: true,
          auto_tickets: true,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: true,
        },
        "acme/gh-manual": {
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
        "acme/untrusted-repo": {
          active: 0,
          auto_merge: false,
          auto_rebase: true,
          auto_review: true,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: false,
          trusted: false,
        },
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [
      {
        codex_review: "clear",
        forge: "github",
        head_sha: "1111111",
        mergeable: "conflicting",
        number: 21,
        repo: "acme/gh-manual",
        title: "Conflict PR",
        work_id: "github:acme/gh-manual/pull/21",
      },
      {
        codex_review: "findings",
        forge: "github",
        head_sha: "2222222",
        mergeable: "mergeable",
        number: 22,
        repo: "acme/gh-auto",
        title: "Codex PR",
        work_id: "github:acme/gh-auto/pull/22",
      },
      {
        codex_review: "clear",
        forge: "github",
        head_sha: "3333333",
        mergeable: "conflicting",
        number: 23,
        repo: "acme/untrusted-repo",
        title: "Untrusted conflict PR",
        work_id: "github:acme/untrusted-repo/pull/23",
      },
    ],
    paused: false,
    queue: [
      {
        kind: "fix",
        launchable: true,
        pinned: false,
        rank: 1,
        repo: "acme/gh-manual",
        title: "Conflict PR",
        wait: null,
        wait_reason: null,
        work_id: "github:acme/gh-manual/pull/21",
      },
      {
        kind: "fix",
        launchable: true,
        pinned: false,
        rank: 2,
        repo: "acme/gh-auto",
        title: "Codex PR",
        wait: null,
        wait_reason: null,
        work_id: "github:acme/gh-auto/pull/22",
      },
      {
        kind: "fix",
        launchable: true,
        pinned: false,
        rank: 3,
        repo: "acme/untrusted-repo",
        title: "Untrusted conflict PR",
        wait: null,
        wait_reason: null,
        work_id: "github:acme/untrusted-repo/pull/23",
      },
    ],
    reviews: [],
    runs: [],
    sources: {
      hc: { ok: true },
      inbox: { ok: true },
      repos: {},
    },
    tickets: [],
    v: 1,
  };
}

function assertSoberPalette(tree: unknown): void {
  for (const node of collectNodes(tree)) {
    for (const color of [node.bg, node.borderColor, node.textColor]) {
      if (color !== null) {
        expect(FORBIDDEN_COLORS).not.toContain(color);
      }
    }
  }
}

describe("cockpit To launch queue status rendering (#100)", () => {
  test("renders conflict fix vs Codex fix labels, effective mode, and manual reason tooltips in en and fr with sober palette", () => {
    const state = makeQueueTabState();
    const uiBase = {
      busyAction: null,
      busyConfig: null,
      drawer: null,
      foldedSections: new Set(),
      hoveredRow: null,
      nowMs: NOW_MS,
      openLaunchMenuId: null,
    };
    const handlers = {
      openLaunchItem: noop,
      openUrl: noop,
      setHoveredRow: noop,
      toggleLaunchMenu: noop,
      togglePin: noop,
      toggleSection: noop,
      triageIssue: noop,
    };

    const treeEn = renderLaunchTab(
      TEST_THEME,
      buildViewModel(state, [], NOW_MS, {}, "en"),
      { ...uiBase, locale: "en" },
      handlers,
    );
    assertSoberPalette(treeEn);

    const row1En = findById(treeEn, "launch-fix-github:acme/gh-manual/pull/21");
    expect(collectTexts(row1En)).toContain("gh-manual · Conflict fix · Manual");
    expect(
      findTooltipNode(row1En, "Conflict fix · Manual (auto-rebase OFF)"),
    ).not.toBeNull();

    const row2En = findById(treeEn, "launch-fix-github:acme/gh-auto/pull/22");
    expect(collectTexts(row2En)).toContain("gh-auto · Codex fix · Auto");
    expect(findTooltipNode(row2En, "Codex fix · Ready (auto)")).not.toBeNull();

    const treeFr = renderLaunchTab(
      TEST_THEME,
      buildViewModel(state, [], NOW_MS, {}, "fr"),
      { ...uiBase, locale: "fr" },
      handlers,
    );
    const row3Fr = findById(
      treeFr,
      "launch-fix-github:acme/untrusted-repo/pull/23",
    );
    expect(collectTexts(row3Fr)).toContain(
      "untrusted-repo · Correction de conflit · Manuel",
    );
    expect(
      findTooltipNode(
        row3Fr,
        "Correction de conflit · Manuel (auto-rebase verrouillé)",
      ),
    ).not.toBeNull();
  });
});

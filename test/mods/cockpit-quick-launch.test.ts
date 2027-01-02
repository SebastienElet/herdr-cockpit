import { describe, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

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
  onHover: ((hovered: boolean, cx: unknown) => unknown) | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol.for("herdr-cockpit.test.ql-fake-node");
const REPO_ROOT = join(import.meta.dir, "..", "..");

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
  TEST_THEME.accent,
  TEST_THEME.working,
  TEST_THEME.done,
];

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  if (typeof value === "object" && value !== null && NODE_SYM in value) {
    return (value as Readonly<Record<typeof NODE_SYM, FakeNode>>)[NODE_SYM];
  }
  return null;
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
  const node: FakeNode = {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    hoverBg: null,
    hoverBorderColor: null,
    hoverTextColor: null,
    id: null,
    kind,
    onClick: null,
    onHover: null,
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
    hover: (branch: unknown): unknown => {
      const hoverEl = makeElement("hover");
      (branch as (el: unknown) => unknown)(hoverEl);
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
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as (event: unknown, cx: unknown) => unknown;
      return proxyRef;
    },
    on_hover: (handler: unknown): unknown => {
      node.onHover = handler as (hovered: boolean, cx: unknown) => unknown;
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
        ? (branch as (el: unknown) => unknown)(proxyRef)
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
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (): undefined => undefined,
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const {
  QUICK_LAUNCH_AGENTS,
  QUICK_LAUNCH_MODES,
  QUICK_LAUNCH_OVERLAY_KEY,
  buildQuickLaunchArgs,
  collectQuickLaunchProjects,
  filterQuickLaunchProjects,
  isQuickLaunchMode,
  parseQuickLaunchOutput,
  quickLaunchOverlaySpec,
  resolveInitialProjectId,
} = await import("../../mods/cockpit/quick-launch-model.js");
const { renderQuickLaunchView } =
  await import("../../mods/cockpit/views-quick-launch.js");
const { renderUnifiedSidebar } =
  await import("../../mods/cockpit/unified-sidebar.js");
const { buildSidebarViewModel } =
  await import("../../mods/cockpit/unified-sidebar-model.js");
const { buildUnifiedWorkModel } =
  await import("../../mods/cockpit/unified-model.js");
const { renderSettingsView } =
  await import("../../mods/cockpit/views-settings.js");
const { buildViewModel } = await import("../../mods/cockpit/model.js");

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

function findById(tree: unknown, id: string): ReadonlyFakeNode | null {
  return walkNodes(tree).find((node) => node.id === id) ?? null;
}

function assertSoberColors(tree: unknown): void {
  for (const node of walkNodes(tree)) {
    const colors = [
      node.bg,
      node.borderColor,
      node.textColor,
      node.hoverBg,
      node.hoverBorderColor,
      node.hoverTextColor,
    ].filter((value): value is string => typeof value === "string");
    for (const color of colors) {
      for (const forbidden of FORBIDDEN_COLORS) {
        expect(color.toLowerCase().startsWith(forbidden)).toBe(false);
      }
    }
    if (node.borderColor !== null) {
      expect(
        node.borderColor.toLowerCase().startsWith(TEST_THEME.blocked),
      ).toBe(false);
    }
  }
}

describe("quick-launch model and UI (#114)", () => {
  test("discovers and deduplicates projects from state repos and open spaces, prefills from target, and builds CLI args without capacity checks", () => {
    expect(isQuickLaunchMode({ mode: "quick-launch" })).toBe(true);
    expect(isQuickLaunchMode({ mode: "sidebar" })).toBe(false);
    expect(QUICK_LAUNCH_AGENTS.map((entry) => entry.id)).toEqual([
      "codex",
      "agy",
    ]);
    expect(QUICK_LAUNCH_MODES).toEqual(["main", "worktree"]);

    const state = {
      capacity: {
        active: 3,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 1,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/.dotfiles",
            max_active: 1,
            public: true,
          },
          "SebastienElet/herdr-cockpit": {
            active: 1,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/Code/herdr-cockpit",
            max_active: 1,
            public: true,
          },
        },
      },
    };
    const spaces = [
      {
        active: false,
        branch: "main",
        folder: "/Users/tester/.dotfiles",
        id: "sp-dotfiles",
        name: "dotfiles",
      },
      {
        active: true,
        branch: "main",
        folder: "/Users/tester/Code/pollen",
        id: "sp-pollen",
        name: "pollen",
      },
      {
        active: false,
        branch: "issue-114",
        folder: "/Users/tester/.herdr/worktrees/herdr-cockpit/issue-114",
        id: "sp-wt-114",
        name: "#114",
      },
    ];

    const projects = collectQuickLaunchProjects({
      homeDir: "/Users/tester",
      spaces,
      state,
    });

    expect(projects.map((project) => project.name)).toEqual([
      "dotfiles",
      "herdr-cockpit",
      "pollen",
    ]);
    const dotfiles = projects.find((project) => project.name === "dotfiles");
    expect(dotfiles).toMatchObject({
      folder: "/Users/tester/.dotfiles",
      repo: "SebastienElet/dotfiles",
      spaceId: "sp-dotfiles",
    });

    expect(
      resolveInitialProjectId(projects, {
        focused: { space: "sp-pollen" },
        initialTarget: { repo: "SebastienElet/dotfiles" },
        spaces,
      }),
    ).toBe(dotfiles?.id ?? null);

    expect(
      filterQuickLaunchProjects(projects, "dot").map((entry) => entry.name),
    ).toEqual(["dotfiles"]);

    expect(
      buildQuickLaunchArgs({
        agent: "codex",
        mode: "main",
        project: dotfiles,
        prompt: "   ",
      }),
    ).toEqual([
      "quick-launch",
      "--repo",
      "SebastienElet/dotfiles",
      "--folder",
      "/Users/tester/.dotfiles",
      "--agent",
      "codex",
      "--mode",
      "main",
      "--space",
      "sp-dotfiles",
      "--label",
      "dotfiles",
    ]);

    expect(
      buildQuickLaunchArgs({
        agent: "agy",
        branch: "research-plan",
        mode: "worktree",
        project: dotfiles,
        prompt: "Compare architecture options",
      }),
    ).toEqual([
      "quick-launch",
      "--repo",
      "SebastienElet/dotfiles",
      "--folder",
      "/Users/tester/.dotfiles",
      "--agent",
      "agy",
      "--mode",
      "worktree",
      "--branch",
      "research-plan",
      "--prompt",
      "Compare architecture options",
    ]);

    expect(
      parseQuickLaunchOutput(
        JSON.stringify({ space_id: "sp-1", terminal_id: "t5", v: 1 }),
      ),
    ).toMatchObject({ space_id: "sp-1", terminal_id: "t5", v: 1 });
    expect(parseQuickLaunchOutput("not json")).toBeNull();

    const spec = quickLaunchOverlaySpec({
      folder: "/Users/tester/.dotfiles",
      name: "dotfiles",
      repo: "SebastienElet/dotfiles",
      spaceId: "sp-dotfiles",
    });
    expect(spec.key).toBe(QUICK_LAUNCH_OVERLAY_KEY);
    expect(spec.kind).toBe("dialog");
    expect(spec.props).toMatchObject({
      folder: "/Users/tester/.dotfiles",
      mode: "quick-launch",
      name: "dotfiles",
      repo: "SebastienElet/dotfiles",
      spaceId: "sp-dotfiles",
    });
  });

  test("renders quick-launch panel with sober palette, editable project selection, agent/mode toggles, optional prompt, and active Launch even when at cap", () => {
    const projects = collectQuickLaunchProjects({
      homeDir: "/Users/tester",
      spaces: [
        {
          active: false,
          folder: "/Users/tester/.dotfiles",
          id: "sp-dot",
          name: "dotfiles",
        },
        {
          active: false,
          folder: "/Users/tester/Code/herdr-cockpit",
          id: "sp-cockpit",
          name: "herdr-cockpit",
        },
      ],
      state: null,
    });
    const selected: string[] = [];
    let launched = 0;
    const handlers = {
      close: noop,
      onKeyDown: noop,
      selectAgent: noop,
      selectMode: noop,
      selectProject: (id: string): void => {
        selected.push(id);
      },
      submit: (): void => {
        launched += 1;
      },
    };
    const tree = renderQuickLaunchView(
      TEST_THEME,
      {
        agent: "codex",
        filteredProjects: projects,
        locale: "fr",
        mode: "worktree",
        projects,
        selectedProject: projects[0] ?? null,
      },
      {
        branchInput: {},
        busy: false,
        error: null,
        handle: {},
        projectSearchInput: {},
        promptInput: {},
      },
      handlers,
    );

    assertSoberColors(tree);
    expect(findById(tree, "ql-agent-codex")).not.toBeNull();
    expect(findById(tree, "ql-agent-agy")).not.toBeNull();
    expect(findById(tree, "ql-mode-main")).not.toBeNull();
    expect(findById(tree, "ql-mode-worktree")).not.toBeNull();
    expect(findById(tree, "ql-branch-input")).not.toBeNull();
    expect(findById(tree, "ql-prompt-input")).not.toBeNull();

    const projectChip = findById(tree, `ql-project-${projects[1]?.id ?? ""}`);
    expect(projectChip?.onClick).not.toBeNull();
    projectChip?.onClick?.({}, { stop_propagation: noop });
    expect(selected).toEqual([projects[1]?.id ?? ""]);

    const submitBtn = findById(tree, "ql-submit");
    expect(submitBtn?.onClick).not.toBeNull();
    submitBtn?.onClick?.({}, { stop_propagation: noop });
    expect(launched).toBe(1);
  });

  test("shows hover + quick-launch button on Other spaces rows and Settings repo headers", () => {
    const sidebarVm = buildSidebarViewModel({
      agents: [],
      locale: "fr",
      nowMs: Date.parse("2027-01-02T09:39:00Z"),
      otherSpacesExpanded: true,
      parsedKind: "ready",
      spaces: [
        {
          active: false,
          branch: "main",
          folder: "/Users/tester/.dotfiles",
          id: "sp-dotfiles",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
      ],
      state: {
        capacity: { active: 3, max_active: 3, repos: {} },
        errors: [],
        generated_at: "2027-01-02T09:38:00Z",
        interventions: [],
        my_pull_requests: [],
        paused: true,
        queue: [],
        reviews: [],
        runs: [],
        sources: {
          hc: {
            complete: true,
            error: null,
            observed_at: "2027-01-02T09:38:00Z",
            ok: true,
          },
          inbox: {
            complete: true,
            error: null,
            observed_at: "2027-01-02T09:38:00Z",
            ok: true,
          },
          repos: {},
        },
        tickets: [],
        v: 1,
      },
      terminals: [],
    });

    const openedSpaces: string[] = [];
    const renderWithHover = (hoveredSpaceId: string | null): unknown =>
      renderUnifiedSidebar(
        TEST_THEME,
        sidebarVm,
        {
          canExpand: false,
          handle: {},
          hoveredSpaceId,
          narrow: false,
          overlay: null,
          refreshing: false,
          scroll: {},
          searchFocused: false,
          searchInput: {},
          showHeader: false,
        },
        {
          activateOtherSpace: noop,
          activateWorkItem: noop,
          clearSearch: noop,
          closeOverlay: noop,
          expandSidebar: noop,
          onKeyDown: noop,
          openQuickLaunch: noop,
          openQuickLaunchForSpace: (row: { readonly id: string }): void => {
            openedSpaces.push(row.id);
          },
          refresh: noop,
          setHoveredSpace: noop,
          toggleOtherSpaces: noop,
        },
      );

    const idleTree = renderWithHover(null);
    expect(
      findById(idleTree, "sidebar-space-quick-launch-sp-dotfiles"),
    ).toBeNull();

    const hoveredTree = renderWithHover("sp-dotfiles");
    assertSoberColors(hoveredTree);
    const plusBtn = findById(
      hoveredTree,
      "sidebar-space-quick-launch-sp-dotfiles",
    );
    expect(plusBtn).not.toBeNull();
    plusBtn?.onClick?.({}, { stop_propagation: noop });
    expect(openedSpaces).toEqual(["sp-dotfiles"]);

    const settingsVm = buildViewModel(
      {
        capacity: {
          active: 1,
          max_active: 1,
          repos: {
            "SebastienElet/dotfiles": {
              active: 1,
              auto_review: false,
              auto_tickets: false,
              checkout: "~/.dotfiles",
              max_active: 1,
              public: true,
            },
          },
        },
        errors: [],
        generated_at: "2027-01-02T09:38:00Z",
        interventions: [],
        my_pull_requests: [],
        paused: true,
        queue: [],
        reviews: [],
        runs: [],
        sources: {
          hc: {
            complete: true,
            error: null,
            observed_at: "2027-01-02T09:38:00Z",
            ok: true,
          },
          inbox: {
            complete: true,
            error: null,
            observed_at: "2027-01-02T09:38:00Z",
            ok: true,
          },
          repos: {},
        },
        tickets: [],
        v: 1,
      },
      [],
      Date.parse("2027-01-02T09:39:00Z"),
      {},
      "fr",
    );
    const openedRepos: string[] = [];
    const settingsHovered = renderSettingsView(
      TEST_THEME,
      settingsVm,
      {
        busyConfig: null,
        hoveredRow: "settings-repo-SebastienElet/dotfiles",
        locale: "fr",
      },
      {
        closeSecondary: noop,
        openQuickLaunchForRepo: (entry: { readonly repo: string }): void => {
          openedRepos.push(entry.repo);
        },
        setConfig: noop,
        setHoveredRow: noop,
      },
    );
    assertSoberColors(settingsHovered);
    const repoPlus = findById(
      settingsHovered,
      "settings-repo-quick-launch-SebastienElet/dotfiles",
    );
    expect(repoPlus).not.toBeNull();
    repoPlus?.onClick?.({}, { stop_propagation: noop });
    expect(openedRepos).toEqual(["SebastienElet/dotfiles"]);
  });

  test("places a quick-launched manual agent waiting without prompt (idle) in In progress / En cours and registers command palette entry", () => {
    const unified = buildUnifiedWorkModel({
      agents: [
        {
          address: "t-quick",
          app: "codex",
          focused: true,
          pane: "p-q",
          pane_name: null,
          pinned: false,
          program: { agent: true, key: "codex", name: "Codex" },
          seq: 1,
          since: Date.parse("2027-01-02T09:38:30Z"),
          space: "sp-dotfiles",
          space_name: "dotfiles",
          status: "idle",
          tab: "tab-q",
          tab_index: 2,
          tab_name: "2",
          title: "Codex",
        },
      ],
      locale: "fr",
      nowMs: Date.parse("2027-01-02T09:39:00Z"),
      spaces: [
        {
          active: true,
          branch: "main",
          folder: "/Users/tester/.dotfiles",
          id: "sp-dotfiles",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: "idle",
          tabs: [],
        },
      ],
      state: null,
      terminals: [
        {
          address: "t-quick",
          cwd: "/Users/tester/.dotfiles",
          state: "live",
          status: "idle",
        },
      ],
    });

    expect(unified.byGroup.running.map((item) => item.id)).toEqual([
      "agent:t-quick",
    ]);
    expect(unified.byGroup.running[0]?.status).toBe("En cours");

    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as { readonly palette: readonly { readonly command: string }[] };
    expect(
      manifest.palette.some(
        (entry) => entry.command === "cockpit.quick-launch",
      ),
    ).toBe(true);
  });
});

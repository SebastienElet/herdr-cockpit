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

let mockChecking = true;
const mockExecCalls: (readonly [string, readonly string[]])[] = [];
const mockOpenOverlayCalls: unknown[] = [];

await mock.module("herdr", () => ({
  agents: (): readonly unknown[] => [],
  checking: (): boolean => mockChecking,
  closeOverlay: noop,
  exec: (cmd: string, args: readonly string[]): Promise<ReadonlyDict> => {
    mockExecCalls.push([cmd, args]);
    return Promise.resolve({ code: 0, stderr: "", stdout: "" });
  },
  focused: (): null => null,
  home: (): string => "/Users/tester",
  layout: (): null => null,
  nextCommand: (): Promise<string> => Promise.resolve(""),
  openOverlay: (spec: unknown): void => {
    mockOpenOverlayCalls.push(spec);
  },
  props: (): ReadonlyDict => ({}),
  readTextFile: (): Promise<null> => Promise.resolve(null),
  run: noop,
  setShared: noop,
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
const { default: Cockpit } = await import("../../mods/cockpit/main.js");
const { renderQuickLaunchView } =
  await import("../../mods/cockpit/views-quick-launch.js");
const { renderSpacesSidebar } =
  await import("../../mods/cockpit/views-spaces.js");
const { buildSpacesModel } = await import("../../mods/cockpit/spaces-model.js");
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

const noopVoid = (): void => undefined;

function makeInputState(
  getValue: () => string,
): InstanceType<typeof Cockpit>["qlProjectSearchInput"] {
  return {
    blur: noopVoid,
    focus: noopVoid,
    set_value: noopVoid,
    value: getValue,
  };
}

function makeQuickLaunchView(
  getSearchText: () => string,
): InstanceType<typeof Cockpit> {
  const view = new Cockpit();
  view.init(
    { mode: "quick-launch" },
    { focus_handle: (): ReadonlyDict => ({ focus: noopVoid }) },
  );
  view.locale = "en";
  view.qlAgent = "codex";
  view.qlMode = "main";
  view.qlBusy = false;
  view.qlError = null;
  view.qlInitialTarget = null;
  view.qlSelectedProjectId = "repo:SebastienElet/herdr-cockpit";
  view.qlUserSelectedProject = true;
  view.qlProjectSearchInput = makeInputState(getSearchText);
  view.qlBranchInput = makeInputState(() => "");
  view.qlPromptInput = makeInputState(() => "");
  view.parsed = {
    error: null,
    kind: "ready",
    state: {
      capacity: {
        active: 0,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/.dotfiles",
            max_active: 1,
            public: true,
          },
          "SebastienElet/herdr-cockpit": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/Code/herdr-cockpit",
            max_active: 1,
            public: true,
          },
        },
      },
    },
  };
  return view;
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

  test("shows hover + quick-launch button on Spaces project rows and Settings repo headers", () => {
    const sidebarVm = buildSpacesModel({
      agents: [],
      locale: "fr",
      nowMs: Date.parse("2027-01-02T09:39:00Z"),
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
    const renderWithHover = (hoveredRowId: string | null): unknown =>
      renderSpacesSidebar(
        TEST_THEME,
        sidebarVm,
        {
          canExpand: false,
          colors: {},
          handle: {},
          hoveredRowId,
          narrow: false,
          overlay: null,
          parsedKind: "ready",
          refreshing: false,
          scroll: {},
          showHeader: false,
          spaceMarks: "neutral",
        },
        {
          activateRow: noop,
          closeOverlay: noop,
          expandSidebar: noop,
          onKeyDown: noop,
          openQuickLaunchForProject: (row: { readonly id: string }): void => {
            openedSpaces.push(row.id);
          },
          refresh: noop,
          setHoveredRow: noop,
        },
      );

    const idleTree = renderWithHover(null);
    expect(
      findById(idleTree, "spaces-project-quick-launch-sp-dotfiles"),
    ).toBeNull();

    const hoveredTree = renderWithHover("sp-dotfiles");
    assertSoberColors(hoveredTree);
    const plusBtn = findById(
      hoveredTree,
      "spaces-project-quick-launch-sp-dotfiles",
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

  test("attaches an idle quick-launched manual agent to its Spaces row without loader, focuses its terminal on click, and registers command palette entry", () => {
    const spacesVm = buildSpacesModel({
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

    expect(spacesVm.rows).toHaveLength(1);
    expect(spacesVm.rows[0]?.spaceId).toBe("sp-dotfiles");
    expect(spacesVm.rows[0]?.indicator).toBe("none");
    expect(spacesVm.rows[0]?.clickAction).toEqual({
      args: { terminal: "t-quick" },
      command: "pane.focus",
    });

    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as { readonly palette: readonly { readonly command: string }[] };
    expect(
      manifest.palette.some(
        (entry) => entry.command === "cockpit.quick-launch",
      ),
    ).toBe(true);
  });

  test("returns no selected project and blocks launch when search has no matches", () => {
    let searchText = "does-not-match-anything";
    const view = makeQuickLaunchView(() => searchText);

    const emptyTree = view.renderQuickLaunch(TEST_THEME);
    expect(findById(emptyTree, "ql-project-empty")).not.toBeNull();
    expect(findById(emptyTree, "ql-submit")?.onClick).toBeNull();

    mockExecCalls.length = 0;
    mockChecking = false;
    try {
      view.submitQuickLaunch({ notify: noop, spawn: noop });
    } finally {
      mockChecking = true;
    }
    expect(mockExecCalls).toEqual([]);

    searchText = "";
    const restoredTree = view.renderQuickLaunch(TEST_THEME);
    expect(findById(restoredTree, "ql-project-empty")).toBeNull();
    expect(findById(restoredTree, "ql-submit")?.onClick).not.toBeNull();
    expect(
      view.resolveSelectedQuickLaunchProject(view.currentQuickLaunchProjects())
        ?.id,
    ).toBe("repo:SebastienElet/herdr-cockpit");
  });

  test("prefers exact repo, space, and folder identifiers over display-name basename collisions", () => {
    const state = {
      capacity: {
        active: 0,
        max_active: 3,
        repos: {
          "team-a/api": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/Code/team-a/api",
            max_active: 1,
            public: false,
          },
          "team-b/api": {
            active: 0,
            auto_review: false,
            auto_tickets: false,
            checkout: "~/Code/team-b/api",
            max_active: 1,
            public: false,
          },
        },
      },
    };
    const spaces = [
      {
        active: false,
        branch: "main",
        folder: "/Users/tester/Code/team-a/api",
        id: "sp-a",
        name: "api",
      },
    ];

    const projects = collectQuickLaunchProjects({
      homeDir: "/Users/tester",
      spaces,
      state,
    });
    const teamA = projects.find((entry) => entry.repo === "team-a/api");
    const teamB = projects.find((entry) => entry.repo === "team-b/api");
    expect(teamA?.spaceId).toBe("sp-a");
    expect(teamB?.spaceId).toBeNull();

    expect(
      resolveInitialProjectId(projects, {
        homeDir: "/Users/tester",
        initialTarget: {
          folder: "/Users/tester/Code/team-b/api",
          name: "api",
          repo: "team-b/api",
        },
        spaces,
      }),
    ).toBe("repo:team-b/api");

    expect(
      resolveInitialProjectId(projects, {
        homeDir: "/Users/tester",
        initialTarget: {
          folder: "/Users/tester/Code/team-b/api",
          name: "api",
        },
        spaces,
      }),
    ).toBe("repo:team-b/api");

    const withThirdApi = collectQuickLaunchProjects({
      homeDir: "/Users/tester",
      initialTarget: {
        folder: "/Users/tester/Code/team-c/api",
        name: "api",
        repo: "team-c/api",
      },
      spaces,
      state,
    });
    expect(withThirdApi.some((entry) => entry.repo === "team-c/api")).toBe(
      true,
    );
    expect(
      resolveInitialProjectId(withThirdApi, {
        homeDir: "/Users/tester",
        initialTarget: {
          folder: "/Users/tester/Code/team-c/api",
          name: "api",
          repo: "team-c/api",
        },
        spaces,
      }),
    ).toBe("repo:team-c/api");
  });

  test("disables quick launch on remote Other spaces rows and never turns remote targets into local launches", () => {
    const remoteSpace = {
      active: false,
      branch: "main",
      folder: "/Users/tester/.dotfiles",
      id: "devbox/sp-dotfiles",
      index: 1,
      machine: "devbox",
      name: "dotfiles",
      named: true,
      status: null,
      tabs: [],
    };
    const sidebarVm = buildSpacesModel({
      agents: [],
      locale: "fr",
      nowMs: Date.parse("2027-01-02T09:39:00Z"),
      spaces: [remoteSpace],
      state: null,
      terminals: [],
    });

    const hoveredRemoteTree = renderSpacesSidebar(
      TEST_THEME,
      sidebarVm,
      {
        canExpand: false,
        colors: {},
        handle: {},
        hoveredRowId: "devbox/sp-dotfiles",
        narrow: false,
        overlay: null,
        parsedKind: "ready",
        refreshing: false,
        scroll: {},
        showHeader: false,
        spaceMarks: "neutral",
      },
      {
        activateRow: noop,
        closeOverlay: noop,
        expandSidebar: noop,
        onKeyDown: noop,
        openQuickLaunchForProject: noop,
        refresh: noop,
        setHoveredRow: noop,
      },
    );
    expect(
      findById(
        hoveredRemoteTree,
        "spaces-project-quick-launch-devbox/sp-dotfiles",
      ),
    ).toBeNull();
    expect(findById(hoveredRemoteTree, "machine-devbox")).not.toBeNull();

    const remoteSpec = quickLaunchOverlaySpec({
      folder: "/Users/tester/.dotfiles",
      machine: "devbox",
      name: "dotfiles",
      spaceId: "devbox/sp-dotfiles",
    });
    expect(remoteSpec.props).toEqual({ mode: "quick-launch" });

    const projects = collectQuickLaunchProjects({
      homeDir: "/Users/tester",
      initialTarget: {
        folder: "/srv/remote-only",
        machine: "devbox",
        name: "remote-only",
        spaceId: "devbox/sp-remote",
      },
      spaces: [
        {
          active: false,
          folder: "/Users/tester/Code/alpha",
          id: "sp-alpha",
          name: "alpha",
        },
        {
          active: false,
          folder: "/Users/tester/.dotfiles",
          id: "sp-local-dot",
          name: "dotfiles",
        },
      ],
      state: null,
    });
    expect(projects.some((entry) => entry.name === "remote-only")).toBe(false);

    expect(
      resolveInitialProjectId(projects, {
        focused: { space: "devbox/sp-dotfiles" },
        homeDir: "/Users/tester",
        initialTarget: {
          folder: "/Users/tester/.dotfiles",
          machine: "devbox",
          name: "dotfiles",
          spaceId: "devbox/sp-dotfiles",
        },
        spaces: [remoteSpace],
      }),
    ).toBe("space:sp-alpha");

    expect(
      buildQuickLaunchArgs({
        agent: "codex",
        mode: "main",
        project: {
          detail: "/Users/tester/.dotfiles",
          folder: "/Users/tester/.dotfiles",
          id: "space:devbox/sp-dotfiles",
          machine: "devbox",
          name: "dotfiles",
          repo: null,
          source: "space",
          spaceId: "devbox/sp-dotfiles",
        },
      }),
    ).toBeNull();

    mockOpenOverlayCalls.length = 0;
    const view = new Cockpit();
    view.openQuickLaunch({
      folder: "/Users/tester/.dotfiles",
      machine: "devbox",
      name: "dotfiles",
      spaceId: "devbox/sp-dotfiles",
    });
    expect(mockOpenOverlayCalls).toHaveLength(1);
    expect(
      (mockOpenOverlayCalls[0] as Readonly<{ readonly props: unknown }>).props,
    ).toEqual({ mode: "quick-launch" });
  });
});

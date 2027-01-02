import { describe, expect, mock, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

type ReadonlyDict = Readonly<Record<string, unknown>>;

interface FakeNode {
  kind: string;
  id: string | null;
  role: string | null;
  bg: string | null;
  borderColor: string | null;
  textColor: string | null;
  tooltip: string | null;
  spin: number | null;
  children: unknown[];
  onClick: ((event: unknown, cx: unknown) => unknown) | null;
  onMouseDown: Record<
    string,
    ((event: unknown, cx: unknown) => unknown) | null
  >;
  onMouseMove: ((event: unknown, cx: unknown) => unknown) | null;
  onMouseUp: Record<string, ((event: unknown, cx: unknown) => unknown) | null>;
  onHover: ((on: boolean, cx: unknown) => unknown) | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

const NODE_SYM = Symbol.for("herdr-cockpit.spaces-sidebar.fake-node");

const TEST_THEME: Readonly<Record<string, string>> = {
  accent: "#3b82f6",
  background: "#f8f8f8",
  blocked: "#dc2626",
  border: "#d4d4d4",
  chrome: "#ececec",
  dim: "#737373",
  done: "#22c55e",
  foreground: "#171717",
  hover: "#e5e5e5",
  idle: "#a3a3a3",
  input: "#a3a3a3",
  muted: "#525252",
  raised: "#e8e8e8",
  selected: "#dcdcdc",
  surface: "#ffffff",
  unknown: "#a3a3a3",
  working: "#ff8800",
};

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
    "children" in value
  ) {
    return value as ReadonlyFakeNode;
  }
  return null;
}

function makeElement(kind: string, initialText?: string): unknown {
  const node: FakeNode = {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    id: null,
    kind,
    onClick: null,
    onHover: null,
    onMouseDown: {},
    onMouseMove: null,
    onMouseUp: {},
    role: null,
    spin: null,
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
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as FakeNode["onClick"];
      return proxyRef;
    },
    on_hover: (handler: unknown): unknown => {
      node.onHover = handler as FakeNode["onHover"];
      return proxyRef;
    },
    on_mouse_down: (button: unknown, handler: unknown): unknown => {
      node.onMouseDown[String(button)] = handler as FakeNode["onClick"];
      return proxyRef;
    },
    on_mouse_move: (handler: unknown): unknown => {
      node.onMouseMove = handler as FakeNode["onMouseMove"];
      return proxyRef;
    },
    on_mouse_up: (button: unknown, handler: unknown): unknown => {
      node.onMouseUp[String(button)] = handler as FakeNode["onClick"];
      return proxyRef;
    },
    role: (value: unknown): unknown => {
      node.role = String(value);
      return proxyRef;
    },
    spin: (value: unknown): unknown => {
      node.spin = Number(value);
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
      condition !== false &&
      condition !== null &&
      condition !== undefined &&
      condition !== 0 &&
      condition !== ""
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

const noop = (): null => null;

function pendingPromise(): Promise<never> {
  return new Promise<never>(() => {
    noop();
  });
}

class FakeView {
  public readonly fake = true;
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
  InputState: {
    new: (): ReadonlyDict => ({
      blur: noop,
      focus: noop,
      on: noop,
      release: noop,
      set_value: noop,
      value: () => "",
    }),
  },
  Link: {
    new: (id: string | number): unknown =>
      (makeElement("link") as { id: (v: string) => unknown }).id(String(id)),
  },
  Popover: {
    new: (id: string | number): unknown =>
      (makeElement("popover") as { id: (v: string) => unknown }).id(String(id)),
  },
  ScrollHandle: { new: (): ReadonlyDict => ({ scroll_to_item: noop }) },
  Textarea: { new: (): unknown => makeElement("textarea") },
  TextareaState: {
    new: (): ReadonlyDict => ({
      blur: noop,
      focus: noop,
      on: noop,
      release: noop,
      set_value: noop,
      value: () => "",
    }),
  },
  h_flex: (): unknown => makeElement("h_flex"),
  v_flex: (): unknown => makeElement("v_flex"),
}));

const hostState: {
  execHandler:
    | ((
        cmd: string,
        args: readonly string[],
        opts: ReadonlyDict,
      ) => Promise<ReadonlyDict>)
    | null;
  layout: ReadonlyDict;
  overlayCalls: unknown[];
  props: ReadonlyDict;
  runCalls: { command: string; args: unknown }[];
  spaces: readonly ReadonlyDict[];
} = {
  execHandler: null,
  layout: { children: [], id: "root" },
  overlayCalls: [],
  props: {},
  runCalls: [],
  spaces: [],
};

await mock.module("herdr", () => ({
  agents: (): readonly unknown[] => [],
  checking: (): boolean => true,
  closeOverlay: noop,
  exec: (
    cmd: string,
    args: readonly string[],
    opts: ReadonlyDict,
  ): Promise<ReadonlyDict> =>
    hostState.execHandler
      ? hostState.execHandler(cmd, args, opts)
      : Promise.resolve({ code: 1, stderr: "", stdout: "" }),
  focused: (): null => null,
  hc: (): Promise<ReadonlyDict> =>
    Promise.resolve({ code: 1, stderr: "", stdout: "" }),
  home: (): string => "/Users/sebastien",
  layout: (): ReadonlyDict => hostState.layout,
  layoutOptions: (): ReadonlyDict => ({ space_marks: "neutral" }),
  machines: (): readonly unknown[] => [],
  nextCommand: pendingPromise,
  openOverlay: (spec: unknown): null => {
    hostState.overlayCalls.push(spec);
    return null;
  },
  panes: (): readonly unknown[] => [],
  props: (): ReadonlyDict => hostState.props,
  readTextFile: (): Promise<null> => Promise.resolve(null),
  run: (command: string, args?: unknown): null => {
    hostState.runCalls.push({ args, command });
    return null;
  },
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (): undefined => undefined,
  spaces: (): readonly ReadonlyDict[] => hostState.spaces,
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { buildSpacesModel } = await import("../../mods/cockpit/spaces-model.js");
const { SpaceController } =
  await import("../../mods/cockpit/spaces-controller.js");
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
  return walkNodes(root).find((node) => node.id === id) ?? null;
}

function textOf(root: unknown): string {
  const out: string[] = [];
  const visit = (item: unknown): void => {
    if (typeof item === "string" || typeof item === "number") {
      out.push(String(item));
      return;
    }
    const node = unwrapNode(item);
    if (!node || node.kind === "svg") {
      return;
    }
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out.join(" ").replaceAll(/\s+/gu, " ").trim();
}

function buildMainFixtureModel(): ReturnType<typeof buildSpacesModel> {
  const nowMs = Date.parse("2027-01-02T09:00:00Z");
  return buildSpacesModel({
    agents: [
      {
        address: "t-work",
        pane: "p-work",
        program: { agent: true, key: "agy", name: "Antigravity" },
        since: nowMs - 60_000,
        space: "sp-wt-work",
        status: "working",
        tab: "tab-work",
      },
      {
        address: "t-wait",
        pane: "p-wait",
        program: { agent: true, key: "codex", name: "Codex" },
        since: nowMs - 30_000,
        space: "sp-wt-wait",
        status: "blocked",
        tab: "tab-wait",
      },
    ],
    homeDir: "/Users/sebastien",
    nowMs,
    spaces: [
      {
        active: false,
        branch: "main",
        folder: "/Users/sebastien/Code/dotfiles",
        id: "sp-dotfiles",
        index: 0,
        machine: null,
        name: "dotfiles",
        named: true,
        status: null,
        tabs: [],
      },
      {
        active: false,
        branch: "issue-1138",
        folder: "/Users/sebastien/.herdr/worktrees/dotfiles/issue-1138",
        id: "sp-wt-work",
        index: 1,
        machine: null,
        name: "#1138",
        named: true,
        status: "working",
        tabs: [],
      },
      {
        active: false,
        branch: "issue-1140",
        folder: "/Users/sebastien/.herdr/worktrees/dotfiles/issue-1140",
        id: "sp-wt-wait",
        index: 2,
        machine: null,
        name: "#1140",
        named: true,
        status: "blocked",
        tabs: [],
      },
      {
        active: false,
        branch: "issue-1130",
        folder: "/Users/sebastien/.herdr/worktrees/dotfiles/issue-1130",
        id: "sp-wt-done",
        index: 3,
        machine: null,
        name: "#1130",
        named: true,
        status: "done",
        tabs: [],
      },
    ],
    state: {
      capacity: {
        active: 2,
        max_active: 3,
        repos: {
          "SebastienElet/dotfiles": {
            active: 2,
            auto_review: false,
            auto_tickets: true,
            checkout: "/Users/sebastien/Code/dotfiles",
            max_active: 2,
            public: false,
          },
        },
      },
      errors: [],
      generated_at: "2027-01-02T08:59:30Z",
      interventions: [],
      my_pull_requests: [],
      paused: false,
      queue: [],
      reviews: [],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "SebastienElet/dotfiles",
          run_id: "20270102T080000Z-done01",
          sha: null,
          started_at: "2027-01-02T08:00:00Z",
          state: "closed",
          terminal_id: null,
          title: "Ancien ticket terminé",
          updated_at: "2027-01-02T08:20:00Z",
          verdict: null,
          work_id: "github:SebastienElet/dotfiles/issues/1130",
        },
      ],
      sources: {
        hc: {
          complete: true,
          error: null,
          observed_at: "2027-01-02T08:59:30Z",
          ok: true,
        },
        inbox: {
          complete: true,
          error: null,
          observed_at: "2027-01-02T08:59:30Z",
          ok: true,
        },
        repos: {},
      },
      tickets: [
        {
          blocked_by: [],
          key: "#1138",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "started",
          title: "Rétablir Spaces",
          tracker: "github",
          updated_at: "2027-01-02T08:55:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1138",
          work_id: "github:SebastienElet/dotfiles/issues/1138",
        },
        {
          blocked_by: [],
          key: "#1140",
          pr: null,
          priority: null,
          repo: "SebastienElet/dotfiles",
          run_id: null,
          state: "started",
          title: "Valider le déploiement",
          tracker: "github",
          updated_at: "2027-01-02T08:55:00Z",
          url: "https://github.com/SebastienElet/dotfiles/issues/1140",
          work_id: "github:SebastienElet/dotfiles/issues/1140",
        },
      ],
      v: 1,
    },
    terminals: [],
  });
}

describe("Spaces sidebar view (#116)", () => {
  test("renders French headings, indicators, hover quick-launch, and right-click/click handlers", () => {
    const quickLaunched: string[] = [];
    const menuOpened: string[] = [];
    const activated: string[] = [];

    const tree = renderSpacesSidebar(
      TEST_THEME,
      buildMainFixtureModel(),
      {
        canExpand: false,
        colors: {},
        handle: {},
        hoveredRowId: "sp-dotfiles",
        narrow: false,
        parsedKind: "ready",
        scroll: {},
        spaceMarks: "neutral",
      },
      {
        activateRow: (row: Readonly<{ id: string }>): void => {
          activated.push(row.id);
        },
        openQuickLaunchForProject: (row: Readonly<{ id: string }>): void => {
          quickLaunched.push(row.id);
        },
        openSpaceMenu: (row: Readonly<{ spaceId: string }>): void => {
          menuOpened.push(row.spaceId);
        },
      },
    );

    const fullText = textOf(tree);
    expect({
      hasAgents: fullText.includes("Agents"),
      hasClosedTitle: fullText.includes("#1130 Ancien ticket terminé"),
      hasTermine: fullText.includes("Terminé"),
      header: textOf(findById(tree, "spaces-header")),
      newSpaceTip: findById(tree, "spaces-new-space")?.tooltip,
    }).toEqual({
      hasAgents: false,
      hasClosedTitle: true,
      hasTermine: false,
      header: "Espaces",
      newSpaceTip: "Nouvel espace",
    });

    const plusBtn = findById(tree, "spaces-project-quick-launch-sp-dotfiles");
    plusBtn?.onClick?.({}, { stop_propagation: noop });
    expect({
      quickLaunched,
      tooltip: plusBtn?.tooltip,
    }).toEqual({
      quickLaunched: ["sp-dotfiles"],
      tooltip: "Lancer rapidement un agent dans dotfiles",
    });

    const spinner = walkNodes(
      findById(tree, "spaces-indicator-working-sp-wt-work"),
    ).find((node) => node.kind === "svg");
    expect({ spin: spinner?.spin, textColor: spinner?.textColor }).toEqual({
      spin: 900,
      textColor: TEST_THEME.muted,
    });
    expect(
      walkNodes(findById(tree, "spaces-indicator-waiting-sp-wt-wait")).some(
        (node) => node.bg === TEST_THEME.blocked,
      ),
    ).toBe(true);
    expect([
      findById(tree, "spaces-indicator-working-sp-wt-done"),
      findById(tree, "spaces-indicator-waiting-sp-wt-done"),
    ]).toEqual([null, null]);

    const workRow = findById(tree, "spaces-row-sp-wt-work");
    workRow?.onMouseDown.right?.({}, {});
    workRow?.onClick?.({}, {});
    expect({ activated, menuOpened }).toEqual({
      activated: ["sp-wt-work"],
      menuOpened: ["sp-wt-work"],
    });
  });

  test("renders multi-machine controls in French with no leaked English strings", () => {
    const vm = buildSpacesModel({
      agents: [],
      nowMs: Date.parse("2027-01-02T09:00:00Z"),
      spaces: [
        {
          active: false,
          branch: "main",
          folder: "/Users/sebastien/Code/dotfiles",
          id: "sp-local",
          index: 0,
          machine: null,
          name: "dotfiles",
          named: true,
          status: null,
          tabs: [],
        },
      ],
      state: null,
      terminals: [],
    });

    const tree = renderSpacesSidebar(
      TEST_THEME,
      vm,
      {
        canExpand: false,
        colors: {},
        coreMachines: [
          {
            keeps_running_after_logout: false,
            name: "devbox",
            state: "needs_login",
          },
          {
            name: "buildbox",
            state: "unreachable",
            why: 'a different core answers there ("new-core")',
          },
        ],
        foldedMachines: new Set(),
        handle: {},
        machines: [
          { layout: "ready", name: null },
          { layout: "ready", name: "devbox" },
          { layout: "ready", name: "buildbox" },
        ],
        narrow: false,
        parsedKind: "ready",
        scroll: {},
        spaceMarks: "neutral",
      },
      {
        isMachineRebuilt: (
          machine: Readonly<{ state?: string; why?: string }>,
        ) =>
          machine?.state === "unreachable" &&
          Boolean(machine?.why?.includes("different core")),
      },
    );

    const text = textOf(tree);
    expect(text).toContain("Cet ordinateur");
    expect(text).toContain("connexion requise : exécuter");
    expect(text).toContain("Copier");
    expect(text).toContain("reconstruite ·");
    expect(text).toContain("Connecter");
    expect(text).toContain("Nouvel espace ici");
    expect(text).not.toContain("This computer");
    expect(text).not.toContain("New space");
    expect(text).not.toContain("Needs you");
  });

  test("preserves drag-and-drop reordering and right-click space menu in Cockpit sidebar mode", () => {
    hostState.runCalls.length = 0;
    hostState.overlayCalls.length = 0;
    hostState.props = { mode: "sidebar" };
    hostState.layout = {
      children: [{ id: "sidebar", size: { px: 268 }, type: "column" }],
      id: "root",
    };
    hostState.spaces = [
      {
        active: true,
        branch: "main",
        folder: "/Users/sebastien/Code/alpha",
        id: "sp-alpha",
        index: 0,
        machine: null,
        name: "alpha",
        named: true,
        status: null,
        tabs: [],
      },
      {
        active: false,
        branch: "main",
        folder: "/Users/sebastien/Code/beta",
        id: "sp-beta",
        index: 1,
        machine: null,
        name: "beta",
        named: true,
        status: null,
        tabs: [],
      },
    ];

    const cx = {
      focus_handle: (): ReadonlyDict => ({ focus: noop }),
      notify: noop,
      stop_propagation: noop,
    };
    const view = new (
      Cockpit as unknown as new () => {
        init: (props: unknown, cx: unknown) => void;
        render: (cx: unknown) => unknown;
      }
    )();
    view.init({ mode: "sidebar" }, cx);
    const tree = view.render(cx);

    const alphaRow = findById(tree, "spaces-row-sp-alpha");
    const betaRow = findById(tree, "spaces-row-sp-beta");
    alphaRow?.onMouseDown.right?.({}, cx);
    expect(hostState.overlayCalls).toContainEqual({
      height: 260,
      kind: "popup",
      mod: "sheet-side",
      props: { menu: "space", space: "sp-alpha" },
      width: 216,
    });

    alphaRow?.onMouseDown.left?.({}, cx);
    betaRow?.onMouseMove?.({}, cx);
    betaRow?.onMouseUp.left?.({}, cx);
    expect(hostState.runCalls).toContainEqual({
      args: { id: "sp-alpha", index: 2 },
      command: "space.move",
    });
  });

  test("SpaceController.check retains --show-toplevel root under the original location key", async () => {
    const locationKey = JSON.stringify([null, "/Users/sebastien/Code/app/src"]);
    hostState.execHandler = (
      _cmd: string,
      args: readonly string[],
    ): Promise<ReadonlyDict> => {
      if (args.includes("--show-toplevel")) {
        return Promise.resolve({
          code: 0,
          stderr: "",
          stdout: "/Users/sebastien/Code/app\n",
        });
      }
      if (args.includes("--git-common-dir")) {
        return Promise.resolve({
          code: 0,
          stderr: "",
          stdout: "/Users/sebastien/Code/app/.git\n",
        });
      }
      if (args.includes("symbolic-ref")) {
        return Promise.resolve({
          code: 0,
          stderr: "",
          stdout: "refs/heads/main\n",
        });
      }
      return Promise.resolve({ code: 0, stderr: "", stdout: "0\t0\n" });
    };

    try {
      const controller = new SpaceController({}, false);
      await controller.check(locationKey, {});
      expect(controller.git[locationKey]).toEqual({
        ahead: 0,
        behind: 0,
        branch: "main",
        linked: false,
        name: "app",
        repo: JSON.stringify([null, "/Users/sebastien/Code/app/.git"]),
        top: "/Users/sebastien/Code/app",
      });
      controller.close();
    } finally {
      hostState.execHandler = null;
    }
  });

  test("mod.json preview-sidebar entries reference Spaces instead of unified work list", () => {
    const manifest = JSON.parse(
      readFileSync(
        join(import.meta.dir, "..", "..", "mods", "cockpit", "mod.json"),
        "utf8",
      ),
    ) as {
      palette: { command: string; title: string }[];
    };
    const preview = manifest.palette.find(
      (entry) => entry.command === "cockpit.preview-sidebar",
    );
    expect(preview).toBeDefined();
    expect(preview?.title).toContain("Spaces");
  });
});

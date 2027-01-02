import { describe, expect, mock, test } from "bun:test";

interface FakeNode {
  kind: string;
  id: string | null;
  role: string | null;
  bg: string | null;
  borderColor: string | null;
  hasBorder: boolean;
  textColor: string | null;
  tooltip: string | null;
  href: string | null;
  open: boolean | null;
  disabled: boolean;
  contentNode: unknown;
  onClick: ((event: unknown, cx: unknown) => void) | null;
  onOpenChange: ((open: boolean, cx: unknown) => void) | null;
  children: unknown[];
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

type ReadonlyDict = Readonly<Record<string, unknown>>;

const NODE_SYM = Symbol("fake-launch-node");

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
  initialText?: string,
  initialId?: string,
): unknown {
  const node: FakeNode = {
    bg: null,
    borderColor: null,
    children: initialText === undefined ? [] : [initialText],
    contentNode: null,
    disabled: false,
    hasBorder: false,
    href: null,
    id: initialId ?? null,
    kind,
    onClick: null,
    onOpenChange: null,
    open: null,
    role: null,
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
    border_1: (): unknown => {
      node.hasBorder = true;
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
    disabled: (value: unknown): unknown => {
      node.disabled = Boolean(value);
      return proxyRef;
    },
    href: (value: unknown): unknown => {
      node.href = String(value);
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
      (
        makeElement("button") as {
          id: (name: string) => { role: (roleName: string) => unknown };
        }
      )
        .id(String(id))
        .role("button"),
  },
  Collapsible: { new: (): unknown => makeElement("collapsible") },
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  Link: {
    new: (id: string | number): unknown =>
      makeElement("link", undefined, String(id)),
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

const { getTabs } = await import("../../mods/cockpit/i18n.js");
const {
  DEFAULT_FOLDED_SECTIONS,
  applyPromptPreviewResult,
  buildViewModel,
  createLaunchDrawer,
} = await import("../../mods/cockpit/model.js");
const { LAUNCH_TRIAGE_SECTION_ID, buildLaunchTabModel, launchItemMeta } =
  await import("../../mods/cockpit/launch-model.js");
const { renderLaunchTab } = await import("../../mods/cockpit/views-launch.js");
const { renderLaunchDrawer } = await import("../../mods/cockpit/views.js");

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
    if (node.contentNode !== null && node.open !== false) {
      visit(node.contentNode);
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
    if (node.contentNode !== null && node.open !== false) {
      visit(node.contentNode);
    }
  };
  visit(root);
  return out;
}

function findById(root: unknown, id: string): ReadonlyFakeNode | null {
  return collectNodes(root).find((node) => node.id === id) ?? null;
}

function findAttentionNodes(root: unknown): readonly ReadonlyFakeNode[] {
  return collectNodes(root).filter(
    (node) =>
      node.textColor === TEST_THEME.blocked ||
      node.bg === TEST_THEME.blocked ||
      node.borderColor === TEST_THEME.blocked,
  );
}

function assertSoberPalette(root: unknown): void {
  for (const node of collectNodes(root)) {
    for (const color of [node.bg, node.borderColor, node.textColor]) {
      if (color !== null) {
        expect(FORBIDDEN_COLORS).not.toContain(color);
      }
    }
  }
}

function launchCountOf(vm: ReadonlyDict | null): number {
  const counts = vm?.counts as { readonly launch?: number } | undefined;
  return counts?.launch ?? -1;
}

function okSource(): ReadonlyDict {
  return {
    complete: true,
    error: null,
    observed_at: "2026-12-31T22:30:00Z",
    ok: true,
  };
}

function makeBaseState(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    activity: [],
    arbitrator: {
      active_repos: [],
      full_auto_available: false,
      full_auto_blocker_codes: [],
      full_auto_blockers: [],
    },
    auto_merged_pull_requests: [],
    capacity: {
      active: 1,
      max_active: 10,
      repos: {
        "acme/agent-skills": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: true,
          forge: "github",
          max_active: 1,
          public: false,
          trusted: true,
        },
        "acme/dotfiles": {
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
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [],
    sources: {
      hc: okSource(),
      inbox: okSource(),
      repos: {
        "acme/agent-skills": {
          forge: okSource(),
          tracker: okSource(),
          triage: okSource(),
        },
        "acme/dotfiles": {
          forge: okSource(),
          tracker: okSource(),
          triage: okSource(),
        },
      },
    },
    tickets: [],
    triage: [],
    v: 1,
    ...overrides,
  };
}

function makeUi(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    busyAction: null,
    busyConfig: null,
    compact: false,
    drawer: null,
    foldedSections: new Set(DEFAULT_FOLDED_SECTIONS),
    hoveredRow: null,
    locale: "en",
    nowMs: NOW_MS,
    openLaunchMenuId: null,
    triageErrors: {},
    triageSearchFocused: false,
    triageSearchInput: makeFakeInputState(),
    triageSearchQuery: "",
    ...overrides,
  };
}

function makeHandlers(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    clearTriageSearch: noop,
    closeDrawer: noop,
    confirmLaunch: noop,
    editPrompt: noop,
    openLaunchItem: noop,
    openUrl: noop,
    setDrawerTemplate: noop,
    setHoveredRow: noop,
    toggleDrawerPrompt: noop,
    toggleLaunchMenu: noop,
    togglePin: noop,
    toggleSection: noop,
    triageIssue: noop,
    ...overrides,
  };
}

function makeBlockedAgentSkillsState(): ReadonlyDict {
  return makeBaseState({
    capacity: {
      active: 1,
      max_active: 10,
      repos: {
        "acme/agent-skills": {
          active: 1,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: true,
          forge: "github",
          max_active: 1,
          public: false,
          trusted: true,
        },
      },
    },
    queue: [
      {
        kind: "ticket",
        launchable: false,
        pinned: false,
        rank: 1,
        repo: "acme/agent-skills",
        title: "Improve skill discovery",
        wait: { active: 1, code: "repo_cap_reached", max_active: 1 },
        wait_reason: "Repo cap reached (1/1)",
        work_id: "github:acme/agent-skills/issues/507",
      },
      {
        kind: "ticket",
        launchable: false,
        pinned: false,
        rank: 2,
        repo: "acme/agent-skills",
        title: "Validate frontmatter schema",
        wait: { active: 1, code: "repo_cap_reached", max_active: 1 },
        wait_reason: "Repo cap reached (1/1)",
        work_id: "github:acme/agent-skills/issues/705",
      },
    ],
    tickets: [
      {
        blocked_by: [],
        key: "#507",
        pr: null,
        priority: "P1",
        repo: "acme/agent-skills",
        run_id: null,
        state: "ready",
        title: "Improve skill discovery",
        tracker: "github",
        updated_at: "2026-12-31T20:00:00Z",
        url: "https://github.com/acme/agent-skills/issues/507",
        work_id: "github:acme/agent-skills/issues/507",
      },
      {
        blocked_by: [],
        key: "#705",
        pr: null,
        priority: "P2",
        repo: "acme/agent-skills",
        run_id: null,
        state: "ready",
        title: "Validate frontmatter schema",
        tracker: "github",
        updated_at: "2026-12-31T21:00:00Z",
        url: "https://github.com/acme/agent-skills/issues/705",
        work_id: "github:acme/agent-skills/issues/705",
      },
    ],
  });
}

function assertGreyCapacityBlockedRow(tree: unknown, workId: string): void {
  const row = findById(tree, `launch-ticket-${workId}`);
  expect(row).not.toBeNull();
  const rowTexts = collectTexts(row);
  expect(rowTexts).toContain("agent-skills · Ticket · Auto");
  expect(rowTexts.some((txt) => /atteint|désactivé|cap/iu.test(txt))).toBe(
    false,
  );
  expect(findById(tree, `launch-row-error-${workId}`)).toBeNull();
  const launchBtn = findById(tree, `launch-btn-${workId}`);
  expect(launchBtn).not.toBeNull();
  expect(launchBtn?.onClick).toBeNull();
  expect(launchBtn?.tooltip).toContain("1/1");
}

function makeMultiLimitState(): ReadonlyDict {
  return makeBaseState({
    capacity: {
      active: 2,
      max_active: 10,
      repos: {
        "acme/agent-skills": {
          active: 1,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: true,
          forge: "github",
          max_active: 1,
          public: false,
          trusted: true,
        },
        "acme/billing-api": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          forge: "bitbucket",
          max_active: 1,
          public: false,
          trusted: true,
        },
        "acme/dotfiles": {
          active: 1,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 1,
          public: false,
          trusted: true,
        },
      },
    },
    sources: {
      hc: okSource(),
      inbox: okSource(),
      repos: {
        "acme/agent-skills": { forge: okSource(), tracker: okSource() },
        "acme/billing-api": {
          forge: okSource(),
          tracker: {
            complete: false,
            error: "linear unreachable",
            observed_at: "2026-12-31T22:20:00Z",
            ok: false,
          },
        },
        "acme/dotfiles": { forge: okSource(), tracker: okSource() },
      },
    },
    tickets: [
      {
        blocked_by: [],
        key: "#10",
        pr: null,
        priority: "P1",
        repo: "acme/agent-skills",
        run_id: null,
        state: "ready",
        title: "Skill ticket",
        tracker: "github",
        updated_at: "2026-12-31T19:00:00Z",
        url: "https://github.com/acme/agent-skills/issues/10",
        work_id: "github:acme/agent-skills/issues/10",
      },
      {
        blocked_by: [],
        key: "#20",
        pr: null,
        priority: "P2",
        repo: "acme/dotfiles",
        run_id: null,
        state: "ready",
        title: "Dotfiles ticket",
        tracker: "github",
        updated_at: "2026-12-31T20:00:00Z",
        url: "https://github.com/acme/dotfiles/issues/20",
        work_id: "github:acme/dotfiles/issues/20",
      },
      {
        blocked_by: [],
        key: "BILL-3",
        pr: null,
        priority: "P2",
        repo: "acme/billing-api",
        run_id: null,
        state: "ready",
        title: "Billing export",
        tracker: "linear",
        updated_at: "2026-12-31T21:00:00Z",
        url: "https://linear.app/acme/issue/BILL-3",
        work_id: "linear:BILL-3",
      },
    ],
  });
}

describe("cockpit To launch tab (#80)", () => {
  test("registers the launch tab in getTabs (en/fr) alongside yours", () => {
    expect(getTabs("en").map((tab) => tab.id)).toEqual(["yours", "launch"]);
    expect(getTabs("en").find((tab) => tab.id === "launch")?.label).toBe(
      "To launch",
    );
    expect(getTabs("fr").find((tab) => tab.id === "launch")?.label).toBe(
      "À lancer",
    );
  });

  test("shows a single grey capacity banner for two tickets blocked at 1/1 in agent-skills while rows stay grey with full details", () => {
    const state = makeBlockedAgentSkillsState();
    const vmFr = buildViewModel(state, [], NOW_MS, {}, "fr");
    const modelFr = buildLaunchTabModel(vmFr, "fr");

    expect(launchCountOf(vmFr)).toBe(2);
    expect(modelFr.items).toHaveLength(2);
    expect(modelFr.capacityBanner?.text).toBe(
      "Capacité agent-skills atteinte (1/1)",
    );

    const treeFr = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({ locale: "fr" }),
      makeHandlers(),
    );
    assertSoberPalette(treeFr);
    expect(findAttentionNodes(treeFr)).toHaveLength(0);

    const banner = findById(treeFr, "launch-capacity-banner");
    expect(banner?.bg).toBe(TEST_THEME.surface);
    expect(banner?.borderColor).toBe(TEST_THEME.border);
    expect(collectTexts(banner)).toEqual([
      "Capacité agent-skills atteinte (1/1)",
    ]);

    assertGreyCapacityBlockedRow(treeFr, "github:acme/agent-skills/issues/507");
    assertGreyCapacityBlockedRow(treeFr, "github:acme/agent-skills/issues/705");

    const vmEn = buildViewModel(state, [], NOW_MS, {}, "en");
    expect(buildLaunchTabModel(vmEn, "en").capacityBanner?.text).toBe(
      "agent-skills capacity reached (1/1)",
    );
  });

  test("groups distinct repo limits into one banner and keeps row-specific source errors in t.blocked", () => {
    const vmMulti = buildViewModel(makeMultiLimitState(), [], NOW_MS, {}, "fr");
    const modelMulti = buildLaunchTabModel(vmMulti, "fr");

    expect(modelMulti.capacityBanner?.text).toBe(
      "Capacité agent-skills atteinte (1/1) · Capacité dotfiles atteinte (1/1)",
    );

    const treeMulti = renderLaunchTab(
      TEST_THEME,
      vmMulti,
      makeUi({ locale: "fr" }),
      makeHandlers(),
    );
    assertSoberPalette(treeMulti);
    const billingError = findById(treeMulti, "launch-row-error-linear:BILL-3");
    expect(billingError?.textColor).toBe(TEST_THEME.blocked);
    expect(collectTexts(billingError)).toEqual(["Source en erreur"]);
    expect(findAttentionNodes(treeMulti)).toHaveLength(1);
  });

  test("prioritizes global capacity limit in one banner and clears banner when capacity frees up", () => {
    const multiState = makeMultiLimitState();
    const globalCapState = makeBaseState({
      ...multiState,
      capacity: {
        ...(multiState.capacity as ReadonlyDict),
        active: 3,
        max_active: 3,
      },
    });
    const vmGlobalFr = buildViewModel(globalCapState, [], NOW_MS, {}, "fr");
    const vmGlobalEn = buildViewModel(globalCapState, [], NOW_MS, {}, "en");

    expect(buildLaunchTabModel(vmGlobalFr, "fr").capacityBanner?.text).toBe(
      "Capacité atteinte (3/3)",
    );
    expect(buildLaunchTabModel(vmGlobalEn, "en").capacityBanner?.text).toBe(
      "Capacity reached (3/3)",
    );

    const freedState = makeBaseState({
      tickets: [
        {
          blocked_by: [],
          key: "#10",
          pr: null,
          priority: "P1",
          repo: "acme/agent-skills",
          run_id: null,
          state: "ready",
          title: "Skill ticket",
          tracker: "github",
          updated_at: "2026-12-31T19:00:00Z",
          url: "https://github.com/acme/agent-skills/issues/10",
          work_id: "github:acme/agent-skills/issues/10",
        },
      ],
    });
    const modelFreed = buildLaunchTabModel(
      buildViewModel(freedState, [], NOW_MS, {}, "en"),
      "en",
    );
    expect(modelFreed.capacityBanner).toBeNull();
    expect(modelFreed.items[0]?.blockReason).toBeNull();
  });

  test("displays real auto/manual mode across conflict fixes, Codex fixes, general fixes, reviews, tickets, and paused state", () => {
    const state = makeBaseState({
      capacity: {
        active: 0,
        max_active: 10,
        repos: {
          "acme/auto-repo": {
            active: 0,
            auto_merge: true,
            auto_rebase: true,
            auto_review: true,
            auto_tickets: true,
            forge: "github",
            max_active: 2,
            public: false,
            trusted: true,
          },
          "acme/dotfiles": {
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
          "acme/public-repo": {
            active: 0,
            auto_merge: false,
            auto_rebase: true,
            auto_review: true,
            auto_tickets: false,
            forge: "github",
            max_active: 2,
            public: true,
            trusted: false,
          },
        },
      },
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "clear",
          forge: "github",
          head_ref: "fix/zsh-path",
          head_sha: "1111111",
          is_draft: false,
          mergeable: "conflicting",
          number: 41,
          repo: "acme/dotfiles",
          review: "pending",
          run_id: null,
          title: "Update zsh path order",
          unresolved_threads: 0,
          updated_at: "2026-12-31T18:00:00Z",
          url: "https://github.com/acme/dotfiles/pull/41",
          work_id: "github:acme/dotfiles/pull/41",
        },
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "findings",
          forge: "github",
          head_ref: "feat/codex-fix",
          head_sha: "2222222",
          is_draft: false,
          mergeable: "mergeable",
          number: 42,
          repo: "acme/auto-repo",
          review: "pending",
          run_id: null,
          title: "Fix codex comment",
          unresolved_threads: 0,
          updated_at: "2026-12-31T19:00:00Z",
          url: "https://github.com/acme/auto-repo/pull/42",
          work_id: "github:acme/auto-repo/pull/42",
        },
        {
          base_ref: "main",
          ci: "fail",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat/ci-fail",
          head_sha: "3333333",
          is_draft: false,
          mergeable: "mergeable",
          number: 43,
          repo: "acme/auto-repo",
          review: "pending",
          run_id: null,
          title: "Broken test suite",
          unresolved_threads: 0,
          updated_at: "2026-12-31T20:00:00Z",
          url: "https://github.com/acme/auto-repo/pull/43",
          work_id: "github:acme/auto-repo/pull/43",
        },
      ],
      reviews: [
        {
          author: "alice",
          ci: "pass",
          forge: "github",
          head_sha: "4444444",
          is_draft: false,
          number: 99,
          repo: "acme/public-repo",
          run_id: null,
          title: "External PR",
          updated_at: "2026-12-31T20:30:00Z",
          url: "https://github.com/acme/public-repo/pull/99",
          verdict: null,
          work_id: "github:acme/public-repo/pull/99",
        },
        {
          author: "bob",
          ci: "pass",
          forge: "github",
          head_sha: "5555555",
          is_draft: false,
          number: 100,
          repo: "acme/auto-repo",
          run_id: null,
          title: "Internal PR",
          updated_at: "2026-12-31T20:40:00Z",
          url: "https://github.com/acme/auto-repo/pull/100",
          verdict: null,
          work_id: "github:acme/auto-repo/pull/100",
        },
      ],
    });

    const itemsFr = buildLaunchTabModel(
      buildViewModel(state, [], NOW_MS, {}, "fr"),
      "fr",
    ).items;
    const byWorkIdFr = new Map(itemsFr.map((item) => [item.workId, item]));
    expect(byWorkIdFr.get("github:acme/dotfiles/pull/41")?.subtitle).toBe(
      "dotfiles · Correction de conflit · Manuel",
    );
    expect(byWorkIdFr.get("github:acme/auto-repo/pull/42")?.subtitle).toBe(
      "auto-repo · Correction Codex · Auto",
    );
    expect(byWorkIdFr.get("github:acme/auto-repo/pull/43")?.subtitle).toBe(
      "auto-repo · Correction · Manuel · CI ✕",
    );
    expect(byWorkIdFr.get("github:acme/public-repo/pull/99")?.subtitle).toBe(
      "public-repo · Revue · Manuel",
    );
    expect(byWorkIdFr.get("github:acme/auto-repo/pull/100")?.subtitle).toBe(
      "auto-repo · Revue · Auto",
    );

    const itemsEn = buildLaunchTabModel(
      buildViewModel(state, [], NOW_MS, {}, "en"),
      "en",
    ).items;
    const byWorkIdEn = new Map(itemsEn.map((item) => [item.workId, item]));
    expect(byWorkIdEn.get("github:acme/dotfiles/pull/41")?.subtitle).toBe(
      "dotfiles · Conflict fix · Manual",
    );
    expect(byWorkIdEn.get("github:acme/auto-repo/pull/100")?.subtitle).toBe(
      "auto-repo · Review · Auto",
    );

    expect(
      launchItemMeta(
        state,
        {
          kind: "fix",
          pr: { mergeable: "conflicting" },
          repo: "acme/public-repo",
        },
        "fr",
      ).mode,
    ).toBe("manual");

    const pausedState = { ...state, paused: true };
    expect(
      launchItemMeta(
        pausedState,
        { kind: "ticket", repo: "acme/auto-repo" },
        "fr",
      ).modeLabel,
    ).toBe("Auto (en pause)");
    expect(
      launchItemMeta(
        pausedState,
        { kind: "ticket", repo: "acme/auto-repo" },
        "en",
      ).modeLabel,
    ).toBe("Auto (paused)");
  });

  test("exposes manual reason tooltips and ready-auto status tooltips on launch rows in en and fr", () => {
    const state = makeBaseState({
      capacity: {
        active: 0,
        max_active: 10,
        repos: {
          "acme/auto-repo": {
            active: 0,
            auto_merge: true,
            auto_rebase: true,
            auto_review: true,
            auto_tickets: true,
            forge: "github",
            max_active: 2,
            public: false,
            trusted: true,
          },
          "acme/bb-repo": {
            active: 0,
            auto_merge: false,
            auto_rebase: false,
            auto_review: false,
            auto_tickets: false,
            forge: "bitbucket",
            max_active: 2,
            public: false,
            trusted: true,
          },
          "acme/dotfiles": {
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
          "acme/public-repo": {
            active: 0,
            auto_merge: false,
            auto_rebase: true,
            auto_review: true,
            auto_tickets: false,
            forge: "github",
            max_active: 2,
            public: true,
            trusted: false,
          },
        },
      },
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "clear",
          forge: "github",
          head_ref: "fix/conflict",
          head_sha: "1111111",
          is_draft: false,
          mergeable: "conflicting",
          number: 41,
          repo: "acme/dotfiles",
          review: "pending",
          run_id: null,
          title: "Manual conflict fix",
          unresolved_threads: 0,
          updated_at: "2026-12-31T18:00:00Z",
          url: "https://github.com/acme/dotfiles/pull/41",
          work_id: "github:acme/dotfiles/pull/41",
        },
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "findings",
          forge: "github",
          head_ref: "feat/codex",
          head_sha: "2222222",
          is_draft: false,
          mergeable: "mergeable",
          number: 42,
          repo: "acme/auto-repo",
          review: "pending",
          run_id: null,
          title: "Auto Codex fix",
          unresolved_threads: 0,
          updated_at: "2026-12-31T19:00:00Z",
          url: "https://github.com/acme/auto-repo/pull/42",
          work_id: "github:acme/auto-repo/pull/42",
        },
      ],
      reviews: [
        {
          author: "alice",
          ci: "pass",
          forge: "github",
          head_sha: "4444444",
          is_draft: false,
          number: 99,
          repo: "acme/public-repo",
          run_id: null,
          title: "External PR",
          updated_at: "2026-12-31T20:30:00Z",
          url: "https://github.com/acme/public-repo/pull/99",
          verdict: null,
          work_id: "github:acme/public-repo/pull/99",
        },
      ],
    });

    const treeFr = renderLaunchTab(
      TEST_THEME,
      buildViewModel(state, [], NOW_MS, {}, "fr"),
      makeUi({ locale: "fr" }),
      makeHandlers(),
    );
    assertSoberPalette(treeFr);
    expect(
      findById(treeFr, "launch-subtitle-github:acme/dotfiles/pull/41")?.tooltip,
    ).toBe("Correction de conflit · Manuel (auto-rebase OFF)");
    expect(
      findById(treeFr, "launch-subtitle-github:acme/auto-repo/pull/42")
        ?.tooltip,
    ).toBe("Correction Codex · Prêt (auto)");
    expect(
      findById(treeFr, "launch-subtitle-github:acme/public-repo/pull/99")
        ?.tooltip,
    ).toBe("Revue · Manuel (auto-review verrouillé)");

    const treeEn = renderLaunchTab(
      TEST_THEME,
      buildViewModel(state, [], NOW_MS, {}, "en"),
      makeUi({ locale: "en" }),
      makeHandlers(),
    );
    expect(
      findById(treeEn, "launch-subtitle-github:acme/dotfiles/pull/41")?.tooltip,
    ).toBe("Conflict fix · Manual (auto-rebase OFF)");
    expect(
      launchItemMeta(
        state,
        {
          kind: "fix",
          pr: { mergeable: "conflicting" },
          repo: "acme/public-repo",
        },
        "fr",
      ).statusTooltip,
    ).toBe("Correction de conflit · Manuel (auto-rebase verrouillé)");
    expect(
      launchItemMeta(
        state,
        { kind: "fix", pr: { codex_review: "findings" }, repo: "acme/bb-repo" },
        "en",
      ).statusTooltip,
    ).toBe("Codex fix · Manual (auto-merge unavailable)");
  });

  test("unifies and deduplicates queue, tickets, reviews, and fixes while excluding running work", () => {
    const state = makeBaseState({
      my_pull_requests: [
        {
          base_ref: "main",
          ci: "pass",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat/dup-pr",
          head_sha: "aaaaaaa",
          is_draft: false,
          mergeable: "conflicting",
          number: 50,
          repo: "acme/dotfiles",
          review: "pending",
          run_id: null,
          title: "Duplicate PR across queue, my_pull_requests, and ticket.pr",
          unresolved_threads: 0,
          updated_at: "2026-12-31T18:00:00Z",
          url: "https://github.com/acme/dotfiles/pull/50",
          work_id: "github:acme/dotfiles/pull/50",
        },
        {
          base_ref: "main",
          ci: "fail",
          codex_review: "clear",
          forge: "github",
          head_ref: "feat/running-pr",
          head_sha: "bbbbbbb",
          is_draft: false,
          mergeable: "mergeable",
          number: 51,
          repo: "acme/dotfiles",
          review: "pending",
          run_id: "run-pr-active",
          title: "Already running PR fix",
          unresolved_threads: 0,
          updated_at: "2026-12-31T19:00:00Z",
          url: "https://github.com/acme/dotfiles/pull/51",
          work_id: "github:acme/dotfiles/pull/51",
        },
      ],
      queue: [
        {
          kind: "fix",
          launchable: true,
          pinned: true,
          rank: 1,
          repo: "acme/dotfiles",
          title: "Duplicate PR across queue, my_pull_requests, and ticket.pr",
          wait: null,
          wait_reason: null,
          work_id: "github:acme/dotfiles/pull/50",
        },
        {
          kind: "ticket",
          launchable: true,
          pinned: false,
          rank: 2,
          repo: "acme/agent-skills",
          title: "Ready ticket",
          wait: null,
          wait_reason: null,
          work_id: "github:acme/agent-skills/issues/80",
        },
      ],
      reviews: [
        {
          author: "carol",
          ci: "pass",
          forge: "github",
          head_sha: "ccccccc",
          is_draft: false,
          number: 60,
          repo: "acme/dotfiles",
          run_id: "run-rev-active",
          title: "Already running review",
          updated_at: "2026-12-31T19:30:00Z",
          url: "https://github.com/acme/dotfiles/pull/60",
          verdict: null,
          work_id: "github:acme/dotfiles/pull/60",
        },
      ],
      runs: [
        {
          attempt: 1,
          kind: "ticket",
          repo: "acme/agent-skills",
          run_id: "run-tkt-active",
          sha: null,
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "term-1",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/agent-skills/issues/81",
        },
        {
          attempt: 1,
          kind: "fix",
          repo: "acme/dotfiles",
          run_id: "run-pr-active",
          sha: "bbbbbbb",
          started_at: "2026-12-31T22:00:00Z",
          state: "active",
          terminal_id: "term-2",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/dotfiles/pull/51",
        },
        {
          attempt: 1,
          kind: "review",
          repo: "acme/dotfiles",
          run_id: "run-rev-active",
          sha: "ccccccc",
          started_at: "2026-12-31T22:00:00Z",
          state: "launching",
          terminal_id: "term-3",
          updated_at: "2026-12-31T22:25:00Z",
          verdict: null,
          work_id: "github:acme/dotfiles/pull/60",
        },
      ],
      tickets: [
        {
          blocked_by: [],
          key: "#50",
          pr: {
            ci: "pass",
            head_sha: "aaaaaaa",
            mergeable: "conflicting",
            number: 50,
            review: "pending",
            state: "open",
            url: "https://github.com/acme/dotfiles/pull/50",
          },
          priority: "P1",
          repo: "acme/dotfiles",
          run_id: null,
          state: "started",
          title: "Duplicate PR across queue, my_pull_requests, and ticket.pr",
          tracker: "github",
          updated_at: "2026-12-31T18:00:00Z",
          url: "https://github.com/acme/dotfiles/issues/50",
          work_id: "github:acme/dotfiles/issues/50",
        },
        {
          blocked_by: [],
          key: "#80",
          pr: null,
          priority: "P1",
          repo: "acme/agent-skills",
          run_id: null,
          state: "ready",
          title: "Ready ticket",
          tracker: "github",
          updated_at: "2026-12-31T20:00:00Z",
          url: "https://github.com/acme/agent-skills/issues/80",
          work_id: "github:acme/agent-skills/issues/80",
        },
        {
          blocked_by: [],
          key: "#81",
          pr: null,
          priority: "P1",
          repo: "acme/agent-skills",
          run_id: "run-tkt-active",
          state: "ready",
          title: "Already running ticket",
          tracker: "github",
          updated_at: "2026-12-31T20:10:00Z",
          url: "https://github.com/acme/agent-skills/issues/81",
          work_id: "github:acme/agent-skills/issues/81",
        },
      ],
    });

    const live = [
      { address: "term-1", state: "running" },
      { address: "term-2", state: "running" },
      { address: "term-3", state: "running" },
    ];
    const vm = buildViewModel(state, live, NOW_MS, {}, "en");
    const model = buildLaunchTabModel(vm, "en");
    expect(model.items.map((item) => item.workId)).toEqual([
      "github:acme/dotfiles/pull/50",
      "github:acme/agent-skills/issues/80",
    ]);
    expect(launchCountOf(vm)).toBe(model.items.length);
  });

  test("renders visible Launch button and overflow menu actions without hovering", () => {
    const state = makeBaseState({
      tickets: [
        {
          blocked_by: [],
          key: "#80",
          pr: null,
          priority: "P1",
          repo: "acme/agent-skills",
          run_id: null,
          state: "ready",
          title: "Create launch tab",
          tracker: "github",
          updated_at: "2026-12-31T20:00:00Z",
          url: "https://github.com/acme/agent-skills/issues/80",
          work_id: "github:acme/agent-skills/issues/80",
        },
      ],
    });
    const events: unknown[] = [];
    const fakeCx = { stop_propagation: noop };
    const tree = renderLaunchTab(
      TEST_THEME,
      buildViewModel(state, [], NOW_MS, {}, "fr"),
      makeUi({
        locale: "fr",
        openLaunchMenuId: "launch-ticket-github:acme/agent-skills/issues/80",
      }),
      makeHandlers({
        openLaunchItem: () => events.push("launch"),
        openUrl: (url: unknown) => events.push(["open", url]),
        toggleLaunchMenu: (id: unknown) => events.push(["menu", id]),
        togglePin: (workId: unknown, pin: unknown) =>
          events.push(["pin", workId, pin]),
      }),
    );

    assertSoberPalette(tree);
    const launchBtn = findById(
      tree,
      "launch-btn-github:acme/agent-skills/issues/80",
    );
    expect(collectTexts(launchBtn)).toEqual(["Lancer"]);
    launchBtn?.onClick?.({}, fakeCx);

    const menuBtn = findById(
      tree,
      "launch-menu-btn-github:acme/agent-skills/issues/80",
    );
    expect(collectTexts(menuBtn)).toEqual(["…"]);
    const menuPopover = findById(
      tree,
      "launch-menu-popover-github:acme/agent-skills/issues/80",
    );
    menuPopover?.onOpenChange?.(false, fakeCx);

    findById(
      tree,
      "launch-menu-pin-github:acme/agent-skills/issues/80",
    )?.onClick?.({}, fakeCx);
    findById(
      tree,
      "launch-menu-open-github:acme/agent-skills/issues/80",
    )?.onClick?.({}, fakeCx);

    expect(events).toEqual([
      "launch",
      ["menu", null],
      ["menu", null],
      ["pin", "github:acme/agent-skills/issues/80", true],
      ["menu", null],
      ["open", "https://github.com/acme/agent-skills/issues/80"],
    ]);
  });

  test("renders To triage collapsed by default with Collapsible showing only 'À trier · N' (#121)", () => {
    const baseMs = Date.parse("2026-12-31T22:25:00Z");
    const threeHundredTriage = Array.from({ length: 300 }, (_entry, index) => {
      const number = 1001 + index;
      return {
        author: "alice",
        body_excerpt: `Needs triage #${number}`,
        created_at: new Date(baseMs - (299 - index) * 60_000).toISOString(),
        labels: ["ux"],
        number,
        repo: "acme/monorepo",
        title: `Unassigned issue ${number}`,
        url: `https://github.com/acme/monorepo/issues/${number}`,
        work_id: `github:acme/monorepo/issues/${number}`,
      };
    });
    const vmFr = buildViewModel(
      makeBaseState({ triage: threeHundredTriage }),
      [],
      NOW_MS,
      {},
      "fr",
    );
    const toggled: string[] = [];

    expect(DEFAULT_FOLDED_SECTIONS).toContain(LAUNCH_TRIAGE_SECTION_ID);
    const collapsedTree = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({ locale: "fr" }),
      makeHandlers({
        toggleSection: (id: unknown) => toggled.push(String(id)),
      }),
    );
    assertSoberPalette(collapsedTree);
    const collapsible = findById(collapsedTree, "launch-triage-section");
    expect(collapsible?.kind).toBe("collapsible");
    expect(collapsible?.open).toBe(false);
    expect(collectTexts(findById(collapsedTree, "sec-launch-triage"))).toEqual([
      "À trier · 300",
      "mods/workspace-chrome/chevron-right.svg",
    ]);
    expect(findById(collapsedTree, "launch-triage-search")).toBeNull();
    expect(findById(collapsedTree, "launch-triage-list")).toBeNull();
    expect(findById(collapsedTree, "launch-triage-github-link")).toBeNull();
    findById(collapsedTree, "sec-launch-triage")?.onClick?.(
      {},
      { stop_propagation: noop },
    );
    expect(toggled).toEqual([LAUNCH_TRIAGE_SECTION_ID]);
  });

  test("renders expanded To triage in order: bordered Input on t.background, max 5 newest rows with ghost buttons, and GitHub Link (#121)", () => {
    const baseMs = Date.parse("2026-12-31T22:25:00Z");
    const threeHundredTriage = Array.from({ length: 300 }, (_entry, index) => {
      const number = 1001 + index;
      return {
        author: "alice",
        body_excerpt: `Needs triage #${number}`,
        created_at: new Date(baseMs - (299 - index) * 60_000).toISOString(),
        labels: ["ux"],
        number,
        repo: "acme/monorepo",
        title: `Unassigned issue ${number}`,
        url: `https://github.com/acme/monorepo/issues/${number}`,
        work_id: `github:acme/monorepo/issues/${number}`,
      };
    });
    const vmFr = buildViewModel(
      makeBaseState({ triage: threeHundredTriage }),
      [],
      NOW_MS,
      {},
      "fr",
    );
    const expandedTree = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({
        foldedSections: new Set<string>(),
        locale: "fr",
        triageErrors: {
          "github:acme/monorepo/issues/1300": {
            level: "error",
            message: "Permission refusée",
          },
        },
      }),
      makeHandlers(),
    );
    assertSoberPalette(expandedTree);
    expect(findById(expandedTree, "launch-triage-section")?.open).toBe(true);

    const contentNode = findById(expandedTree, "launch-triage-content");
    const contentOrder = contentNode?.children.map((child) => {
      const node = unwrapNode(child);
      if (node !== null && node.id !== null) {
        return node.id;
      }
      return collectNodes(child).find((entry) => entry.id !== null)?.id ?? null;
    });
    expect(contentOrder).toEqual([
      "launch-triage-search",
      "launch-triage-list",
      "launch-triage-github-link",
    ]);

    const searchBox = findById(expandedTree, "launch-triage-search");
    expect(searchBox?.bg).toBe(TEST_THEME.background);
    expect(searchBox?.hasBorder).toBe(true);
    expect(collectNodes(searchBox).some((node) => node.kind === "input")).toBe(
      true,
    );

    const triageList = findById(expandedTree, "launch-triage-list");
    expect(triageList?.children).toHaveLength(5);
    expect(triageList?.children.map((child) => unwrapNode(child)?.id)).toEqual([
      "launch-triage-github:acme/monorepo/issues/1300",
      "launch-triage-github:acme/monorepo/issues/1299",
      "launch-triage-github:acme/monorepo/issues/1298",
      "launch-triage-github:acme/monorepo/issues/1297",
      "launch-triage-github:acme/monorepo/issues/1296",
    ]);
    expect(
      findById(
        expandedTree,
        "launch-triage-error-github:acme/monorepo/issues/1300",
      )?.textColor,
    ).toBe(TEST_THEME.blocked);

    const githubLink = findById(expandedTree, "launch-triage-github-link");
    expect([
      githubLink?.kind,
      githubLink?.href,
      collectTexts(githubLink),
    ]).toEqual([
      "link",
      "https://github.com/acme/monorepo/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee",
      ["Voir les 300 sur GitHub ↗"],
    ]);
  });

  test("renders discreet ghost Assign/Close buttons and searches all 300 triage tickets capped at 5 (#121)", () => {
    const baseMs = Date.parse("2026-12-31T22:25:00Z");
    const threeHundredTriage = Array.from({ length: 300 }, (_entry, index) => {
      const number = 1001 + index;
      return {
        author: "alice",
        body_excerpt:
          number === 1003
            ? "Ancient webhook secret rotation"
            : `Needs triage #${number}`,
        created_at: new Date(baseMs - (299 - index) * 60_000).toISOString(),
        labels: index % 3 === 0 ? ["bug"] : ["ux"],
        number,
        repo: "acme/monorepo",
        title:
          number === 1003
            ? "Legacy webhook rotation"
            : `Unassigned issue ${number}`,
        url: `https://github.com/acme/monorepo/issues/${number}`,
        work_id: `github:acme/monorepo/issues/${number}`,
      };
    });
    const vmFr = buildViewModel(
      makeBaseState({ triage: threeHundredTriage }),
      [],
      NOW_MS,
      {},
      "fr",
    );
    const triaged: unknown[] = [];
    const fakeCx = { stop_propagation: noop };

    const expandedTree = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({ foldedSections: new Set<string>(), locale: "fr" }),
      makeHandlers({
        triageIssue: (action: unknown, item: unknown) =>
          triaged.push([
            action,
            (item as { readonly work_id: string }).work_id,
          ]),
      }),
    );
    const assignBtn = findById(
      expandedTree,
      "launch-triage-assign-github:acme/monorepo/issues/1300",
    );
    const closeBtn = findById(
      expandedTree,
      "launch-triage-close-github:acme/monorepo/issues/1299",
    );
    expect([
      assignBtn?.kind,
      assignBtn?.bg,
      assignBtn?.hasBorder,
      closeBtn?.kind,
      closeBtn?.bg,
      closeBtn?.hasBorder,
    ]).toEqual(["button", null, false, "button", null, false]);
    expect(collectTexts(assignBtn)).toEqual(["M'assigner"]);
    expect(collectTexts(closeBtn)).toEqual(["Fermer"]);
    assignBtn?.onClick?.({}, fakeCx);
    closeBtn?.onClick?.({}, fakeCx);
    expect(triaged).toEqual([
      ["assign", "github:acme/monorepo/issues/1300"],
      ["close", "github:acme/monorepo/issues/1299"],
    ]);

    const searchedOldTree = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({
        foldedSections: new Set<string>(),
        locale: "fr",
        triageSearchQuery: "Legacy webhook",
      }),
      makeHandlers(),
    );
    expect(
      findById(searchedOldTree, "launch-triage-list")?.children.map(
        (child) => unwrapNode(child)?.id,
      ),
    ).toEqual(["launch-triage-github:acme/monorepo/issues/1003"]);

    const searchedBroadTree = renderLaunchTab(
      TEST_THEME,
      vmFr,
      makeUi({
        foldedSections: new Set<string>(),
        locale: "fr",
        triageSearchQuery: "bug",
      }),
      makeHandlers(),
    );
    expect(
      findById(searchedBroadTree, "launch-triage-list")?.children,
    ).toHaveLength(5);
  });

  test("launch preview drawer displays title, repo, type, mode, branch, agent choice, collapsed final prompt, Cancel and Launch <Agent>", () => {
    const initial = createLaunchDrawer(
      {
        actionKey: "fix:github:acme/dotfiles/pull/41",
        branch: "fix/zsh-path",
        kind: "fix",
        modeLabel: "Manuel",
        repo: "acme/dotfiles",
        target: {
          branch: "fix/zsh-path",
          number: 41,
          repo: "acme/dotfiles",
          title: "Update zsh path order",
        },
        template: "codex",
        title: "Update zsh path order (PR #41)",
        typeLabel: "Correction de conflit",
        workId: "github:acme/dotfiles/pull/41",
      },
      "/Users/tester/.config/herdr-cockpit/prompts/default/fix.md",
    );
    const ready = applyPromptPreviewResult(initial, {
      branch: "fix/zsh-path-rebased",
      entrySkill: null,
      prompt: "Final rendered repo prompt body.",
      sourcePath: "/Users/tester/.config/herdr-cockpit/prompts/dotfiles-fix.md",
    });

    expect(ready.promptExpanded).toBe(false);
    expect(ready.branch).toBe("fix/zsh-path-rebased");

    const collapsedTree = renderLaunchDrawer(
      TEST_THEME,
      ready,
      makeUi({ locale: "fr" }),
      makeHandlers(),
    );
    assertSoberPalette(collapsedTree);
    expect(findAttentionNodes(collapsedTree)).toHaveLength(0);

    const texts = collectTexts(collapsedTree);
    expect(texts).toContain("Update zsh path order (PR #41)");
    expect(texts).toContain("dotfiles · Correction de conflit · Manuel");
    expect(texts).toContain("Branche");
    expect(texts).toContain("fix/zsh-path-rebased");
    expect(texts).toContain("Annuler");
    expect(texts).toContain("Lancer Codex");
    expect(texts).not.toContain("Final rendered repo prompt body.");

    const expandedTree = renderLaunchDrawer(
      TEST_THEME,
      { ...ready, promptExpanded: true },
      makeUi({ locale: "fr" }),
      makeHandlers(),
    );
    expect(collectTexts(expandedTree)).toContain(
      "Final rendered repo prompt body.",
    );
  });
});

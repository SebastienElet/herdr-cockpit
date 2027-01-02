import { describe, expect, mock, test } from "bun:test";
import { checkKey } from "../../src/overrides/store.ts";
import { parseConfig } from "../../src/config.ts";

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

const { applyOptimisticConfig, buildViewModel } =
  await import("../../mods/cockpit/model.js");
const { buildFeedbackViewModel, feedbackTargetsForDraft } =
  await import("../../mods/cockpit/feedback-model.js");
const { renderLaunchTab } = await import("../../mods/cockpit/views-launch.js");
const { buildSettingsModel, renderSettingsView } =
  await import("../../mods/cockpit/views-settings.js");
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

function findById(tree: unknown, id: string): ReadonlyFakeNode | null {
  return walkNodes(tree).find((node) => node.id === id) ?? null;
}

function nodeText(node: ReadonlyFakeNode | null): string {
  if (node === null) {
    return "";
  }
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

function fakeCx(): Readonly<{
  notify: () => void;
  stop_propagation: () => void;
}> {
  return {
    notify: (): void => undefined,
    stop_propagation: (): void => undefined,
  };
}

function clickNode(tree: unknown, id: string): boolean {
  const node = findById(tree, id);
  if (node?.onClick === null || node?.onClick === undefined) {
    return false;
  }
  node.onClick({}, fakeCx());
  return true;
}

function makeState(overrides: ReadonlyDict = {}): ReadonlyDict {
  return {
    capacity: {
      active: 3,
      max_active: 10,
      repos: {
        "acme/private-gh": {
          active: 2,
          auto_merge: true,
          auto_rebase: false,
          auto_review: true,
          auto_tickets: true,
          forge: "github",
          max_active: 4,
          public: false,
          trusted: true,
        },
        "acme/public-gh": {
          active: 1,
          auto_merge: false,
          auto_rebase: true,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 2,
          public: true,
          trusted: true,
        },
        "acme/untrusted-gh": {
          active: 0,
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: true,
          forge: "github",
          max_active: 1,
          public: false,
          trusted: false,
        },
        "acme/work-bb": {
          active: 0,
          auto_merge: false,
          auto_rebase: true,
          auto_review: true,
          auto_tickets: false,
          forge: "bitbucket",
          max_active: 3,
          public: false,
          trusted: true,
        },
      },
    },
    errors: [],
    feedback: {
      candidates: [],
      cockpit_version: "0.3.2",
      harness_fingerprint: "sha256:abcdef123456",
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: "SebastienElet/dotfiles",
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [
      {
        kind: "ticket",
        launchable: true,
        pinned: false,
        rank: 1,
        repo: "acme/private-gh",
        title: "Ship settings view",
        wait: null,
        wait_reason: null,
        work_id: "github:acme/private-gh/issues/79",
      },
    ],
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

function makeVm(
  overrides: ReadonlyDict = {},
  locale: "en" | "fr" = "en",
): ReadonlyDict {
  const vm = buildViewModel(makeState(overrides), [], NOW_MS, {}, locale);
  if (!vm) {
    throw new Error("expected view model");
  }
  return vm;
}

function makeCockpitView(
  locale: "en" | "fr",
  activeTab: string,
  state: ReadonlyDict,
): InstanceType<typeof Cockpit> {
  const view = new Cockpit();
  view.locale = locale;
  view.busyConfig = null;
  view.refreshing = false;
  view.width = 420;
  view.nav = { activeTab, secondaryView: null };
  view.parsed = { error: null, kind: "ready", state };
  return view;
}

describe("cockpit Settings secondary view (#79)", () => {
  test("footer gear icon opens Settings and '‹ Cockpit' returns to the previous tab", () => {
    const view = makeCockpitView("fr", "launch", makeState());
    const vm = makeVm({}, "fr");
    const footerBefore = view.renderFooter(TEST_THEME, vm, NOW_MS);
    const gearBtn = findById(footerBefore, "footer-secondary-settings");
    expect(gearBtn).not.toBeNull();
    expect(gearBtn?.tooltip).toBe("Réglages du cockpit");

    expect(clickNode(footerBefore, "footer-secondary-settings")).toBe(true);
    expect(view.nav).toEqual({
      activeTab: "launch",
      secondaryView: "settings",
    });

    let backClicked = false;
    const settingsTree = renderSettingsView(
      TEST_THEME,
      vm,
      { busyConfig: null, locale: "fr" },
      {
        closeSecondary: (): void => {
          backClicked = true;
          view.nav = { activeTab: view.nav.activeTab, secondaryView: null };
        },
        setConfig: noop,
      },
    );
    expect(nodeText(findById(settingsTree, "secondary-back"))).toBe(
      "‹ Cockpit",
    );
    expect(clickNode(settingsTree, "secondary-back")).toBe(true);
    expect(backClicked).toBe(true);
    expect(view.nav).toEqual({ activeTab: "launch", secondaryView: null });

    const footerWithCap = view.renderFooter(TEST_THEME, vm, NOW_MS);
    expect(clickNode(footerWithCap, "footer-capacity")).toBe(true);
    expect(view.nav).toEqual({
      activeTab: "launch",
      secondaryView: "settings",
    });
  });

  test("General section adjusts global capacity (− 3/10 +) and toggles Automation", () => {
    const calls: { key: string; value: unknown }[] = [];
    const vm = makeVm({}, "fr");
    const tree = renderSettingsView(
      TEST_THEME,
      vm,
      { busyConfig: null, locale: "fr" },
      {
        closeSecondary: noop,
        setConfig: (key: string, value: unknown): void => {
          calls.push({ key, value });
        },
      },
    );

    expect(nodeText(findById(tree, "sec-settings-general"))).toBe("Général");
    expect(nodeText(findById(tree, "settings-global-capacity"))).toContain(
      "Capacité globale",
    );
    expect(nodeText(findById(tree, "settings-cap-global-value"))).toBe("3/10");
    expect(nodeText(findById(tree, "settings-automation"))).toContain(
      "Automatisation",
    );
    expect(nodeText(findById(tree, "settings-toggle-pause"))).toBe("Auto");

    expect(clickNode(tree, "settings-cap-global-dec")).toBe(true);
    expect(clickNode(tree, "settings-cap-global-inc")).toBe(true);
    expect(clickNode(tree, "settings-toggle-pause")).toBe(true);
    expect(calls).toEqual([
      { key: "max_active", value: 9 },
      { key: "max_active", value: 11 },
      { key: "paused", value: true },
    ]);

    const zeroCapVm = makeVm({
      capacity: { active: 0, max_active: 0, repos: {} },
      paused: true,
    });
    const zeroTree = renderSettingsView(
      TEST_THEME,
      zeroCapVm,
      { busyConfig: null, locale: "en" },
      { closeSecondary: noop, setConfig: noop },
    );
    expect(clickNode(zeroTree, "settings-cap-global-dec")).toBe(false);
    expect(nodeText(findById(zeroTree, "settings-toggle-pause"))).toBe(
      "Paused",
    );
  });

  test("Repositories section renders per-repo capacity and 4 grey toggles for a private trusted GitHub repo", () => {
    const calls: { key: string; value: unknown }[] = [];
    const tree = renderSettingsView(
      TEST_THEME,
      makeVm({}, "fr"),
      { busyConfig: null, locale: "fr" },
      {
        closeSecondary: noop,
        setConfig: (key: string, value: unknown): void => {
          calls.push({ key, value });
        },
      },
    );

    expect(nodeText(findById(tree, "sec-settings-repos"))).toContain("Dépôts");
    expect(nodeText(findById(tree, "settings-cap-acme/private-gh-value"))).toBe(
      "2/4",
    );
    expect(
      nodeText(findById(tree, "settings-auto-tickets-acme/private-gh")),
    ).toBe("Tickets ON");
    expect(
      nodeText(findById(tree, "settings-auto-review-acme/private-gh")),
    ).toBe("Revues ON");
    expect(
      nodeText(findById(tree, "settings-auto-rebase-acme/private-gh")),
    ).toBe("Rebase auto OFF");
    expect(
      nodeText(findById(tree, "settings-auto-merge-acme/private-gh")),
    ).toBe("Merge auto ON");

    for (const id of [
      "settings-cap-acme/private-gh-dec",
      "settings-cap-acme/private-gh-inc",
      "settings-auto-tickets-acme/private-gh",
      "settings-auto-review-acme/private-gh",
      "settings-auto-rebase-acme/private-gh",
      "settings-auto-merge-acme/private-gh",
    ]) {
      expect(clickNode(tree, id)).toBe(true);
    }

    expect(calls).toEqual([
      { key: "repo.acme/private-gh.max_active", value: 3 },
      { key: "repo.acme/private-gh.max_active", value: 5 },
      { key: "repo.acme/private-gh.auto_tickets", value: false },
      { key: "repo.acme/private-gh.auto_review", value: false },
      { key: "repo.acme/private-gh.auto_rebase", value: true },
      { key: "repo.acme/private-gh.auto_merge", value: false },
    ]);
  });

  test("Repositories section enforces engine restrictions on public, untrusted, and Bitbucket repos", () => {
    const calls: { key: string; value: unknown }[] = [];
    const tree = renderSettingsView(
      TEST_THEME,
      makeVm({}, "fr"),
      { busyConfig: null, locale: "fr" },
      {
        closeSecondary: noop,
        setConfig: (key: string, value: unknown): void => {
          calls.push({ key, value });
        },
      },
    );

    expect(clickNode(tree, "settings-auto-review-acme/public-gh")).toBe(false);
    expect(findById(tree, "settings-auto-review-acme/public-gh")?.tooltip).toBe(
      "Revues auto verrouillées sur les dépôts publics",
    );
    expect(clickNode(tree, "settings-auto-rebase-acme/public-gh")).toBe(true);
    expect(clickNode(tree, "settings-auto-merge-acme/public-gh")).toBe(true);

    expect(clickNode(tree, "settings-auto-review-acme/untrusted-gh")).toBe(
      false,
    );
    expect(
      findById(tree, "settings-auto-review-acme/untrusted-gh")?.tooltip,
    ).toBe("Revues auto verrouillées sur les dépôts non fiables");
    expect(clickNode(tree, "settings-auto-rebase-acme/untrusted-gh")).toBe(
      false,
    );
    expect(
      findById(tree, "settings-auto-rebase-acme/untrusted-gh")?.tooltip,
    ).toBe("Rebase auto verrouillé sur les dépôts non fiables");
    expect(clickNode(tree, "settings-auto-tickets-acme/untrusted-gh")).toBe(
      true,
    );
    expect(clickNode(tree, "settings-auto-merge-acme/untrusted-gh")).toBe(true);

    expect(clickNode(tree, "settings-auto-merge-acme/work-bb")).toBe(false);
    expect(findById(tree, "settings-auto-merge-acme/work-bb")?.tooltip).toBe(
      "Merge auto indisponible sur Bitbucket",
    );
    expect(clickNode(tree, "settings-auto-review-acme/work-bb")).toBe(true);
    expect(clickNode(tree, "settings-auto-rebase-acme/work-bb")).toBe(true);

    expect(calls).toEqual([
      { key: "repo.acme/public-gh.auto_rebase", value: false },
      { key: "repo.acme/public-gh.auto_merge", value: true },
      { key: "repo.acme/untrusted-gh.auto_tickets", value: false },
      { key: "repo.acme/untrusted-gh.auto_merge", value: true },
      { key: "repo.acme/work-bb.auto_review", value: false },
      { key: "repo.acme/work-bb.auto_rebase", value: false },
    ]);
  });

  test("UI toggle lock matrix matches src/overrides/store.ts checkKey rules 1:1", () => {
    const parsed = parseConfig(`
max_active = 10
paused = false

[repos."acme/private-gh"]
checkout = "/tmp/private-gh"
forge = "github"
tracker = "github"
public = false
trusted = true

[repos."acme/public-gh"]
checkout = "/tmp/public-gh"
forge = "github"
tracker = "github"
public = true
trusted = true

[repos."acme/untrusted-gh"]
checkout = "/tmp/untrusted-gh"
forge = "github"
tracker = "github"
public = false
trusted = false

[repos."acme/work-bb"]
checkout = "/tmp/work-bb"
forge = "bitbucket"
tracker = "github"
public = false
trusted = true
`);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    const model = buildSettingsModel(makeVm({}, "en"), {
      busyConfig: null,
      locale: "en",
    });

    for (const repoEntry of model.repos) {
      for (const toggle of repoEntry.toggles) {
        const keyCheck = checkKey(parsed.config, toggle.configKey);
        expect(keyCheck.ok).toBe(true);
        if (keyCheck.ok) {
          const canEnableInEngine = keyCheck.schema.safeParse(true).success;
          expect(!toggle.locked).toBe(canEnableInEngine);
        }
      }
    }
  });

  test("applyOptimisticConfig mirrors engine restrictions for auto_review, auto_rebase, and auto_merge", () => {
    const state = makeState();

    const merged = applyOptimisticConfig(state, {
      key: "repo.acme/public-gh.auto_merge",
      value: true,
    });
    const mergedCapacity = (merged?.capacity ?? null) as Readonly<{
      repos: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    }> | null;
    expect(mergedCapacity?.repos["acme/public-gh"]?.auto_merge).toBe(true);

    expect(
      applyOptimisticConfig(state, {
        key: "repo.acme/public-gh.auto_review",
        value: true,
      }),
    ).toBe(state);
    expect(
      applyOptimisticConfig(state, {
        key: "repo.acme/untrusted-gh.auto_review",
        value: true,
      }),
    ).toBe(state);
    expect(
      applyOptimisticConfig(state, {
        key: "repo.acme/untrusted-gh.auto_rebase",
        value: true,
      }),
    ).toBe(state);
    expect(
      applyOptimisticConfig(state, {
        key: "repo.acme/work-bb.auto_merge",
        value: true,
      }),
    ).toBe(state);
    expect(
      applyOptimisticConfig(state, {
        key: "max_active",
        value: -1,
      }),
    ).toBe(state);
  });

  test("Feedback section displays exact cockpit_repo and harness_repo used by #66 reporting", () => {
    const state = makeState({
      feedback: {
        candidates: [],
        cockpit_version: "0.3.2",
        harness_fingerprint: null,
        targets: {
          cockpit_repo: "SebastienElet/herdr-cockpit",
          harness_repo: "SebastienElet/dotfiles",
        },
      },
    });
    const vm = makeVm(state, "fr");
    const feedbackVm = buildFeedbackViewModel(state);
    const draftTargets = feedbackTargetsForDraft(
      {
        cockpitVersion: "0.3.2",
        count: 1,
        fingerprint: "0123456789abcdef",
        harnessFingerprint: null,
        initialTitle: "Test feedback",
        key: "int:0123456789abcdef",
        motif: "intervention_recurring",
        reason: null,
        repo: null,
        runId: null,
        suggestedTarget: "cockpit",
        target: "cockpit",
        workId: null,
      },
      feedbackVm,
      state,
    );
    const cockpitTarget = draftTargets.find(
      (target) => target.id === "cockpit",
    );
    const harnessTarget = draftTargets.find(
      (target) => target.id === "harness",
    );

    const tree = renderSettingsView(
      TEST_THEME,
      vm,
      { busyConfig: null, locale: "fr" },
      { closeSecondary: noop, setConfig: noop },
    );

    expect(nodeText(findById(tree, "sec-settings-feedback"))).toBe("Retours");
    expect(nodeText(findById(tree, "settings-feedback-cockpit"))).toContain(
      "Dépôt du cockpit",
    );
    expect(nodeText(findById(tree, "settings-feedback-cockpit-value"))).toBe(
      cockpitTarget?.repo ?? "",
    );
    expect(nodeText(findById(tree, "settings-feedback-harness"))).toContain(
      "Dépôt du harnais",
    );
    expect(nodeText(findById(tree, "settings-feedback-harness-value"))).toBe(
      harnessTarget?.repo ?? "",
    );

    const unconfiguredVm = makeVm({ feedback: undefined }, "en");
    const unconfiguredTree = renderSettingsView(
      TEST_THEME,
      unconfiguredVm,
      { busyConfig: null, locale: "en" },
      { closeSecondary: noop, setConfig: noop },
    );
    expect(
      nodeText(findById(unconfiguredTree, "settings-feedback-cockpit-value")),
    ).toBe("SebastienElet/herdr-cockpit");
    expect(
      nodeText(findById(unconfiguredTree, "settings-feedback-harness-value")),
    ).toBe("Not configured");
  });

  test("To launch tab no longer displays global capacity counter or moved settings", () => {
    const vm = makeVm({}, "fr");
    const launchTree = renderLaunchTab(
      TEST_THEME,
      vm,
      {
        busyAction: null,
        busyConfig: null,
        drawer: null,
        foldedSections: new Set(),
        hoveredRow: null,
        locale: "fr",
        nowMs: NOW_MS,
        openLaunchMenuId: null,
      },
      {
        openLaunchItem: noop,
        openUrl: noop,
        setHoveredRow: noop,
        toggleLaunchMenu: noop,
        togglePin: noop,
        toggleSection: noop,
        triageIssue: noop,
      },
    );

    expect(findById(launchTree, "sec-cap")).toBeNull();
    expect(findById(launchTree, "cap-mac-dec")).toBeNull();
    expect(findById(launchTree, "cap-mac-inc")).toBeNull();
    expect(findById(launchTree, "cap-repo-acme/private-gh")).toBeNull();
    expect(findById(launchTree, "auto-tkt-acme/private-gh")).toBeNull();
    expect(findById(launchTree, "auto-rev-acme/private-gh")).toBeNull();
    expect(findById(launchTree, "auto-merge-acme/private-gh")).toBeNull();
    expect(nodeText(unwrapNode(launchTree))).not.toContain("3/10");
    expect(findById(launchTree, "launch-items-list")).not.toBeNull();
    expect(
      findById(launchTree, "launch-ticket-github:acme/private-gh/issues/79"),
    ).not.toBeNull();
  });

  test("pending config disables all settings controls and marks the pending toggle with ellipsis", () => {
    const model = buildSettingsModel(makeVm({}, "en"), {
      busyConfig: "cfg:repo.acme/private-gh.auto_rebase",
      locale: "en",
    });
    const privateRepo = model.repos.find(
      (entry) => entry.repo === "acme/private-gh",
    );
    expect(privateRepo).toBeDefined();
    const rebaseToggle = privateRepo?.toggles.find(
      (toggle) => toggle.field === "auto_rebase",
    );
    expect(rebaseToggle?.pending).toBe(true);
    expect(rebaseToggle?.disabled).toBe(true);
    expect(rebaseToggle?.label).toBe("Auto-rebase OFF…");

    const tree = renderSettingsView(
      TEST_THEME,
      makeVm({}, "en"),
      {
        busyConfig: "cfg:repo.acme/private-gh.auto_rebase",
        locale: "en",
      },
      { closeSecondary: noop, setConfig: noop },
    );
    expect(clickNode(tree, "settings-cap-global-inc")).toBe(false);
    expect(clickNode(tree, "settings-toggle-pause")).toBe(false);
    expect(clickNode(tree, "settings-auto-tickets-acme/private-gh")).toBe(
      false,
    );
  });

  test("Feedback section in Settings offers Manual (default) and Automatic mode toggle and optimistic config updates (#122)", () => {
    const calls: { key: string; value: unknown }[] = [];
    const defaultTree = renderSettingsView(
      TEST_THEME,
      makeVm({}, "fr"),
      { busyConfig: null, locale: "fr" },
      {
        closeSecondary: noop,
        setConfig: (key: string, value: unknown): void => {
          calls.push({ key, value });
        },
      },
    );

    expect(nodeText(findById(defaultTree, "settings-feedback-mode"))).toContain(
      "Manuel",
    );
    expect(nodeText(findById(defaultTree, "settings-feedback-mode"))).toContain(
      "Automatique",
    );
    expect(clickNode(defaultTree, "settings-feedback-mode-manual")).toBe(false);
    expect(clickNode(defaultTree, "settings-feedback-mode-auto")).toBe(true);
    expect(calls).toEqual([{ key: "feedback.mode", value: "auto" }]);

    const optimisticAuto = applyOptimisticConfig(makeState(), {
      key: "feedback.mode",
      value: "auto",
    });
    const optimisticHarness = applyOptimisticConfig(optimisticAuto, {
      key: "feedback.harness_repo",
      value: "acme/harness",
    });
    const optimisticFeedback = (optimisticHarness?.feedback ??
      null) as ReadonlyDict | null;
    expect(optimisticFeedback?.mode).toBe("auto");
    expect(
      (optimisticFeedback?.targets as ReadonlyDict | undefined)?.harness_repo,
    ).toBe("acme/harness");

    const autoCalls: { key: string; value: unknown }[] = [];
    const autoTree = renderSettingsView(
      TEST_THEME,
      makeVm(optimisticHarness ?? {}, "en"),
      { busyConfig: null, locale: "en" },
      {
        closeSecondary: noop,
        setConfig: (key: string, value: unknown): void => {
          autoCalls.push({ key, value });
        },
      },
    );
    expect(clickNode(autoTree, "settings-feedback-mode-auto")).toBe(false);
    expect(clickNode(autoTree, "settings-feedback-mode-manual")).toBe(true);
    expect(autoCalls).toEqual([{ key: "feedback.mode", value: "manual" }]);
  });
});

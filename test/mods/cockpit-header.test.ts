import {
  COMPACT_HEADER_WIDTH,
  SECONDARY_VIEW_IDS,
  availableSecondaryViews,
  buildHeaderModel,
  closeSecondaryView,
  createNavigationState,
  isSecondaryViewRegistered,
  openSecondaryView,
  resolveActiveView,
  selectTab,
  stepTab,
  toggleSecondaryView,
} from "../../mods/cockpit/navigation.js";
import { SOURCE_ICONS, buildViewModel } from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { msg } from "../../mods/cockpit/i18n.js";

const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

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

function makeVm(
  overrides: Readonly<Record<string, unknown>> = {},
  locale: "en" | "fr" = "en",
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

describe("cockpit header redesign and secondary view navigation (#78)", () => {
  test("initializes tab navigation cleanly, defaults to yours, and redirects legacy tab IDs", () => {
    expect(createNavigationState()).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(createNavigationState("tickets")).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });
    expect(createNavigationState("arbitrer")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });
    expect(createNavigationState("unknown-tab")).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });

    const stepped = stepTab(createNavigationState("yours"), 1);
    expect(stepped).toEqual({ activeTab: "launch", secondaryView: null });

    const wrappedBack = stepTab(createNavigationState("yours"), -1);
    expect(wrappedBack).toEqual({ activeTab: "launch", secondaryView: null });

    const invalidSelected = selectTab(stepped, "does-not-exist");
    expect(invalidSelected).toBe(stepped);
  });

  test("registers secondary views fail-closed so no dead links can be opened or exposed", () => {
    expect(SECONDARY_VIEW_IDS).toEqual(["history", "settings"]);
    expect(availableSecondaryViews({})).toEqual([]);
    expect(
      availableSecondaryViews({
        history: null,
        settings: undefined,
        unknown: () => null,
      }),
    ).toEqual([]);
    expect(isSecondaryViewRegistered("history", {})).toBe(false);
    expect(isSecondaryViewRegistered("settings", {})).toBe(false);

    const nav = createNavigationState("tickets");
    expect(openSecondaryView(nav, "settings", {})).toBe(nav);
    expect(toggleSecondaryView(nav, "history", {})).toBe(nav);

    const renderHistory = (): string => "history-view";
    const renderSettings = (): string => "settings-view";
    expect(availableSecondaryViews({ settings: renderSettings })).toEqual([
      "settings",
    ]);
    expect(
      availableSecondaryViews({
        history: renderHistory,
        settings: renderSettings,
      }),
    ).toEqual(["history", "settings"]);
  });

  test("opens, toggles, switches, and closes registered secondary views while preserving the previous tab", () => {
    const renderHistory = (): string => "history-view";
    const renderSettings = (): string => "settings-view";
    const registry = { history: renderHistory, settings: renderSettings };

    const start = createNavigationState("yours");
    const inSettings = openSecondaryView(start, "settings", registry);
    expect(inSettings).toEqual({
      activeTab: "yours",
      secondaryView: "settings",
    });

    const inHistory = toggleSecondaryView(inSettings, "history", registry);
    expect(inHistory).toEqual({
      activeTab: "yours",
      secondaryView: "history",
    });

    const toggledOff = toggleSecondaryView(inHistory, "history", registry);
    expect(toggledOff).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });

    const closed = closeSecondaryView(inSettings);
    expect(closed).toEqual({
      activeTab: "yours",
      secondaryView: null,
    });

    const switchedToTab = selectTab(inSettings, "prs");
    expect(switchedToTab).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });

    const steppedFromSecondary = stepTab(inSettings, 1);
    expect(steppedFromSecondary).toEqual({
      activeTab: "launch",
      secondaryView: null,
    });
  });

  test("dispatches active tab or secondary view renderer cleanly for current and redirected tabs", () => {
    const renderYours = (): string => "yours";
    const renderLaunch = (): string => "launch";
    const renderSettings = (): string => "settings";
    const tabRenderers = {
      launch: renderLaunch,
      yours: renderYours,
    };

    for (const [tabId, expectedId, expected] of [
      ["yours", "yours", renderYours],
      ["launch", "launch", renderLaunch],
      ["arbitrer", "yours", renderYours],
      ["file", "launch", renderLaunch],
      ["tickets", "launch", renderLaunch],
      ["prs", "launch", renderLaunch],
    ] as const) {
      const resolved = resolveActiveView(createNavigationState(tabId), {
        secondaryViews: {},
        tabRenderers,
      });
      expect(resolved).toEqual({
        id: expectedId,
        kind: "tab",
        render: expected,
      });
    }

    const secondaryNav = openSecondaryView(
      createNavigationState("launch"),
      "settings",
      { settings: renderSettings },
    );
    expect(
      resolveActiveView(secondaryNav, {
        secondaryViews: { settings: renderSettings },
        tabRenderers,
      }),
    ).toEqual({ id: "settings", kind: "secondary", render: renderSettings });

    expect(
      resolveActiveView(secondaryNav, {
        secondaryViews: {},
        tabRenderers,
      }),
    ).toEqual({ id: "launch", kind: "tab", render: renderLaunch });
  });

  test("builds header model with Cockpit, global capacity, Auto toggle, sober palette, and no dead links", () => {
    const vm = makeVm({
      capacity: { active: 3, max_active: 10, repos: {} },
      paused: false,
    });

    const model = buildHeaderModel({
      activeSecondary: null,
      busyConfig: null,
      canClose: true,
      locale: "en",
      refreshing: false,
      registeredViews: {},
      vm,
      width: 420,
    });

    expect(model.title).toBe("Cockpit");
    expect(model.compact).toBe(false);
    expect(model.capacity).toEqual({
      active: 3,
      atCap: false,
      clickable: false,
      label: "3/10",
      maxActive: 10,
      tone: "muted",
      tooltip: "Active agents on this Mac (3/10)",
    });
    expect(model.auto).toEqual({
      busy: false,
      dotTone: "muted",
      label: "Auto",
      nextPaused: true,
      paused: false,
      pending: false,
      state: "active",
      tone: "muted",
      tooltip: "Auto active — click to pause",
    });
    expect(model.secondaryActions).toEqual([]);
    expect(model.showClose).toBe(true);
  });

  test("uses sober grey for Auto states and vivid blocked token only when global capacity is reached", () => {
    const atCapVm = makeVm({
      capacity: { active: 10, max_active: 10, repos: {} },
      paused: true,
    });
    const atCapModel = buildHeaderModel({
      locale: "fr",
      registeredViews: {},
      vm: atCapVm,
      width: 420,
    });

    expect(atCapModel.capacity?.atCap).toBe(true);
    expect(atCapModel.capacity?.label).toBe("10/10");
    expect(atCapModel.capacity?.tone).toBe("blocked");
    expect(atCapModel.auto).toEqual({
      busy: false,
      dotTone: "dim",
      label: "Pause",
      nextPaused: false,
      paused: true,
      pending: false,
      state: "paused",
      tone: "dim",
      tooltip: "Auto en pause — cliquer pour activer",
    });

    const pausingModel = buildHeaderModel({
      busyConfig: "cfg:paused",
      locale: "fr",
      registeredViews: {},
      vm: makeVm({ paused: true }, "fr"),
      width: 420,
    });
    expect(pausingModel.auto?.state).toBe("pausing");
    expect(pausingModel.auto?.label).toBe("Pause…");
    expect(pausingModel.auto?.busy).toBe(true);
    expect(pausingModel.auto?.tone).toBe("muted");
    expect(pausingModel.auto?.dotTone).toBe("muted");

    const startingModel = buildHeaderModel({
      busyConfig: "cfg:paused",
      locale: "en",
      registeredViews: {},
      vm: makeVm({ paused: false }, "en"),
      width: 420,
    });
    expect(startingModel.auto?.state).toBe("starting");
    expect(startingModel.auto?.label).toBe("Auto…");
    expect(startingModel.auto?.tone).toBe("muted");
    expect(startingModel.auto?.dotTone).toBe("muted");
  });

  test("exposes History link and Settings gear only when their secondary views exist and highlights the active one", () => {
    const vm = makeVm({}, "fr");
    const renderHistory = (): null => null;
    const renderSettings = (): null => null;

    const bothModel = buildHeaderModel({
      activeSecondary: "history",
      locale: "fr",
      registeredViews: {
        history: renderHistory,
        settings: renderSettings,
      },
      vm,
      width: 420,
    });

    expect(bothModel.capacity?.clickable).toBe(true);
    expect(bothModel.secondaryActions).toEqual([
      {
        active: true,
        id: "history",
        kind: "link",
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

    const missingVmModel = buildHeaderModel({
      activeSecondary: "history",
      locale: "en",
      registeredViews: {
        history: renderHistory,
        settings: renderSettings,
      },
      vm: null,
      width: 420,
    });
    expect(missingVmModel.capacity).toBeNull();
    expect(missingVmModel.auto).toBeNull();
    expect(missingVmModel.secondaryActions).toEqual([]);
  });

  test("switches to compact spacing below minimum panel width while keeping core header elements intact", () => {
    const vm = makeVm({
      capacity: { active: 3, max_active: 10, repos: {} },
      paused: false,
    });

    const narrow = buildHeaderModel({
      locale: "fr",
      registeredViews: { history: () => null, settings: () => null },
      vm,
      width: COMPACT_HEADER_WIDTH - 40,
    });
    expect(narrow.compact).toBe(true);
    expect(narrow.title).toBe("Cockpit");
    expect(narrow.capacity?.label).toBe("3/10");
    expect(narrow.auto?.label).toBe("Auto");
    expect(narrow.secondaryActions.map((action) => action.id)).toEqual([
      "history",
      "settings",
    ]);

    const wide = buildHeaderModel({
      locale: "fr",
      registeredViews: { history: () => null, settings: () => null },
      vm,
      width: COMPACT_HEADER_WIDTH,
    });
    expect(wide.compact).toBe(false);
  });

  test("provides localized header/navigation strings in en and fr and registers settings icon", () => {
    expect(msg("en", "header.history")).toBe("History");
    expect(msg("fr", "header.history")).toBe("Historique");
    expect(msg("en", "header.settings")).toBe("Settings");
    expect(msg("fr", "header.settings")).toBe("Réglages");
    expect(msg("en", "nav.backToCockpit")).toBe("‹ Cockpit");
    expect(msg("fr", "nav.backToCockpit")).toBe("‹ Cockpit");
    expect(SOURCE_ICONS.settings).toBe("mods/cockpit/icons/settings.svg");
  });
});

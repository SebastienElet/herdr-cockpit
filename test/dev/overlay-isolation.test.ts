import { describe, expect, mock, test } from "bun:test";

type ReadonlyDict = Readonly<Record<string, unknown>>;

const noop = (): null => null;

const mockOpenOverlayCalls: {
  readonly mod?: string;
  readonly props?: ReadonlyDict;
}[] = [];
let mockPropsValue: ReadonlyDict = {};
let mockSharedValues: ReadonlyDict = {};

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

class FakeView {
  public handle = { focus: noop };
}

await mock.module("gpui-kit", () => ({
  View: FakeView,
  div: (): ReadonlyDict => ({}),
  svg: (): ReadonlyDict => ({}),
}));

await mock.module("gpui-base", () => ({
  Button: { new: (): ReadonlyDict => ({}) },
  Collapsible: { new: (): ReadonlyDict => ({}) },
  Input: { new: (): ReadonlyDict => ({}) },
  InputState: { new: makeFakeInputState },
  Link: { new: (): ReadonlyDict => ({}) },
  Popover: { new: (): ReadonlyDict => ({}) },
  ScrollHandle: { new: (): ReadonlyDict => ({}) },
  Textarea: { new: (): ReadonlyDict => ({}) },
  TextareaState: { new: makeFakeInputState },
  h_flex: (): ReadonlyDict => ({}),
  v_flex: (): ReadonlyDict => ({}),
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
  openOverlay: (spec: unknown): void => {
    mockOpenOverlayCalls.push(
      spec as { readonly mod?: string; readonly props?: ReadonlyDict },
    );
  },
  props: (): ReadonlyDict => mockPropsValue,
  readTextFile: (): Promise<null> => Promise.resolve(null),
  run: noop,
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (key: string): unknown => mockSharedValues[key],
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => ({}),
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { quickLaunchOverlaySpec } =
  await import("../../mods/cockpit/quick-launch-model.js");
const { default: Cockpit } = await import("../../mods/cockpit/main.js");

const ISOLATED_STATE_DIR = "/tmp/hc-dev-abc/state/herdr-cockpit";

function createMountedCockpit(
  initialProps: ReadonlyDict,
  sharedValues: ReadonlyDict = {},
): InstanceType<typeof Cockpit> {
  mockPropsValue = initialProps;
  mockSharedValues = sharedValues;
  const view = new Cockpit();
  view.init(initialProps, {
    focus_handle: (): ReadonlyDict => ({ focus: noop }),
    notify: noop,
    spawn: noop,
  });
  return view;
}

describe("isolated stateDir propagation in dynamically opened cockpit instances", () => {
  test("quickLaunchOverlaySpec includes stateDir when provided for local and remote targets", () => {
    const localSpec = quickLaunchOverlaySpec(
      {
        folder: "/Users/tester/Code/alpha",
        name: "alpha",
        repo: "org/alpha",
        spaceId: "sp-alpha",
      },
      { stateDir: `${ISOLATED_STATE_DIR}/` },
    );
    expect(localSpec.props).toEqual({
      folder: "/Users/tester/Code/alpha",
      mode: "quick-launch",
      name: "alpha",
      repo: "org/alpha",
      spaceId: "sp-alpha",
      stateDir: ISOLATED_STATE_DIR,
    });

    const remoteSpec = quickLaunchOverlaySpec(
      {
        folder: "/Users/tester/.dotfiles",
        machine: "devbox",
        name: "dotfiles",
        spaceId: "devbox/sp-dotfiles",
      },
      { stateDir: ISOLATED_STATE_DIR },
    );
    expect(remoteSpec.props).toEqual({
      mode: "quick-launch",
      stateDir: ISOLATED_STATE_DIR,
    });

    const defaultSpec = quickLaunchOverlaySpec({ name: "alpha" });
    expect(defaultSpec.props).toEqual({
      mode: "quick-launch",
      name: "alpha",
    });
  });

  test("openQuickLaunch and openSidebarPreview propagate isolated stateDir from layout props", () => {
    mockOpenOverlayCalls.length = 0;

    const mainView = createMountedCockpit({
      stateDir: `${ISOLATED_STATE_DIR}/`,
    });
    expect(mainView.stateDir).toBe(ISOLATED_STATE_DIR);
    expect(mainView.stateFile).toBe(`${ISOLATED_STATE_DIR}/state.json`);

    mainView.openQuickLaunch({
      folder: "/Users/tester/Code/alpha",
      name: "alpha",
      repo: "org/alpha",
      spaceId: "sp-alpha",
    });
    mainView.openSidebarPreview();

    expect(mockOpenOverlayCalls).toHaveLength(2);
    const [qlSpec, sidebarSpec] = mockOpenOverlayCalls;
    expect(qlSpec?.props?.stateDir).toBe(ISOLATED_STATE_DIR);
    expect(sidebarSpec?.props).toEqual({
      mode: "sidebar",
      preview: true,
      stateDir: ISOLATED_STATE_DIR,
    });

    const overlayView = createMountedCockpit(qlSpec?.props ?? {});
    expect(overlayView.stateFile).toBe(`${ISOLATED_STATE_DIR}/state.json`);
  });

  test("falls back to shared cockpit.stateDir for palette-opened instances without layout props", () => {
    mockOpenOverlayCalls.length = 0;

    const paletteView = createMountedCockpit(
      {},
      { "cockpit.stateDir": `${ISOLATED_STATE_DIR}/` },
    );
    expect(paletteView.stateDir).toBe(ISOLATED_STATE_DIR);
    expect(paletteView.stateFile).toBe(`${ISOLATED_STATE_DIR}/state.json`);

    paletteView.openQuickLaunch();
    paletteView.openSidebarPreview();
    expect(mockOpenOverlayCalls[0]?.props).toEqual({
      mode: "quick-launch",
      stateDir: ISOLATED_STATE_DIR,
    });
    expect(mockOpenOverlayCalls[1]?.props).toEqual({
      mode: "sidebar",
      preview: true,
      stateDir: ISOLATED_STATE_DIR,
    });

    const explicitView = createMountedCockpit(
      { stateDir: "/tmp/explicit-override/state" },
      { "cockpit.stateDir": `${ISOLATED_STATE_DIR}/` },
    );
    expect(explicitView.stateDir).toBe("/tmp/explicit-override/state");

    const defaultView = createMountedCockpit({}, {});
    expect(defaultView.stateDir).toBe(
      "/Users/tester/.local/state/herdr-cockpit",
    );
    mockOpenOverlayCalls.length = 0;
    defaultView.openQuickLaunch();
    defaultView.openSidebarPreview();
    expect(mockOpenOverlayCalls[0]?.props).toEqual({ mode: "quick-launch" });
    expect(mockOpenOverlayCalls[1]?.props).toEqual({
      mode: "sidebar",
      preview: true,
    });
  });
});

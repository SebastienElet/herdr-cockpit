import { readFileSync } from "node:fs";
import { z } from "zod";

const LAYOUT_NAME = "cockpit-dev";
const SIDEBAR_WIDTH_PX = 268;
const SIDEBAR_MIN_PX = 44;
const SIDEBAR_MAX_PX = 480;
const TOP_BAR_PX = 46;
const LIST_MIN_PX = 90;
const COCKPIT_WIDTH_PX = 420;
const COCKPIT_MIN_PX = 320;
const COCKPIT_MAX_PX = 680;
const MARGIN_PX = 8;
const TRAFFIC_X = 12;
const TRAFFIC_Y = 16;
const CORNER_RADIUS = 11;
const PANE_HEADER_PX = 32;
const PANE_VEIL = 0.15;

const jsonObjectSchema = z.record(z.string(), z.unknown()).readonly();

interface DevLayoutOptions {
  readonly stateDir: string;
  readonly locale: "fr" | "en";
  readonly tab: "yours" | "launch";
}

function cockpitModProps(
  options: DevLayoutOptions,
  extra?: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    ...extra,
    locale: options.locale,
    stateDir: options.stateDir,
  };
}

function buildSidebarColumn(
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  return {
    children: [
      {
        content: { mod: "sheet-side", props: { part: "top" } },
        id: "sidebar-top",
        size: { px: TOP_BAR_PX },
        type: "block",
        window_drag: true,
      },
      {
        children: [
          {
            content: {
              mod: "cockpit",
              props: cockpitModProps(options, { mode: "spaces" }),
            },
            id: "spaces",
            min: LIST_MIN_PX,
            size: { weight: 1 },
            type: "block",
          },
          {
            content: { mod: "sheet-side", props: { part: "agents" } },
            id: "agents",
            min: LIST_MIN_PX,
            size: { weight: 1 },
            type: "block",
          },
        ],
        divider: {
          active: "accent",
          color: "border",
          hover: "accent",
          width: 1,
        },
        id: "sidebar-lists",
        type: "column",
      },
    ],
    id: "sidebar",
    max: SIDEBAR_MAX_PX,
    min: SIDEBAR_MIN_PX,
    resizable: false,
    size: { px: SIDEBAR_WIDTH_PX },
    type: "column",
  };
}

function buildMainPaneBlock(): Readonly<Record<string, unknown>> {
  return {
    background: "border",
    content: {
      pane: {
        background: "background",
        border: { color: "background", width: 1 },
        focus: { color: "accent", width: 1 },
        focus_lone: false,
        gap: 1,
        header: {
          content: { mod: "sheet-pane" },
          height: PANE_HEADER_PX,
          program_background: true,
        },
        lone: true,
        veil: PANE_VEIL,
      },
      tab: "active",
    },
    id: "main",
    type: "block",
  };
}

function buildSheetRow(
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  return {
    background: "background",
    children: [
      buildMainPaneBlock(),
      {
        content: {
          mod: "cockpit",
          props: cockpitModProps(options, { tab: options.tab }),
        },
        id: "cockpit",
        max: COCKPIT_MAX_PX,
        min: COCKPIT_MIN_PX,
        size: { px: COCKPIT_WIDTH_PX },
        type: "block",
      },
    ],
    corners: {
      outside: "chrome",
      radii: [CORNER_RADIUS, CORNER_RADIUS, CORNER_RADIUS, CORNER_RADIUS],
    },
    divider: { color: "border", width: 1 },
    id: "sheet",
    type: "row",
  };
}

function buildWorkColumn(
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  return {
    children: [
      {
        content: { mod: "sheet-tabs" },
        id: "tabs",
        size: { px: TOP_BAR_PX },
        type: "block",
        window_drag: true,
      },
      {
        children: [
          buildSheetRow(options),
          {
            children: [],
            id: "sheet-right-margin",
            size: { px: MARGIN_PX },
            type: "row",
          },
        ],
        id: "work-body",
        resizable: false,
        type: "row",
      },
      {
        children: [],
        id: "work-bottom",
        size: { px: MARGIN_PX },
        type: "row",
      },
    ],
    id: "work",
    resizable: false,
    type: "column",
  };
}

function buildDevLayout(
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  return {
    background: "chrome",
    children: [buildSidebarColumn(options), buildWorkColumn(options)],
    id: "root",
    title: "Cockpit Dev",
    titlebar: "none",
    traffic_lights: [TRAFFIC_X, TRAFFIC_Y],
    type: "row",
  };
}

function toRecordOrNull(
  value: unknown,
): Readonly<Record<string, unknown>> | null {
  const parsed = jsonObjectSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function patchCockpitContent(
  content: Readonly<Record<string, unknown>>,
  options: DevLayoutOptions,
): Readonly<Record<string, unknown>> {
  if (content.mod !== "cockpit") {
    return content;
  }
  const existingProps = toRecordOrNull(content.props) ?? {};
  const hasMode = typeof existingProps.mode === "string";
  return {
    ...content,
    props: {
      ...existingProps,
      locale: options.locale,
      stateDir: options.stateDir,
      ...(hasMode ? {} : { tab: options.tab }),
    },
  };
}

function patchCockpitNodes(node: unknown, options: DevLayoutOptions): unknown {
  const record = toRecordOrNull(node);
  if (record === null) {
    return node;
  }
  const contentRecord = toRecordOrNull(record.content);
  const nextContent =
    contentRecord === null
      ? record.content
      : patchCockpitContent(contentRecord, options);
  const nextChildren = Array.isArray(record.children)
    ? record.children.map((child) => patchCockpitNodes(child, options))
    : record.children;
  return {
    ...record,
    ...(record.content === undefined ? {} : { content: nextContent }),
    ...(record.children === undefined ? {} : { children: nextChildren }),
  };
}

function loadCustomDevLayout(
  layoutPath: string,
  options: DevLayoutOptions,
):
  | { readonly ok: true; readonly layout: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly error: string } {
  try {
    const parsed = toRecordOrNull(
      JSON.parse(readFileSync(layoutPath, "utf8")) as unknown,
    );
    if (parsed === null) {
      return { error: `invalid layout JSON: ${layoutPath}`, ok: false };
    }
    const patched = toRecordOrNull(patchCockpitNodes(parsed, options));
    if (patched === null) {
      return { error: `invalid layout JSON: ${layoutPath}`, ok: false };
    }
    return { layout: patched, ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: `cannot read layout ${layoutPath}: ${message}`, ok: false };
  }
}

export type { DevLayoutOptions };
export { LAYOUT_NAME, buildDevLayout, loadCustomDevLayout };

import { stateSchema } from "../tick/schemas.ts";
import { z } from "zod";

const MAX_DEV_TRIAGE = 300;
const triageItemSchema = stateSchema
  .unwrap()
  .shape.triage.unwrap()
  .unwrap().element;

const SCENARIO_NAMES = [
  "nominal",
  "saturation",
  "big-project",
  "feedback",
  "empty",
] as const;

type ScenarioName = (typeof SCENARIO_NAMES)[number];

const devPaneSchema = z
  .strictObject({
    id: z.string().min(1),
    terminal: z.string().min(1),
  })
  .readonly();

const devTabSchema = z
  .strictObject({
    id: z.string().min(1),
    name: z.string(),
    panes: z.array(devPaneSchema).readonly(),
  })
  .readonly();

const devSpaceSchema = z
  .strictObject({
    folder: z.string(),
    id: z.string().min(1),
    name: z.string(),
    tabs: z.array(devTabSchema).readonly(),
  })
  .readonly();

const devTerminalStatusSchema = z
  .strictObject({
    app: z.string().min(1).optional(),
    state: z.string().min(1),
    text: z.string().optional(),
  })
  .readonly();

const devTerminalSchema = z
  .strictObject({
    address: z.string().min(1),
    argv: z.array(z.string()).readonly(),
    cols: z.int().positive(),
    created_ms: z.int().nonnegative(),
    cwd: z.string(),
    labels: z.record(z.string(), z.string()).readonly(),
    name: z.string().nullable().optional(),
    parent: z.string().min(1).nullable().optional(),
    reported: z.boolean().optional(),
    rows: z.int().positive(),
    screen: z.string().min(1),
    state: z.enum(["live", "finished"]),
    status: devTerminalStatusSchema.nullable().optional(),
    status_ms: z.int().nonnegative().nullable().optional(),
    template: z.string().nullable().optional(),
    title: z.string().optional(),
    turn: z.int().nonnegative().optional(),
  })
  .readonly();

const devHerdrSchema = z
  .strictObject({
    spaces: z.array(devSpaceSchema).readonly(),
    terminals: z.array(devTerminalSchema).readonly(),
  })
  .readonly();

const devStateSchema = stateSchema
  .unwrap()
  .extend({
    triage: z.array(triageItemSchema).max(MAX_DEV_TRIAGE).readonly().optional(),
  })
  .readonly();

const devScenarioSchema = z
  .strictObject({
    default_tab: z.enum(["yours", "launch"]),
    description: z.string().min(1),
    herdr: devHerdrSchema,
    name: z.string().min(1),
    state: devStateSchema,
    v: z.literal(1),
  })
  .readonly();

type DevSpace = z.infer<typeof devSpaceSchema>;
type DevTerminal = z.infer<typeof devTerminalSchema>;
type DevHerdrFixture = z.infer<typeof devHerdrSchema>;
type DevScenario = z.infer<typeof devScenarioSchema>;

interface HerdrAppPaneNode {
  readonly content: { readonly terminal: string };
  readonly id: string;
  readonly type: "block";
}

interface HerdrAppTabNode {
  readonly id: string;
  readonly name: string;
  readonly root: {
    readonly children: readonly HerdrAppPaneNode[];
    readonly id: string;
    readonly type: "row";
  };
}

interface HerdrAppSpaceNode {
  readonly folder: string;
  readonly id: string;
  readonly name: string;
  readonly tabs: readonly HerdrAppTabNode[];
}

interface HerdrAppDocument {
  readonly spaces: readonly HerdrAppSpaceNode[];
}

export type {
  DevHerdrFixture,
  DevScenario,
  DevSpace,
  DevTerminal,
  HerdrAppDocument,
  ScenarioName,
};
export { SCENARIO_NAMES, devHerdrSchema, devScenarioSchema, devStateSchema };

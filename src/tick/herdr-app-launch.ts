import {
  type AppSpace,
  canonicalPath,
  createdSpaceSchema,
  formatAppFailure,
  listAppSpacesResult,
  parseJson,
} from "./herdr-app.ts";
import type { Io } from "../tool.ts";
import { z } from "zod";

const APP_LAUNCH_TIMEOUT_MS = 15_000;
const HC_TEMPLATES_TIMEOUT_MS = 3000;

type QuickLaunchAgent = "codex" | "agy";

const DEFAULT_AGENT_ARGV: Readonly<
  Record<QuickLaunchAgent, readonly string[]>
> = {
  agy: ["agy"],
  codex: ["codex", "--no-daemon"],
};

const templatesSchema = z.object({
  templates: z.array(
    z.object({ command: z.string().min(1), name: z.string().min(1) }),
  ),
});

interface AppAgentLaunchSpec {
  readonly cwd: string;
  readonly argv: readonly string[];
  readonly task?: string | undefined;
  readonly label?: string | undefined;
  readonly machine?: string | undefined;
  readonly spaceId?: string | undefined;
}

type AppAgentLaunchResult =
  | {
      readonly ok: true;
      readonly spaceId: string;
      readonly tabId: string | null;
      readonly terminalId: string | null;
      readonly createdSpace: boolean;
    }
  | { readonly ok: false; readonly error: string };

const createdTabSchema = z.object({
  tab: z.string().min(1),
  terminal: z.string().min(1).optional(),
});

function normalizedMachine(machine: string | null | undefined): string | null {
  return machine !== null && machine !== undefined && machine !== ""
    ? machine
    : null;
}

function findMatchingAppSpace(
  spaces: readonly AppSpace[],
  options: Readonly<{
    targetPath: string;
    machine: string | null;
    spaceId?: string | undefined;
  }>,
): AppSpace | undefined {
  const matchesTarget = (space: AppSpace): boolean =>
    normalizedMachine(space.machine) === options.machine &&
    typeof space.folder === "string" &&
    canonicalPath(space.folder) === options.targetPath;
  if (options.spaceId !== undefined && options.spaceId !== "") {
    const preferred = spaces.find(
      (space) => space.id === options.spaceId && matchesTarget(space),
    );
    if (preferred !== undefined) {
      return preferred;
    }
  }
  return spaces.find((space) => matchesTarget(space));
}

async function openTabInSpace(
  spec: Readonly<{
    spaceId: string;
    folder: string;
    argv: readonly string[];
    task?: string | undefined;
  }>,
  io: Io,
): Promise<AppAgentLaunchResult> {
  const payload = JSON.stringify({
    argv: [...spec.argv],
    focus: true,
    folder: spec.folder,
    space: spec.spaceId,
    ...(spec.task !== undefined && spec.task !== "" ? { task: spec.task } : {}),
  });
  const created = await io.runTool(["herdr-app", "do", "tab.new", payload], {
    timeoutMs: APP_LAUNCH_TIMEOUT_MS,
  });
  if (created.kind !== "ok") {
    return { error: formatAppFailure("do tab.new", created), ok: false };
  }
  const parsed = createdTabSchema.safeParse(parseJson(created.stdout));
  if (!parsed.success) {
    return {
      error: "herdr-app do tab.new returned unexpected JSON",
      ok: false,
    };
  }
  return {
    createdSpace: false,
    ok: true,
    spaceId: spec.spaceId,
    tabId: parsed.data.tab,
    terminalId: parsed.data.terminal ?? null,
  };
}

async function openSpaceWithAgent(
  spec: Readonly<{
    folder: string;
    argv: readonly string[];
    machine: string;
    label?: string | undefined;
    task?: string | undefined;
  }>,
  io: Io,
): Promise<AppAgentLaunchResult> {
  const payload = JSON.stringify({
    argv: [...spec.argv],
    focus: true,
    folder: spec.folder,
    machine: spec.machine,
    ...(spec.label !== undefined && spec.label !== ""
      ? { name: spec.label }
      : {}),
    ...(spec.task !== undefined && spec.task !== "" ? { task: spec.task } : {}),
  });
  const created = await io.runTool(["herdr-app", "do", "space.new", payload], {
    timeoutMs: APP_LAUNCH_TIMEOUT_MS,
  });
  if (created.kind !== "ok") {
    return { error: formatAppFailure("do space.new", created), ok: false };
  }
  const parsed = createdSpaceSchema.safeParse(parseJson(created.stdout));
  if (!parsed.success) {
    return {
      error: "herdr-app do space.new returned unexpected JSON",
      ok: false,
    };
  }
  return {
    createdSpace: true,
    ok: true,
    spaceId: parsed.data.space,
    tabId: parsed.data.tab ?? null,
    terminalId: parsed.data.terminal ?? null,
  };
}

async function launchAgentInApp(
  spec: AppAgentLaunchSpec,
  io: Io,
): Promise<AppAgentLaunchResult> {
  const listed = await listAppSpacesResult(io);
  if (!listed.ok) {
    return listed;
  }
  const targetPath = canonicalPath(spec.cwd);
  const machine = normalizedMachine(spec.machine);
  const existing = findMatchingAppSpace(listed.spaces, {
    machine,
    spaceId: spec.spaceId,
    targetPath,
  });
  if (existing !== undefined) {
    return openTabInSpace(
      {
        argv: spec.argv,
        folder: targetPath,
        spaceId: existing.id,
        task: spec.task,
      },
      io,
    );
  }
  return openSpaceWithAgent(
    {
      argv: spec.argv,
      folder: targetPath,
      label: spec.label,
      machine: machine ?? "",
      task: spec.task,
    },
    io,
  );
}

function splitCommand(command: string): readonly string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (const char of command.trim()) {
    if (quote !== null) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (/\s/u.test(char)) {
      if (current !== "") {
        tokens.push(current);
        current = "";
      }
    } else {
      current += char;
    }
  }
  return current === "" ? tokens : [...tokens, current];
}

async function resolveQuickLaunchArgv(
  agent: QuickLaunchAgent,
  io: Io,
): Promise<readonly string[]> {
  const result = await io.runTool(["hc", "templates", "--json"], {
    timeoutMs: HC_TEMPLATES_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    return DEFAULT_AGENT_ARGV[agent];
  }
  const parsed = templatesSchema.safeParse(parseJson(result.stdout));
  const found = parsed.success
    ? parsed.data.templates.find((entry) => entry.name.toLowerCase() === agent)
    : undefined;
  const argv = found === undefined ? [] : splitCommand(found.command);
  return argv.length > 0 ? argv : DEFAULT_AGENT_ARGV[agent];
}

export { canonicalPath } from "./herdr-app.ts";
export type { AppAgentLaunchResult, AppAgentLaunchSpec, QuickLaunchAgent };
export { launchAgentInApp, resolveQuickLaunchArgv };

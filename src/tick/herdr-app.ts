import type { Io } from "../tool.ts";
import type { ToolResult } from "../process.ts";
import { realpathSync } from "node:fs";
import { z } from "zod";

const APP_TIMEOUT_MS = 5000;
const ADOPT_POLL_ATTEMPTS = 12;
const ADOPT_POLL_DELAY_MS = 150;

interface WorktreeSpace {
  readonly spaceId: string | undefined;
  readonly initialTabId: string | null;
}

const terminalRefSchema = z
  .object({
    terminal: z.string().nullable().optional(),
  })
  .readonly();

const tabRefSchema = z
  .object({
    id: z.string().min(1),
    terminals: z.array(terminalRefSchema).readonly().optional(),
  })
  .readonly();

const spaceSchema = z
  .object({
    folder: z.string().nullable().optional(),
    id: z.string().min(1),
    machine: z.string().nullable().optional(),
    tabs: z.array(tabRefSchema).readonly().optional(),
  })
  .readonly();

type AppSpace = z.infer<typeof spaceSchema>;

const lsSchema = z.object({
  spaces: z.array(spaceSchema).readonly(),
});

const createdSpaceSchema = z.object({
  space: z.string().min(1),
  tab: z.string().min(1).optional(),
  terminal: z.string().min(1).optional(),
});

const appErrorSchema = z.object({
  error: z.string().min(1),
});

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function formatAppFailure(
  verb: string,
  result: Exclude<ToolResult, { kind: "ok" }>,
): string {
  if (result.kind === "failed") {
    const parsedError = appErrorSchema.safeParse(parseJson(result.stdout));
    if (parsedError.success) {
      return `herdr-app ${verb}: ${parsedError.data.error}`;
    }
    const detail = (result.stderr || result.stdout).trim();
    return detail === ""
      ? `herdr-app ${verb} exit ${result.code}`
      : `herdr-app ${verb}: ${detail}`;
  }
  return result.kind === "missing"
    ? `herdr-app ${verb}: ${result.message}`
    : `herdr-app ${verb} timed out`;
}

async function listAppSpacesResult(
  io: Io,
): Promise<
  | { readonly ok: true; readonly spaces: readonly AppSpace[] }
  | { readonly ok: false; readonly error: string }
> {
  const result = await io.runTool(["herdr-app", "ls"], {
    timeoutMs: APP_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    return { error: formatAppFailure("ls", result), ok: false };
  }
  const parsed = lsSchema.safeParse(parseJson(result.stdout));
  return parsed.success
    ? { ok: true, spaces: parsed.data.spaces }
    : { error: "herdr-app ls returned unexpected JSON", ok: false };
}

async function listAppSpaces(io: Io): Promise<readonly AppSpace[] | null> {
  const result = await listAppSpacesResult(io);
  return result.ok ? result.spaces : null;
}

async function ensureWorktreeSpace(
  worktree: string,
  label: string,
  io: Io,
): Promise<WorktreeSpace> {
  const spaces = await listAppSpaces(io);
  if (spaces === null) {
    return { initialTabId: null, spaceId: undefined };
  }
  const targetPath = canonicalPath(worktree);
  const existing = spaces.find(
    (space) =>
      typeof space.folder === "string" &&
      canonicalPath(space.folder) === targetPath,
  );
  if (existing !== undefined) {
    return { initialTabId: null, spaceId: existing.id };
  }
  const payload = JSON.stringify({
    focus: false,
    folder: targetPath,
    machine: "",
    name: label,
  });
  const created = await io.runTool(["herdr-app", "do", "space.new", payload], {
    timeoutMs: APP_TIMEOUT_MS,
  });
  if (created.kind !== "ok") {
    return { initialTabId: null, spaceId: undefined };
  }
  const parsed = createdSpaceSchema.safeParse(parseJson(created.stdout));
  if (!parsed.success) {
    return { initialTabId: null, spaceId: undefined };
  }
  return {
    initialTabId: parsed.data.tab ?? null,
    spaceId: parsed.data.space,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function isAdoptedInOtherTab(
  context: Readonly<{
    spaceId: string;
    terminalId: string;
    initialTabId: string;
  }>,
  io: Io,
): Promise<boolean> {
  const spaces = await listAppSpaces(io);
  const space = spaces?.find((entry) => entry.id === context.spaceId);
  if (space?.tabs === undefined) {
    return false;
  }
  return space.tabs.some(
    (tab) =>
      tab.id !== context.initialTabId &&
      (tab.terminals ?? []).some(
        (term) => term.terminal === context.terminalId,
      ),
  );
}

async function cleanupInitialTab(
  targetSpace: Readonly<{
    spaceId: string | undefined;
    initialTabId: string | null;
  }>,
  terminalId: string,
  io: Io,
): Promise<void> {
  if (targetSpace.spaceId === undefined || targetSpace.initialTabId === null) {
    return;
  }
  const context = {
    initialTabId: targetSpace.initialTabId,
    spaceId: targetSpace.spaceId,
    terminalId,
  };
  for (let attempt = 0; attempt < ADOPT_POLL_ATTEMPTS; attempt += 1) {
    if (await isAdoptedInOtherTab(context, io)) {
      const payload = JSON.stringify({
        confirmed: true,
        id: context.initialTabId,
      });
      await io.runTool(["herdr-app", "do", "tab.close", payload], {
        timeoutMs: APP_TIMEOUT_MS,
      });
      return;
    }
    if (attempt + 1 < ADOPT_POLL_ATTEMPTS) {
      await sleep(ADOPT_POLL_DELAY_MS);
    }
  }
}

async function resolveLaunchSpace<
  TLabels extends Readonly<{
    space?: string | undefined;
    tab?: string | undefined;
  }>,
>(
  spec: Readonly<{
    cwd: string;
    labels: TLabels;
    spaceLabel?: string | undefined;
  }>,
  io: Io,
): Promise<{
  readonly labels: TLabels;
  readonly spaceId: string | undefined;
  readonly initialTabId: string | null;
}> {
  if (spec.labels.space !== undefined || spec.spaceLabel === undefined) {
    return {
      initialTabId: null,
      labels: spec.labels,
      spaceId: spec.labels.space,
    };
  }
  const space = await ensureWorktreeSpace(spec.cwd, spec.spaceLabel, io);
  return {
    initialTabId: space.initialTabId,
    labels: { ...spec.labels, space: space.spaceId, tab: undefined },
    spaceId: space.spaceId,
  };
}

export type { AppSpace, WorktreeSpace };
export {
  canonicalPath,
  cleanupInitialTab,
  createdSpaceSchema,
  ensureWorktreeSpace,
  formatAppFailure,
  listAppSpacesResult,
  parseJson,
  resolveLaunchSpace,
};

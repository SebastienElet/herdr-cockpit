import { cleanupInitialTab, resolveLaunchSpace } from "./herdr-app.ts";
import type { Io } from "../tool.ts";
import type { TerminalDetails } from "./hc.ts";
import type { ToolResult } from "../process.ts";
import { parseTerminalGet } from "./hc.ts";
import { z } from "zod";

const HC_TIMEOUT_MS = 5000;
const HC_LAUNCH_TIMEOUT_MS = 90_000;
const HC_KILL_TIMEOUT_MS = 15_000;
const HC_INTERRUPT_TIMEOUT_MS = 15_000;
const HC_EXIT_NOT_FOUND = 3;

interface LaunchLabels {
  readonly space?: string | undefined;
  readonly tab?: string | undefined;
  readonly workId: string;
  readonly kind: string;
  readonly repo: string;
  readonly runId: string;
  readonly sha?: string | undefined;
}

interface LaunchSpec {
  readonly cwd: string;
  readonly name: string;
  readonly template: string;
  readonly prompt: string;
  readonly labels: LaunchLabels;
  readonly spaceLabel?: string | undefined;
}

type HcLaunchResult =
  | {
      readonly ok: true;
      readonly address: string;
      readonly firstMessageSent: boolean;
      readonly reason: string | null;
    }
  | { readonly ok: false; readonly uncertain: boolean; readonly error: string };

type HcCloseResult =
  | { readonly ok: true; readonly removed: string }
  | { readonly ok: false; readonly error: string };

type TerminalLookup =
  | ({ readonly kind: "found" } & TerminalDetails)
  | { readonly kind: "not_found" }
  | { readonly kind: "error"; readonly error: string };

interface TerminalSummary {
  readonly address: string;
  readonly state: string;
  readonly status?: string | undefined;
  readonly reason?: string | undefined;
}

const runSchema = z.object({
  address: z.string().min(1),
  first_message: z
    .object({ reason: z.string().nullable().optional(), sent: z.boolean() })
    .nullable()
    .optional(),
});
const listSchema = z.object({
  terminals: z.array(
    z.object({
      address: z.string().min(1),
      reason: z.string().optional(),
      state: z.string(),
      status: z.string().optional(),
    }),
  ),
});
const killSchema = z.object({ address: z.string().min(1), state: z.string() });
const sendSchema = z.object({ sent: z.boolean().optional() });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function failDetail(
  verb: string,
  result: Exclude<ToolResult, { kind: "ok" }>,
): string {
  if (result.kind === "failed") {
    return (
      (result.stderr || result.stdout).trim() || `${verb} exit ${result.code}`
    );
  }
  return result.kind === "missing" ? result.message : `${verb} timed out`;
}

function buildLabelFlags(labels: LaunchLabels): string[] {
  const entries: (readonly [string, string | undefined])[] = [
    ["herdr.space", labels.space],
    ["herdr.tab", labels.tab],
    ["work.id", labels.workId],
    ["work.kind", labels.kind],
    ["work.repo", labels.repo],
    ["work.run", labels.runId],
    ["work.sha", labels.sha],
  ];
  return entries.flatMap(([key, value]) =>
    value === undefined || value === "" ? [] : ["--label", `${key}=${value}`],
  );
}

async function findByRunId(
  runId: string,
  io: Io,
): Promise<readonly TerminalSummary[] | null> {
  const result = await io.runTool(
    ["hc", "ls", "--all", "--label", `work.run=${runId}`, "--json"],
    { timeoutMs: HC_TIMEOUT_MS },
  );
  if (result.kind !== "ok") {
    return null;
  }
  const parsed = listSchema.safeParse(parseJson(result.stdout));
  return parsed.success ? parsed.data.terminals : null;
}

async function recoverTimedOutLaunch(
  runId: string,
  io: Io,
): Promise<HcLaunchResult> {
  const found = await findByRunId(runId, io);
  if (found !== null && found.length === 1 && found[0] !== undefined) {
    return {
      address: found[0].address,
      firstMessageSent: false,
      ok: true,
      reason: "launch timed out after terminal creation",
    };
  }
  return {
    error: "hc run timed out and terminal lookup is ambiguous",
    ok: false,
    uncertain: true,
  };
}

async function launchTerminal(
  spec: LaunchSpec,
  io: Io,
): Promise<HcLaunchResult> {
  const targetSpace = await resolveLaunchSpace(spec, io);
  const argv = [
    "hc",
    "run",
    "--bg",
    "--json",
    "--no-parent",
    "--cwd",
    spec.cwd,
    "--name",
    spec.name,
    ...buildLabelFlags(targetSpace.labels),
    "--",
    spec.template,
    spec.prompt,
  ];
  const result = await io.runTool(argv, { timeoutMs: HC_LAUNCH_TIMEOUT_MS });
  if (result.kind === "timeout") {
    return recoverTimedOutLaunch(spec.labels.runId, io);
  }
  if (result.kind !== "ok") {
    return { error: failDetail("hc run", result), ok: false, uncertain: false };
  }
  const parsed = runSchema.safeParse(parseJson(result.stdout));
  if (!parsed.success) {
    return { error: "hc run unexpected JSON", ok: false, uncertain: true };
  }
  await cleanupInitialTab(targetSpace, parsed.data.address, io);
  const first = parsed.data.first_message;
  return {
    address: parsed.data.address,
    firstMessageSent: first?.sent ?? true,
    ok: true,
    reason: first?.reason ?? null,
  };
}

function isNotFound(result: ToolResult): boolean {
  return result.kind === "failed" && result.code === HC_EXIT_NOT_FOUND;
}

async function closeTerminal(terminal: string, io: Io): Promise<HcCloseResult> {
  const killed = await io.runTool(["hc", "kill", terminal, "--json"], {
    timeoutMs: HC_KILL_TIMEOUT_MS,
  });
  if (isNotFound(killed)) {
    return { ok: true, removed: terminal };
  }
  if (killed.kind !== "ok") {
    return { error: failDetail("hc kill", killed), ok: false };
  }
  const parsed = killSchema.safeParse(parseJson(killed.stdout));
  if (!parsed.success || parsed.data.state !== "finished") {
    return { error: `hc kill ${terminal}: expected finished`, ok: false };
  }
  const removed = await io.runTool(["hc", "rm", terminal, "--json"], {
    timeoutMs: HC_TIMEOUT_MS,
  });
  if (isNotFound(removed)) {
    return { ok: true, removed: parsed.data.address };
  }
  if (removed.kind !== "ok") {
    return { error: failDetail("hc rm", removed), ok: false };
  }
  return { ok: true, removed: parsed.data.address };
}

async function getTerminal(terminal: string, io: Io): Promise<TerminalLookup> {
  const result = await io.runTool(["hc", "get", terminal, "--json"], {
    timeoutMs: HC_TIMEOUT_MS,
  });
  if (isNotFound(result)) {
    return { kind: "not_found" };
  }
  if (result.kind !== "ok") {
    return { error: failDetail("hc get", result), kind: "error" };
  }
  const details = parseTerminalGet(parseJson(result.stdout));
  if (details === null) {
    return { error: "hc get returned unexpected JSON", kind: "error" };
  }
  return { ...details, kind: "found" };
}

async function sendToTerminal(
  terminal: string,
  text: string,
  io: Io,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly uncertain: boolean; readonly error: string }
> {
  const result = await io.runTool(
    ["hc", "send", "--json", "--", terminal, text],
    { timeoutMs: HC_TIMEOUT_MS },
  );
  if (result.kind === "timeout") {
    return { error: "hc send timed out", ok: false, uncertain: true };
  }
  if (result.kind !== "ok") {
    return {
      error: failDetail("hc send", result),
      ok: false,
      uncertain: false,
    };
  }
  const parsed = sendSchema.safeParse(parseJson(result.stdout));
  if (parsed.success && parsed.data.sent === false) {
    return {
      error: "hc send did not deliver message",
      ok: false,
      uncertain: false,
    };
  }
  return { ok: true };
}

async function interruptTerminal(
  terminal: string,
  io: Io,
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly error: string }
> {
  const result = await io.runTool(["hc", "interrupt", terminal, "--json"], {
    timeoutMs: HC_INTERRUPT_TIMEOUT_MS,
  });
  return result.kind === "ok"
    ? { ok: true }
    : { error: failDetail("hc interrupt", result), ok: false };
}

export type {
  HcCloseResult,
  HcLaunchResult,
  LaunchLabels,
  LaunchSpec,
  TerminalLookup,
  TerminalSummary,
};
export {
  closeTerminal,
  findByRunId,
  getTerminal,
  interruptTerminal,
  launchTerminal,
  sendToTerminal,
};

import type { Repo, Timestamp } from "../contracts.ts";
import type { SourceStatus, StateAgentOption } from "./types.ts";
import {
  normalizeRawAgentOptions,
  rawAgentOptionSchema,
} from "./agent-options.ts";
import type { Io } from "../tool.ts";
import { corePidAlive } from "./core-socket.ts";
import { timestamp } from "../contracts.ts";
import { z } from "zod";

const HC_TIMEOUT_MS = 3000;
const IDLE_STATUSES = new Set(["done", "idle"]);
const BLOCKED_STATUSES = new Set(["blocked", "auth", "trust", "error"]);

const statusObject = z
  .object({
    kind: z.string().nullable().optional(),
    msg: z.string().nullable().optional(),
    options: z.array(rawAgentOptionSchema).readonly().optional(),
    state: z.string(),
    title: z.string().nullable().optional(),
  })
  .readonly();

const listing = z.object({
  terminals: z.array(
    z
      .object({
        address: z.string(),
        exit_code: z.number().int().nullable().optional(),
        name: z.string().nullable().optional(),
        reason: z.string().nullable().optional(),
        signal: z.number().int().nullable().optional(),
        state: z.string(),
        status: z.union([z.string(), statusObject, z.null()]).optional(),
        template: z.string().nullable().optional(),
        title: z.string().nullable().optional(),
        where: z.string().nullable().optional(),
      })
      .readonly(),
  ),
});

type RawListedTerminal = Readonly<z.infer<typeof listing>["terminals"][number]>;

interface LiveTerminal {
  readonly address: string;
  readonly exit_code?: number | null | undefined;
  readonly message?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly options?: readonly StateAgentOption[] | undefined;
  readonly reason?: string | null | undefined;
  readonly signal?: number | null | undefined;
  readonly state: string;
  readonly status?: string | null | undefined;
  readonly statusKind?: string | null | undefined;
  readonly template?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly where?: string | null | undefined;
}

interface TerminalDetails {
  readonly state: string;
  readonly status: string | null;
  readonly statusKind?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly message?: string | null | undefined;
  readonly options?: readonly StateAgentOption[] | undefined;
  readonly reason?: string | null | undefined;
  readonly exitCode?: number | null | undefined;
  readonly signal?: number | null | undefined;
}

interface AgentCounts {
  readonly status: SourceStatus;
  readonly active: number;
  readonly byRepo: ReadonlyMap<Repo, number>;
  readonly terminals: readonly LiveTerminal[];
}

type Count =
  | {
      readonly ok: true;
      readonly active: number;
      readonly terminals: readonly LiveTerminal[];
    }
  | { readonly ok: false; readonly error: string };

const nonEmpty = (value: string | null | undefined): string | null =>
  value !== null && value !== undefined && value !== "" ? value : null;

function normalizeListedTerminal(raw: RawListedTerminal): LiveTerminal {
  const statusObj =
    typeof raw.status === "object" && raw.status !== null ? raw.status : null;
  const status =
    typeof raw.status === "string" ? raw.status : (statusObj?.state ?? null);
  const message = nonEmpty(statusObj?.msg);
  const statusKind = nonEmpty(statusObj?.kind);
  const options = normalizeRawAgentOptions(statusObj?.options);
  return {
    address: raw.address,
    exit_code: raw.exit_code,
    ...(message === null ? {} : { message }),
    name: raw.name,
    ...(options === undefined ? {} : { options }),
    reason: raw.reason,
    signal: raw.signal,
    state: raw.state,
    status,
    ...(statusKind === null ? {} : { statusKind }),
    template: raw.template,
    title: nonEmpty(raw.title) ?? nonEmpty(statusObj?.title),
    where: raw.where,
  };
}

async function countActive(labels: readonly string[], io: Io): Promise<Count> {
  const argv = [
    "hc",
    "ls",
    "--json",
    ...labels.flatMap((label) => ["--label", label]),
  ];
  const result = await io.runTool(argv, { timeoutMs: HC_TIMEOUT_MS });
  if (result.kind !== "ok") {
    const detail =
      result.kind === "failed" ? result.stderr.trim() : result.kind;
    return { error: `hc ls: ${detail}`, ok: false };
  }
  let document: unknown = null;
  try {
    document = JSON.parse(result.stdout);
  } catch {
    return { error: "hc ls: invalid JSON", ok: false };
  }
  const parsed = listing.safeParse(document);
  if (!parsed.success) {
    return { error: "hc ls: unexpected shape", ok: false };
  }
  const terminals = parsed.data.terminals.map(normalizeListedTerminal);
  const active = terminals.filter(
    (terminal) =>
      terminal.state === "live" &&
      (terminal.status ?? terminal.template ?? null) !== null &&
      !IDLE_STATUSES.has(terminal.status ?? ""),
  ).length;
  return { active, ok: true, terminals };
}

function shouldEnrichTerminal(terminal: LiveTerminal): boolean {
  return (
    terminal.state === "live" &&
    BLOCKED_STATUSES.has(terminal.status ?? "") &&
    terminal.message === undefined &&
    terminal.statusKind === undefined
  );
}

async function enrichBlockedTerminal(
  terminal: LiveTerminal,
  io: Io,
): Promise<LiveTerminal> {
  if (!shouldEnrichTerminal(terminal)) {
    return terminal;
  }
  const result = await io.runTool(["hc", "get", terminal.address, "--json"], {
    timeoutMs: HC_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    return terminal;
  }
  let document: unknown = null;
  try {
    document = JSON.parse(result.stdout);
  } catch {
    return terminal;
  }
  const details = parseTerminalGet(document);
  if (details === null || !BLOCKED_STATUSES.has(details.status ?? "")) {
    return terminal;
  }
  return {
    ...terminal,
    ...(details.message === null || details.message === undefined
      ? {}
      : { message: details.message }),
    ...(details.options === undefined ? {} : { options: details.options }),
    ...(details.statusKind === null || details.statusKind === undefined
      ? {}
      : { statusKind: details.statusKind }),
    ...(nonEmpty(terminal.title) === null && details.title !== undefined
      ? { title: details.title }
      : {}),
  };
}

async function collectAgents(
  repos: readonly Repo[],
  io: Io,
): Promise<AgentCounts> {
  const observedAt: Timestamp = timestamp(io.now());
  if (io.env.HC_NO_AUTOSTART === "1" && !corePidAlive(io.env)) {
    return {
      active: 0,
      byRepo: new Map(repos.map((repo) => [repo, 0])),
      status: {
        complete: false,
        error: "herdr-core is not running",
        observed_at: null,
        ok: false,
      },
      terminals: [],
    };
  }
  const [global, ...perRepo] = await Promise.all([
    countActive([], io),
    ...repos.map((repo) => countActive([`work.repo=${repo}`], io)),
  ]);
  const failure = [global, ...perRepo].find(
    (count) => count !== undefined && !count.ok,
  );
  const byRepo = new Map<Repo, number>();
  for (const [index, repo] of repos.entries()) {
    const count = perRepo[index];
    byRepo.set(repo, count !== undefined && count.ok ? count.active : 0);
  }
  const terminals =
    global !== undefined && global.ok
      ? await Promise.all(
          global.terminals.map((terminal) =>
            enrichBlockedTerminal(terminal, io),
          ),
        )
      : [];
  return {
    active: global !== undefined && global.ok ? global.active : 0,
    byRepo,
    status: {
      complete: failure === undefined,
      error: failure !== undefined && !failure.ok ? failure.error : null,
      observed_at: global !== undefined && global.ok ? observedAt : null,
      ok: failure === undefined,
    },
    terminals,
  };
}

const terminalGetSchema = z.object({
  exit_code: z.number().int().nullable().optional(),
  reason: z.string().nullable().optional(),
  signal: z.number().int().nullable().optional(),
  state: z.string(),
  status: z.union([z.string(), statusObject, z.null()]).optional(),
  title: z.string().nullable().optional(),
});

function parseTerminalGet(document: unknown): TerminalDetails | null {
  const parsed = terminalGetSchema.safeParse(document);
  if (!parsed.success) {
    return null;
  }
  const raw = parsed.data.status;
  const obj = typeof raw === "object" && raw !== null ? raw : null;
  const options = normalizeRawAgentOptions(obj?.options);
  return {
    exitCode: parsed.data.exit_code ?? null,
    message: nonEmpty(obj?.msg),
    ...(options === undefined ? {} : { options }),
    reason: nonEmpty(parsed.data.reason),
    signal: parsed.data.signal ?? null,
    state: parsed.data.state,
    status: typeof raw === "string" ? raw : (obj?.state ?? null),
    statusKind: nonEmpty(obj?.kind),
    title: nonEmpty(parsed.data.title) ?? nonEmpty(obj?.title),
  };
}

export type { AgentCounts, LiveTerminal, TerminalDetails };
export { collectAgents, parseTerminalGet };

import type { Repo, Timestamp } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { SourceStatus } from "./types.ts";
import { corePidAlive } from "./core-socket.ts";
import { timestamp } from "../contracts.ts";
import { z } from "zod";

const HC_TIMEOUT_MS = 3000;
const IDLE_STATUSES = new Set(["done", "idle"]);

const listing = z.object({
  terminals: z.array(
    z.object({
      address: z.string(),
      exit_code: z.number().int().nullable().optional(),
      name: z.string().nullable().optional(),
      reason: z.string().nullable().optional(),
      signal: z.number().int().nullable().optional(),
      state: z.string(),
      status: z.string().nullable().optional(),
      template: z.string().nullable().optional(),
      title: z.string().nullable().optional(),
      where: z.string().nullable().optional(),
    }),
  ),
});

interface LiveTerminal {
  readonly address: string;
  readonly exit_code?: number | null | undefined;
  readonly name?: string | null | undefined;
  readonly reason?: string | null | undefined;
  readonly signal?: number | null | undefined;
  readonly state: string;
  readonly status?: string | null | undefined;
  readonly template?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly where?: string | null | undefined;
}

interface TerminalDetails {
  readonly state: string;
  readonly status: string | null;
  readonly title?: string | null | undefined;
  readonly message?: string | null | undefined;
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
  const active = parsed.data.terminals.filter(
    (terminal) =>
      terminal.state === "live" &&
      (terminal.status ?? terminal.template ?? null) !== null &&
      !IDLE_STATUSES.has(terminal.status ?? ""),
  ).length;
  return { active, ok: true, terminals: parsed.data.terminals };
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
  return {
    active: global !== undefined && global.ok ? global.active : 0,
    byRepo,
    status: {
      complete: failure === undefined,
      error: failure !== undefined && !failure.ok ? failure.error : null,
      observed_at: global !== undefined && global.ok ? observedAt : null,
      ok: failure === undefined,
    },
    terminals: global !== undefined && global.ok ? global.terminals : [],
  };
}

const statusObject = z.object({
  msg: z.string().nullable().optional(),
  state: z.string(),
  title: z.string().nullable().optional(),
});

const terminalGetSchema = z.object({
  exit_code: z.number().int().nullable().optional(),
  reason: z.string().nullable().optional(),
  signal: z.number().int().nullable().optional(),
  state: z.string(),
  status: z.union([z.string(), statusObject, z.null()]).optional(),
  title: z.string().nullable().optional(),
});

const nonEmpty = (value: string | null | undefined): string | null =>
  value !== null && value !== undefined && value !== "" ? value : null;

function parseTerminalGet(document: unknown): TerminalDetails | null {
  const parsed = terminalGetSchema.safeParse(document);
  if (!parsed.success) {
    return null;
  }
  const raw = parsed.data.status;
  const obj = typeof raw === "object" && raw !== null ? raw : null;
  return {
    exitCode: parsed.data.exit_code ?? null,
    message: nonEmpty(obj?.msg),
    reason: nonEmpty(parsed.data.reason),
    signal: parsed.data.signal ?? null,
    state: parsed.data.state,
    status: typeof raw === "string" ? raw : (obj?.state ?? null),
    title: nonEmpty(parsed.data.title) ?? nonEmpty(obj?.title),
  };
}

export type { AgentCounts, LiveTerminal, TerminalDetails };
export { collectAgents, parseTerminalGet };

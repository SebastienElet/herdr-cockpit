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
      name: z.string().optional(),
      state: z.string(),
      status: z.string().optional(),
      template: z.string().optional(),
      where: z.string().optional(),
    }),
  ),
});

interface LiveTerminal {
  readonly address: string;
  readonly name?: string | undefined;
  readonly state: string;
  readonly status?: string | undefined;
  readonly template?: string | undefined;
  readonly where?: string | undefined;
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
      (terminal.status ?? terminal.template) !== undefined &&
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

export type { AgentCounts, LiveTerminal };
export { collectAgents };

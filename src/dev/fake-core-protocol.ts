import type { DevHerdrFixture, DevTerminal } from "./scenarios.ts";
import { z } from "zod";

const FAKE_CORE_VERSION = "0.1.23";
const FAKE_CORE_ID = "00000000000000000000000000000001";
const FAKE_CORE_NAME = "cockpit-dev";
const DEFAULT_UID = 501;
const RPC_ERROR_CODE = -32_000;

const FAKE_CORE_FEATURES = [
  "framed",
  "attach",
  "events",
  "status",
  "shell",
  "resize_notifications",
  "automatic_input",
  "restart_environment",
  "put_chunks",
] as const;

const FAKE_CORE_METHODS = [
  "hello",
  "server.status",
  "server.stop",
  "server.restart",
  "terminal.run",
  "templates.list",
  "terminal.list",
  "terminal.get",
  "terminal.kill",
  "terminal.rm",
  "terminal.keep",
  "terminal.label",
  "terminal.read",
  "terminal.attach",
  "terminal.send",
  "terminal.wait",
  "terminal.keys",
  "terminal.interrupt",
  "terminal.put",
  "terminal.put_begin",
  "terminal.put_chunk",
  "terminal.put_finish",
  "terminal.put_abort",
  "machine.exec",
  "file.read",
  "file.write",
  "file.edit",
  "doc.get",
  "doc.set",
  "events.subscribe",
  "machine.add",
  "machine.list",
  "machine.connect",
  "machine.rename",
  "machine.rm",
  "rpc.discover",
] as const;

const jsonRpcRequestSchema = z
  .object({
    id: z.unknown().optional(),
    jsonrpc: z.unknown().optional(),
    method: z.string().optional(),
    params: z.record(z.string(), z.unknown()).readonly().optional(),
  })
  .readonly();

interface JsonRpcRequest {
  readonly id?: unknown;
  readonly jsonrpc?: unknown;
  readonly method?: string | undefined;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

type JsonRpcResponse =
  | {
      readonly id: unknown;
      readonly jsonrpc: "2.0";
      readonly result: unknown;
    }
  | {
      readonly id: unknown;
      readonly jsonrpc: "2.0";
      readonly error: {
        readonly code: number;
        readonly data: { readonly kind: string };
        readonly message: string;
      };
    };

function rpcOk(id: unknown, result: unknown): JsonRpcResponse {
  return { id, jsonrpc: "2.0", result };
}

function rpcError(id: unknown, kind: string, message: string): JsonRpcResponse {
  return {
    error: { code: RPC_ERROR_CODE, data: { kind }, message },
    id,
    jsonrpc: "2.0",
  };
}

function buildHelloResult(framed: boolean): Readonly<Record<string, unknown>> {
  return {
    core: { id: FAKE_CORE_ID, name: FAKE_CORE_NAME },
    features: [...FAKE_CORE_FEATURES],
    framed,
    generation: 1,
    keeps_running_after_logout: null,
    login_session: {
      gui: true,
      id: 1,
      user: process.getuid?.() ?? DEFAULT_UID,
    },
    logout_linger_user: null,
    methods: [...FAKE_CORE_METHODS],
    version: FAKE_CORE_VERSION,
  };
}

function buildServerStatus(
  terminals: readonly DevTerminal[],
): Readonly<Record<string, unknown>> {
  return {
    core: { id: FAKE_CORE_ID, name: FAKE_CORE_NAME },
    holders: 0,
    live: terminals.filter((term) => term.state === "live").length,
    pid: process.pid,
    terminals: terminals.length,
    uptime_s: 1,
    version: FAKE_CORE_VERSION,
  };
}

function formatTerminalForList(
  term: DevTerminal,
): Readonly<Record<string, unknown>> {
  return {
    address: term.address,
    agent: term.status?.app ?? term.template ?? term.argv[0] ?? "shell",
    cwd: term.cwd,
    labels: term.labels,
    ...(term.parent === undefined ? {} : { parent: term.parent }),
    state: term.state,
    ...(term.status === null || term.status === undefined
      ? {}
      : { status: term.status.state }),
    title: term.title ?? "",
    turn: term.turn ?? 0,
  };
}

function handleFakeCoreOneShot(
  args: readonly string[],
  fixture: DevHerdrFixture,
): string {
  const [first, second] = args;
  if (first === "--version" || first === "-V") {
    return `hc ${FAKE_CORE_VERSION}\n`;
  }
  if (first === "update") {
    return `${JSON.stringify({
      current: FAKE_CORE_VERSION,
      latest: FAKE_CORE_VERSION,
      update_available: false,
    })}\n`;
  }
  if (first === "machine" && second === "ls") {
    return `${JSON.stringify({ machines: [] })}\n`;
  }
  if (first === "ls") {
    return `${JSON.stringify({
      hidden_finished: 0,
      terminals: fixture.terminals.map(formatTerminalForList),
    })}\n`;
  }
  return "{}\n";
}

function parseRpcText(text: string): JsonRpcRequest | null {
  try {
    const parsed = jsonRpcRequestSchema.safeParse(JSON.parse(text) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type { JsonRpcRequest, JsonRpcResponse };
export {
  FAKE_CORE_VERSION,
  buildHelloResult,
  buildServerStatus,
  handleFakeCoreOneShot,
  parseRpcText,
  rpcError,
  rpcOk,
};

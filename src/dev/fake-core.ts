import type { DevHerdrFixture, DevTerminal } from "./scenarios.ts";
import type { JsonRpcRequest, JsonRpcResponse } from "./fake-core-protocol.ts";
import {
  buildHelloResult,
  buildServerStatus,
  handleFakeCoreOneShot,
  parseRpcText,
  rpcError,
  rpcOk,
} from "./fake-core-protocol.ts";
import { buildHerdrAppDoc, devHerdrSchema } from "./scenarios.ts";
import {
  concatBytes,
  decodeFrames,
  encodeFrame,
  writeAllSync,
} from "./wire.ts";
import { EXIT } from "../contracts.ts";
import type { ReadonlyBytes } from "./wire.ts";
import { readFileSync } from "node:fs";

const RPC_CHANNEL = 0;
const RPC_KIND = 0;
const EVENTS_CHANNEL = 1;
const FIRST_ATTACH_CHANNEL = 2;
const NEWLINE_BYTE = 10;

interface FakeCoreHandler {
  readonly handleRequest: (request: JsonRpcRequest) => JsonRpcResponse;
}

interface StoredDoc {
  readonly value: unknown;
  readonly version: number;
}

function handleTerminalMethod(
  input: Readonly<{
    id: unknown;
    method: string;
    params: Readonly<Record<string, unknown>>;
    terminals: readonly DevTerminal[];
    allocateChannel: () => number;
  }>,
): JsonRpcResponse {
  if (input.method === "terminal.list") {
    return rpcOk(input.id, { terminals: input.terminals });
  }
  if (input.method === "terminal.get") {
    const target =
      typeof input.params.terminal === "string" ? input.params.terminal : "";
    const found = input.terminals.find((item) => item.address === target);
    return found === undefined
      ? rpcError(input.id, "not_found", `terminal not found: ${target}`)
      : rpcOk(input.id, found);
  }
  if (input.method === "terminal.attach") {
    return rpcOk(input.id, { channel: input.allocateChannel() });
  }
  if (input.method === "terminal.run") {
    return rpcError(
      input.id,
      "refused",
      "dev mode: launching terminal or agent processes is disabled",
    );
  }
  return rpcOk(input.id, {});
}

function handleDocMethod(
  store: Readonly<{
    get: (name: string) => StoredDoc | undefined;
    set: (name: string, doc: StoredDoc) => void;
  }>,
  input: Readonly<{
    id: unknown;
    method: string;
    params: Readonly<Record<string, unknown>>;
  }>,
): JsonRpcResponse {
  const name = typeof input.params.name === "string" ? input.params.name : "";
  if (input.method === "doc.get") {
    return rpcOk(input.id, store.get(name) ?? { value: null, version: 0 });
  }
  const nextVersion = (store.get(name)?.version ?? 0) + 1;
  store.set(name, { value: input.params.value ?? null, version: nextVersion });
  return rpcOk(input.id, { version: nextVersion });
}

interface CoreState {
  readonly allocateChannel: () => number;
  readonly docStore: Readonly<{
    get: (name: string) => StoredDoc | undefined;
    set: (name: string, doc: StoredDoc) => void;
  }>;
  readonly terminals: readonly DevTerminal[];
}

function dispatchRpcMethod(
  state: CoreState,
  request: JsonRpcRequest,
): JsonRpcResponse {
  const id = request.id ?? null;
  const method = request.method ?? "";
  const params = request.params ?? {};
  if (method === "hello") {
    return rpcOk(id, buildHelloResult(params.framed === true));
  }
  if (method === "server.status") {
    return rpcOk(id, buildServerStatus(state.terminals));
  }
  if (method === "events.subscribe") {
    return rpcOk(id, {
      channel: EVENTS_CHANNEL,
      seq: 0,
      terminals: state.terminals,
    });
  }
  if (method === "doc.get" || method === "doc.set") {
    return handleDocMethod(state.docStore, { id, method, params });
  }
  if (method.startsWith("terminal.")) {
    return handleTerminalMethod({
      allocateChannel: state.allocateChannel,
      id,
      method,
      params,
      terminals: state.terminals,
    });
  }
  if (method === "machine.list") {
    return rpcOk(id, { machines: [] });
  }
  return method === "templates.list"
    ? rpcOk(id, { templates: [] })
    : rpcOk(id, {});
}

function createFakeCoreHandler(fixture: DevHerdrFixture): FakeCoreHandler {
  const { spaces, terminals } = fixture;
  const docs = new Map<string, StoredDoc>([
    ["herdr-app", { value: buildHerdrAppDoc(spaces), version: 1 }],
  ]);
  let nextAttachChannel = FIRST_ATTACH_CHANNEL;
  const state: CoreState = {
    allocateChannel: (): number => {
      const channel = nextAttachChannel;
      nextAttachChannel += 1;
      return channel;
    },
    docStore: {
      get: (name: string): StoredDoc | undefined => docs.get(name),
      set: (name: string, doc: StoredDoc): void => {
        docs.set(name, doc);
      },
    },
    terminals,
  };
  return {
    handleRequest: (request: JsonRpcRequest): JsonRpcResponse =>
      dispatchRpcMethod(state, request),
  };
}

function dispatchDecodedFrames(
  handler: FakeCoreHandler,
  frames: readonly {
    readonly channel: number;
    readonly kind: number;
    readonly payload: ReadonlyBytes;
  }[],
): void {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  for (const frame of frames) {
    if (frame.channel === RPC_CHANNEL && frame.kind === RPC_KIND) {
      const bytes = Uint8Array.from(frame.payload);
      const req = parseRpcText(decoder.decode(bytes));
      if (req !== null) {
        const encoded = encoder.encode(
          JSON.stringify(handler.handleRequest(req)),
        );
        writeAllSync(1, encodeFrame(RPC_CHANNEL, RPC_KIND, encoded));
      }
    }
  }
}

function runConnectLoop(fixture: DevHerdrFixture): Promise<number> {
  const handler = createFakeCoreHandler(fixture);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer: Uint8Array = new Uint8Array(0);
  let framed = false;

  const onChunk = (chunk: ReadonlyBytes): void => {
    buffer = concatBytes(buffer, chunk);
    if (!framed) {
      const newline = buffer.indexOf(NEWLINE_BYTE);
      if (newline === -1) {
        return;
      }
      const req = parseRpcText(decoder.decode(buffer.slice(0, newline)));
      buffer = buffer.slice(newline + 1);
      if (req !== null) {
        const resp = handler.handleRequest(req);
        writeAllSync(1, encoder.encode(`${JSON.stringify(resp)}\n`));
      }
      framed = true;
    }
    const decoded = decodeFrames(buffer);
    buffer = decoded.remaining;
    dispatchDecodedFrames(handler, decoded.frames);
  };

  return new Promise((resolve) => {
    process.stdin.on("data", (chunk) => {
      onChunk(
        typeof chunk === "string"
          ? encoder.encode(chunk)
          : new Uint8Array(chunk),
      );
    });
    process.stdin.on("end", () => {
      resolve(EXIT.ok);
    });
    process.stdin.on("error", () => {
      resolve(EXIT.ok);
    });
    process.stdin.resume();
  });
}

function runFakeCoreCli(
  fixturePath: string,
  hcArgs: readonly string[],
): Promise<number> {
  const parsed = devHerdrSchema.safeParse(
    JSON.parse(readFileSync(fixturePath, "utf8")) as unknown,
  );
  if (!parsed.success) {
    return Promise.resolve(EXIT.usage);
  }
  if (hcArgs[0] === "connect") {
    return runConnectLoop(parsed.data);
  }
  writeAllSync(
    1,
    new TextEncoder().encode(handleFakeCoreOneShot(hcArgs, parsed.data)),
  );
  return Promise.resolve(EXIT.ok);
}

export type { FakeCoreHandler };
export type { JsonRpcRequest, JsonRpcResponse } from "./fake-core-protocol.ts";
export type { WireFrame } from "./wire.ts";
export {
  FAKE_CORE_VERSION,
  handleFakeCoreOneShot,
} from "./fake-core-protocol.ts";
export { decodeFrames, encodeFrame } from "./wire.ts";
export { createFakeCoreHandler, runFakeCoreCli };

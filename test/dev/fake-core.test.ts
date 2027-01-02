import {
  createFakeCoreHandler,
  decodeFrames,
  encodeFrame,
  handleFakeCoreOneShot,
} from "../../src/dev/fake-core.ts";
import { describe, expect, test } from "bun:test";
import type { DevScenario } from "../../src/dev/scenarios.ts";
import { loadScenario } from "../../src/dev/scenarios.ts";

function mustLoadNominal(): DevScenario {
  const loaded = loadScenario("nominal", process.cwd());
  if (!loaded.ok) {
    throw new Error(loaded.error);
  }
  return loaded.scenario;
}

describe("fake-core framing and JSON-RPC protocol", () => {
  test("round-trips framed messages across partial and concatenated buffers", () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const frameOne = encodeFrame(0, 0, encoder.encode('{"id":1}'));
    const frameTwo = encodeFrame(1, 1, encoder.encode('{"id":2,"ok":true}'));
    const combined = new Uint8Array([...frameOne, ...frameTwo]);
    const splitAt = frameOne.length + 5;

    const firstPass = decodeFrames(combined.slice(0, splitAt));
    expect(firstPass.frames).toHaveLength(1);
    expect(decoder.decode(firstPass.frames[0]?.payload)).toBe('{"id":1}');
    expect(firstPass.remaining.length).toBe(5);

    const tail = new Uint8Array([
      ...firstPass.remaining,
      ...combined.slice(splitAt),
    ]);
    const secondPass = decodeFrames(tail);
    expect(secondPass.frames).toHaveLength(1);
    expect(secondPass.frames[0]?.channel).toBe(1);
    expect(secondPass.frames[0]?.kind).toBe(1);
    expect(decoder.decode(secondPass.frames[0]?.payload)).toBe(
      '{"id":2,"ok":true}',
    );
    expect(secondPass.remaining.length).toBe(0);
  });

  test("serves scenario spaces, terminals, and sub-agents in memory", () => {
    const nominal = mustLoadNominal();
    const handler = createFakeCoreHandler(nominal.herdr);

    const hello = handler.handleRequest({
      id: 0,
      jsonrpc: "2.0",
      method: "hello",
      params: { framed: true },
    });
    expect("result" in hello && hello.result).toMatchObject({
      framed: true,
      generation: 1,
    });

    const subscribed = handler.handleRequest({
      id: 2,
      jsonrpc: "2.0",
      method: "events.subscribe",
      params: {},
    });
    expect("result" in subscribed).toBe(true);
    if ("result" in subscribed) {
      const result = subscribed.result as {
        channel: number;
        terminals: readonly { address: string; parent: string | null }[];
      };
      expect(result.channel).toBe(1);
      expect(result.terminals).toHaveLength(nominal.herdr.terminals.length);
      expect(result.terminals.some((term) => term.parent === "t1")).toBe(true);
    }
  });

  test("supports in-memory doc.get/doc.set and refuses terminal.run", () => {
    const nominal = mustLoadNominal();
    const handler = createFakeCoreHandler(nominal.herdr);

    const docBefore = handler.handleRequest({
      id: 3,
      jsonrpc: "2.0",
      method: "doc.get",
      params: { name: "herdr-app" },
    });
    expect("result" in docBefore).toBe(true);
    if ("result" in docBefore) {
      const doc = docBefore.result as {
        value: { spaces: readonly unknown[] };
        version: number;
      };
      expect(doc.version).toBe(1);
      expect(doc.value.spaces).toHaveLength(nominal.herdr.spaces.length);
    }

    const docSet = handler.handleRequest({
      id: 4,
      jsonrpc: "2.0",
      method: "doc.set",
      params: { name: "herdr-app", value: { spaces: [] }, version: 1 },
    });
    expect(docSet).toEqual({ id: 4, jsonrpc: "2.0", result: { version: 2 } });

    const refusedRun = handler.handleRequest({
      id: 5,
      jsonrpc: "2.0",
      method: "terminal.run",
      params: { argv: ["claude"], cwd: "/tmp" },
    });
    expect("error" in refusedRun).toBe(true);
  });

  test("handles one-shot hc CLI subcommands offline", () => {
    const nominal = mustLoadNominal();
    expect(handleFakeCoreOneShot(["--version"], nominal.herdr)).toBe(
      "hc 0.1.23\n",
    );
    expect(
      JSON.parse(
        handleFakeCoreOneShot(["machine", "ls", "--json"], nominal.herdr),
      ),
    ).toEqual({ machines: [] });
    const listed = JSON.parse(
      handleFakeCoreOneShot(["ls", "--all", "--json"], nominal.herdr),
    ) as { terminals: readonly unknown[] };
    expect(listed.terminals).toHaveLength(nominal.herdr.terminals.length);
  });
});

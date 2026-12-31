import type { RunTool, ToolResult } from "../../src/process.ts";
import type { Repo } from "../../src/contracts.ts";
import { parseRepo } from "../../src/contracts.ts";

type Responder = (argv: readonly string[]) => ToolResult | undefined;

const ok = (stdout: string): ToolResult => ({ kind: "ok", stderr: "", stdout });

const failed = (code: number, stderr: string): ToolResult => ({
  code,
  kind: "failed",
  stderr,
  stdout: "",
});

const fixture = (path: string): Promise<string> =>
  Bun.file(`fixtures/${path}`).text();

function repoOf(name: string): Repo {
  const repo = parseRepo(name);
  if (repo === null) {
    throw new Error(`invalid repository ${name}`);
  }
  return repo;
}

function fakeTool(responders: readonly Responder[]): {
  readonly calls: readonly (readonly string[])[];
  readonly runTool: RunTool;
} {
  const calls: string[][] = [];
  const runTool: RunTool = (argv) => {
    calls.push([...argv]);
    for (const responder of responders) {
      const result = responder(argv);
      if (result !== undefined) {
        return Promise.resolve(result);
      }
    }
    return Promise.reject(new Error(`unexpected tool call: ${argv.join(" ")}`));
  };
  return { calls, runTool };
}

const when =
  (prefix: readonly string[], result: ToolResult): Responder =>
  (argv) =>
    prefix.every((part, index) => argv[index] === part) ? result : undefined;

export { failed, fakeTool, fixture, ok, repoOf, when };

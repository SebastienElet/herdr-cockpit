import type { Io, Tool } from "./tool.ts";
import { EXIT } from "./contracts.ts";
import { basename } from "node:path";
import { main as issues } from "./issues/main.ts";
import { liveSources } from "./sources.ts";
import { main as overrides } from "./overrides/main.ts";
import packageJson from "../package.json" with { type: "json" };
import { main as reviews } from "./reviews/main.ts";
import { tick } from "./tick/main.ts";
import { main as wt } from "./wt/main.ts";

const TOOLS: Readonly<Record<string, Tool>> = {
  "cockpit-config": overrides,
  "cockpit-tick": tick(liveSources),
  "issues-cli": issues,
  "reviews-cli": reviews,
  wt,
};

const USAGE = `Usage: herdr-cockpit <${Object.keys(TOOLS).join("|")}> [args]
       herdr-cockpit --version
Each tool also runs when the binary is invoked under its name.
`;

function resolveTool(
  invokedAs: string,
  argv: readonly string[],
): { tool: Tool; args: readonly string[] } | null {
  const named = TOOLS[basename(invokedAs)];
  if (named !== undefined) {
    return { args: argv, tool: named };
  }
  const [first = "", ...rest] = argv;
  const sub = TOOLS[first];
  return sub === undefined ? null : { args: rest, tool: sub };
}

function run(
  invokedAs: string,
  argv: readonly string[],
  io: Io,
): Promise<number> {
  if (argv.length === 1 && argv[0] === "--version") {
    io.out(`${packageJson.version}\n`);
    return Promise.resolve(EXIT.ok);
  }
  const resolved = resolveTool(invokedAs, argv);
  if (resolved === null) {
    io.err(USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return resolved.tool(resolved.args, io);
}

export { run };

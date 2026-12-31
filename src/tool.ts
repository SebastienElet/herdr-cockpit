import type { Environment } from "./paths.ts";
import type { RunTool } from "./process.ts";

interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly env: Environment;
  readonly now: () => Date;
  readonly runTool: RunTool;
}

type Tool = (argv: readonly string[], io: Io) => Promise<number>;

export type { Io, Tool };

import type { Io } from "../src/tool.ts";
import type { RunTool } from "../src/process.ts";
import { runTool as realRunTool } from "../src/process.ts";

interface CapturedIo extends Io {
  readonly stdout: () => string;
  readonly stderr: () => string;
}

const unexpectedTool: RunTool = (argv) =>
  Promise.reject(new Error(`unexpected tool call: ${argv.join(" ")}`));

const gitOnlyRunTool: RunTool = (argv, options) => {
  if (argv[0] === "git") {
    return realRunTool(argv, options);
  }
  return unexpectedTool(argv, options);
};

function captureIo(overrides: Partial<Io> = {}): CapturedIo {
  const out: string[] = [];
  const err: string[] = [];
  return {
    env: {},
    err: (text): void => {
      err.push(text);
    },
    now: () => new Date("2026-12-31T22:30:00Z"),
    out: (text): void => {
      out.push(text);
    },
    runTool: unexpectedTool,
    stderr: (): string => err.join(""),
    stdout: (): string => out.join(""),
    ...overrides,
  };
}

export type { CapturedIo };
export { captureIo, gitOnlyRunTool, unexpectedTool };

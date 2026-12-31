import { run } from "./cli.ts";
import { runTool } from "./process.ts";

const code = await run(
  process.argv0,
  process.argv.slice(Math.max(process.argv.indexOf(Bun.main), 1) + 1),
  {
    env: process.env,
    err: (text) => {
      process.stderr.write(text);
    },
    now: () => new Date(),
    out: (text) => {
      process.stdout.write(text);
    },
    runTool,
  },
);
process.exit(code);

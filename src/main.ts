import { createInterface } from "node:readline/promises";
import { run } from "./cli.ts";
import { runTool } from "./process.ts";

async function confirmInteractive(prompt: string): Promise<boolean> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const rawAnswer = await rl.question(prompt);
    const answer = rawAnswer.trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

const isInteractive = process.stdin.isTTY && process.stderr.isTTY;

const code = await run(
  process.argv0,
  process.argv.slice(Math.max(process.argv.indexOf(Bun.main), 1) + 1),
  {
    ...(isInteractive ? { confirm: confirmInteractive } : {}),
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

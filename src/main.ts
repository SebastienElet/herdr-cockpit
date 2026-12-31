import { run } from "./cli.ts";

const { code, out } = run(Bun.argv.slice(Bun.argv.indexOf(Bun.main) + 1));
(code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
process.exit(code);

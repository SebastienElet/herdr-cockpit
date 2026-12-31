import packageJson from "../package.json" with { type: "json" };

const USAGE = "Usage: herdr-cockpit --version";
const EXIT_OK = 0;
const EXIT_USAGE = 2;

export function run(argv: readonly string[]): { code: number; out: string } {
  if (argv.length === 1 && argv[0] === "--version") {
    return { code: EXIT_OK, out: packageJson.version };
  }
  return { code: EXIT_USAGE, out: USAGE };
}

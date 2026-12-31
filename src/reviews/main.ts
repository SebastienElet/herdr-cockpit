import { EXIT, parseRepo, timestamp } from "../contracts.ts";
import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import { getPullRequest, listReviews } from "./index.ts";
import type { RepoConfig } from "../config.ts";
import { loadConfig } from "../config.ts";
import { parseArgs } from "node:util";
import { resolvePaths } from "../paths.ts";

const USAGE = `Usage: reviews-cli list --repo <owner/name> --json
       reviews-cli list --all --json
       reviews-cli get --repo <owner/name> --number <n> --json
`;
const UNREACHABLE = new Set(["auth", "source", "timeout"]);
const ARGUMENTS = {
  allowPositionals: true,
  options: {
    all: { type: "boolean" },
    json: { type: "boolean" },
    number: { type: "string" },
    repo: { type: "string" },
  },
  strict: true,
} as const;

type Command =
  | { readonly kind: "list"; readonly repo: Repo | "all" }
  | { readonly kind: "get"; readonly repo: Repo; readonly number: number };

function parseCommand(argv: readonly string[]): Command | null {
  let parsed: ReturnType<typeof parseArgs<typeof ARGUMENTS>> | null = null;
  try {
    parsed = parseArgs({ ...ARGUMENTS, args: [...argv] });
  } catch {
    return null;
  }
  const { positionals, values } = parsed;
  const repo = parseRepo(values.repo ?? "");
  const number = Number(values.number);
  const [verb, ...extra] = positionals;
  const all = values.all === true;
  if (extra.length > 0) {
    return null;
  }
  if (
    verb === "list" &&
    all !== (repo !== null) &&
    values.number === undefined
  ) {
    return { kind: "list", repo: repo ?? "all" };
  }
  const validNumber = Number.isSafeInteger(number) && number > 0;
  return verb === "get" && repo !== null && validNumber && !all
    ? { kind: "get", number, repo }
    : null;
}

function exitCode(result: Envelope<PullRequestItem>, sources: number): number {
  if (result.complete) {
    return EXIT.ok;
  }
  const unreachable = new Set(
    result.errors
      .filter((error) => UNREACHABLE.has(error.code))
      .map((error) => error.source),
  );
  const allDown = unreachable.size >= sources && result.items.length === 0;
  return allDown ? EXIT.source : EXIT.partial;
}

type Repos = readonly (readonly [Repo, RepoConfig])[];

async function listAll(
  repos: Repos,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const envelopes = await Promise.all(
    repos.map(([repo, repoConfig]) => listReviews(repo, repoConfig, io)),
  );
  return {
    complete: envelopes.every((each) => each.complete),
    errors: envelopes.flatMap((each) => each.errors),
    items: envelopes.flatMap((each) => each.items),
    observed_at: timestamp(io.now()),
    source: "forge:*",
    v: 1,
  };
}

function execute(
  command: Command,
  repos: Repos,
  io: Io,
): Promise<Envelope<PullRequestItem>> | string {
  if (command.repo === "all") {
    return listAll(repos, io);
  }
  const repoConfig = repos.find(([repo]) => repo === command.repo)?.[1];
  if (repoConfig === undefined) {
    return `reviews-cli: ${command.repo} is not configured in config.toml\n`;
  }
  return command.kind === "get"
    ? getPullRequest({ ...command, config: repoConfig }, io)
    : listReviews(command.repo, repoConfig, io);
}

const main: Tool = async (argv, io) => {
  const command = parseCommand(argv);
  if (command === null) {
    io.err(USAGE);
    return EXIT.usage;
  }
  const loaded = loadConfig(resolvePaths(io.env).config);
  if (!loaded.ok) {
    io.err(`reviews-cli: ${loaded.error}\n`);
    return EXIT.usage;
  }
  const repos: Repos = [...loaded.config.repos];
  const pending = execute(command, repos, io);
  if (typeof pending === "string") {
    io.err(pending);
    return EXIT.usage;
  }
  const result = await pending;
  io.out(`${JSON.stringify(result)}\n`);
  const sources = command.repo === "all" ? repos.length : 1;
  return exitCode(result, sources);
};

export { main };

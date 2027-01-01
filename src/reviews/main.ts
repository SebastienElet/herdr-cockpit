import { EXIT, parseRepo, timestamp } from "../contracts.ts";
import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import { getPullRequest, listMyPullRequests, listReviews } from "./index.ts";
import type { RepoConfig } from "../config.ts";
import { loadConfig } from "../config.ts";
import { parseArgs } from "node:util";
import { resolvePaths } from "../paths.ts";

const USAGE = `Usage: reviews-cli list (--repo <owner/name> | --all) [--mine] --json
       reviews-cli get --repo <owner/name> --number <n> --json
`;
const UNREACHABLE = new Set(["auth", "source", "timeout"]);
const OPTIONS = {
  all: { type: "boolean" },
  json: { type: "boolean" },
  mine: { type: "boolean" },
  number: { type: "string" },
  repo: { type: "string" },
} as const;

type Command = Readonly<{
  verb: string;
  repo: Repo | null;
  number: number;
  mine: boolean;
}>;
type Repos = readonly (readonly [Repo, RepoConfig])[];

function parseCommand(argv: readonly string[]): Command | null {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      args: [...argv],
      options: OPTIONS,
      strict: true,
    });
    const [verb = "", ...extra] = positionals;
    const repo = parseRepo(values.repo ?? "");
    const number = Number(values.number ?? Number.NaN);
    const mine = values.mine === true;
    const list =
      verb === "list" &&
      (values.all === true) !== (repo !== null) &&
      Number.isNaN(number);
    const get =
      verb === "get" &&
      repo !== null &&
      Number.isSafeInteger(number) &&
      number > 0 &&
      values.all !== true &&
      !mine;
    return extra.length === 0 && (list || get)
      ? { mine, number, repo, verb }
      : null;
  } catch {
    return null;
  }
}

async function collect(
  command: Command,
  repos: Repos,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const selected = repos.filter(
    ([repo]) => command.repo === null || repo === command.repo,
  );
  const envelopes = await Promise.all(
    selected.map(([repo, config]) => {
      if (command.verb === "get") {
        return getPullRequest({ config, number: command.number, repo }, io);
      }
      return command.mine
        ? listMyPullRequests(repo, config, io)
        : listReviews(repo, config, io);
    }),
  );
  const [only] = envelopes;
  return command.repo !== null && only !== undefined
    ? only
    : {
        complete: envelopes.every((each) => each.complete),
        errors: envelopes.flatMap((each) => each.errors),
        items: envelopes.flatMap((each) => each.items),
        observed_at: timestamp(io.now()),
        source: "forge:*",
        v: 1,
      };
}

const main: Tool = async (argv, io) => {
  const command = parseCommand(argv);
  const loaded =
    command === null ? null : loadConfig(resolvePaths(io.env).config);
  const repos: Repos = loaded?.ok === true ? [...loaded.config.repos] : [];
  const target = command?.repo ?? null;
  const unknown = target !== null && !repos.some(([repo]) => repo === target);
  if (command === null || loaded?.ok !== true || unknown) {
    const reason =
      loaded?.ok === false
        ? loaded.error
        : `${target ?? ""} is not configured in config.toml`;
    io.err(command === null ? USAGE : `reviews-cli: ${reason}\n`);
    return EXIT.usage;
  }
  const result = await collect(command, repos, io);
  io.out(`${JSON.stringify(result)}\n`);
  const down = new Set(
    result.errors
      .filter((error) => UNREACHABLE.has(error.code))
      .map((error) => error.source),
  );
  const sources = command.repo === null ? repos.length : 1;
  if (result.complete) {
    return EXIT.ok;
  }
  return down.size >= sources && result.items.length === 0
    ? EXIT.source
    : EXIT.partial;
};

export { main };

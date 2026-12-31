import { EXIT, parseRepo, timestamp } from "../contracts.ts";
import type { Envelope, Repo, TicketItem } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import { listTickets } from "./index.ts";
import { loadConfig } from "../config.ts";
import { resolvePaths } from "../paths.ts";

const USAGE = "Usage: issues-cli list (--repo <owner/name> | --all) --json\n";

type Selection = { readonly all: true } | { readonly repo: Repo } | null;
type Tickets = Envelope<TicketItem>;

function select(argv: readonly string[]): Selection {
  const [command, ...flags] = argv;
  if (command !== "list" || !flags.includes("--json")) {
    return null;
  }
  const [option, value, ...extra] = flags.filter((flag) => flag !== "--json");
  if (extra.length > 0) {
    return null;
  }
  if (option === "--all" && value === undefined) {
    return { all: true };
  }
  const repo = option === "--repo" ? parseRepo(value ?? "") : null;
  return repo === null ? null : { repo };
}

function exitCode(results: readonly Tickets[]): number {
  const errors = results.flatMap((result) => result.errors);
  if (errors.length === 0) {
    return EXIT.ok;
  }
  const fetched = results.some((result) =>
    result.errors.every((error) => error.code === "partial"),
  );
  if (fetched) {
    return EXIT.partial;
  }
  if (errors.every((error) => error.code === "invalid_config")) {
    return EXIT.usage;
  }
  return errors.some((error) => error.code !== "schema")
    ? EXIT.source
    : EXIT.partial;
}

function merge(results: readonly Tickets[], io: Io): Tickets {
  return {
    complete: results.every((result) => result.complete),
    errors: results.flatMap((result) => result.errors),
    items: results.flatMap((result) => result.items),
    observed_at: timestamp(io.now()),
    source: "tracker:all",
    v: 1,
  };
}

const main: Tool = async (argv, io) => {
  const selection = select(argv);
  if (selection === null) {
    io.err(USAGE);
    return EXIT.usage;
  }
  const loaded = loadConfig(resolvePaths(io.env).config);
  if (!loaded.ok) {
    io.err(`${loaded.error}\n`);
    return EXIT.usage;
  }
  const pending: Promise<Tickets>[] = [];
  for (const [repo, config] of loaded.config.repos) {
    if ("all" in selection || repo === selection.repo) {
      pending.push(listTickets(repo, config, io));
    }
  }
  if ("repo" in selection && pending.length === 0) {
    io.err(`issues-cli: ${selection.repo} is not configured\n`);
    return EXIT.usage;
  }
  const results = await Promise.all(pending);
  const published = "repo" in selection ? results[0] : merge(results, io);
  io.out(`${JSON.stringify(published)}\n`);
  return exitCode(results);
};

export { main };

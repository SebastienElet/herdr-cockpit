import { EXIT, parseRepo, parseSha, timestamp } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import type { Repo, Sha } from "../contracts.ts";
import { listCheckouts, resolveRepo } from "./git.ts";
import type { EnsureRequest } from "./ensure.ts";
import { ensureWorktree } from "./ensure.ts";
import { loadConfig } from "../config.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";

const USAGE = `Usage: wt list --repo <owner/name> --json
       wt ensure --repo <owner/name> --branch <branch> --json
       wt ensure --repo <owner/name> --pr <number> --sha <full_sha> --json
`;

type ParsedArgs =
  | { readonly verb: "list"; readonly repo: Repo }
  | { readonly verb: "ensure"; readonly repo: Repo; readonly branch: string }
  | {
      readonly verb: "ensure";
      readonly repo: Repo;
      readonly pr: number;
      readonly sha: Sha;
    };

interface EnvelopeBody {
  readonly source: string;
  readonly complete: boolean;
  readonly items: readonly unknown[];
  readonly errors: readonly {
    readonly code: string;
    readonly message: string;
    readonly source: string;
  }[];
}

function flagValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function parseEnsure(repo: Repo, flags: readonly string[]): ParsedArgs | null {
  const branch = flagValue(flags, "--branch");
  const prRaw = flagValue(flags, "--pr");
  const shaRaw = flagValue(flags, "--sha");
  if (
    branch !== undefined &&
    branch !== "" &&
    prRaw === undefined &&
    shaRaw === undefined
  ) {
    return { branch, repo, verb: "ensure" };
  }
  const pr = prRaw === undefined ? Number.NaN : Number(prRaw);
  const sha = shaRaw === undefined ? null : parseSha(shaRaw);
  if (branch === undefined && Number.isInteger(pr) && pr >= 1 && sha !== null) {
    return { pr, repo, sha, verb: "ensure" };
  }
  return null;
}

function parseArgs(argv: readonly string[]): ParsedArgs | null {
  const [verb, ...flags] = argv;
  if ((verb !== "list" && verb !== "ensure") || !flags.includes("--json")) {
    return null;
  }
  const repo = parseRepo(flagValue(flags, "--repo") ?? "");
  if (repo === null) {
    return null;
  }
  return verb === "list" ? { repo, verb } : parseEnsure(repo, flags);
}

function writeEnvelope(io: Io, payload: EnvelopeBody): void {
  io.out(
    `${JSON.stringify({
      complete: payload.complete,
      errors: payload.errors,
      items: payload.items,
      observed_at: timestamp(io.now()),
      source: payload.source,
      v: 1,
    })}\n`,
  );
}

async function runList(repo: Repo, checkout: string, io: Io): Promise<number> {
  const source = `wt:${repo}`;
  const info = await resolveRepo(checkout, io);
  if (typeof info === "string") {
    writeEnvelope(io, {
      complete: false,
      errors: [{ code: "source", message: info, source }],
      items: [],
      source,
    });
    return EXIT.source;
  }
  const checkouts = await listCheckouts(info, io);
  if (typeof checkouts === "string") {
    writeEnvelope(io, {
      complete: false,
      errors: [{ code: "source", message: checkouts, source }],
      items: [],
      source,
    });
    return EXIT.source;
  }
  writeEnvelope(io, { complete: true, errors: [], items: checkouts, source });
  return EXIT.ok;
}

function buildEnsureRequest(
  parsed: Extract<ParsedArgs, { verb: "ensure" }>,
  checkout: string,
): EnsureRequest {
  return "branch" in parsed
    ? { branch: parsed.branch, checkout, kind: "branch", repo: parsed.repo }
    : {
        checkout,
        kind: "review",
        number: parsed.pr,
        repo: parsed.repo,
        sha: parsed.sha,
      };
}

async function runEnsure(
  parsed: Extract<ParsedArgs, { verb: "ensure" }>,
  checkout: string,
  io: Io,
): Promise<number> {
  const source = `wt:${parsed.repo}`;
  const database = openRegistry(resolvePaths(io.env).registry);
  try {
    const result = await ensureWorktree(
      buildEnsureRequest(parsed, checkout),
      io,
      database,
    );
    if (result.ok) {
      writeEnvelope(io, {
        complete: true,
        errors: [],
        items: [
          { created: result.created, path: result.path, repo: parsed.repo },
        ],
        source,
      });
      return EXIT.ok;
    }
    writeEnvelope(io, {
      complete: false,
      errors: [{ code: result.code, message: result.message, source }],
      items: [],
      source,
    });
    return result.code === "conflict" ? EXIT.conflict : EXIT.source;
  } finally {
    database.close();
  }
}

const main: Tool = (argv, io) => {
  const parsed = parseArgs(argv);
  if (parsed === null) {
    io.err(USAGE);
    return Promise.resolve(EXIT.usage);
  }
  const loaded = loadConfig(resolvePaths(io.env).config);
  if (!loaded.ok) {
    io.err(`wt: ${loaded.error}\n`);
    return Promise.resolve(EXIT.usage);
  }
  const repoConfig = loaded.config.repos.get(parsed.repo);
  if (repoConfig === undefined) {
    io.err(`wt: ${parsed.repo} is not configured\n`);
    return Promise.resolve(EXIT.usage);
  }
  return parsed.verb === "list"
    ? runList(parsed.repo, repoConfig.checkout, io)
    : runEnsure(parsed, repoConfig.checkout, io);
};

export { main };

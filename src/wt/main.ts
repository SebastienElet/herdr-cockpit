import { EXIT, parseRepo, parseSha, timestamp } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import type { Repo, Sha } from "../contracts.ts";
import { listCheckouts, resolveRepo } from "./git.ts";
import type { EnsureRequest } from "./ensure.ts";
import { ensureWorktree } from "./ensure.ts";
import { loadConfig } from "../config.ts";
import { resolvePaths } from "../paths.ts";
import { runPruneForTargets } from "./prune-runner.ts";

const USAGE = `Usage: wt list --repo <owner/name> --json
       wt ensure --repo <owner/name> --branch <branch> --json
       wt ensure --repo <owner/name> --pr <number> --sha <full_sha> --json
       wt prune --auto [--dry-run] [--repo <owner/name>] --json
`;

const LIST_FLAGS = new Set(["--repo", "--json"]);
const ENSURE_FLAGS = new Set(["--repo", "--branch", "--pr", "--sha", "--json"]);
const PRUNE_FLAGS = new Set(["--auto", "--dry-run", "--repo", "--json"]);
const VALUE_FLAGS = new Set(["--repo", "--branch", "--pr", "--sha"]);

type ParsedArgs =
  | { readonly verb: "list"; readonly repo: Repo }
  | { readonly verb: "ensure"; readonly repo: Repo; readonly branch: string }
  | {
      readonly verb: "ensure";
      readonly repo: Repo;
      readonly pr: number;
      readonly sha: Sha;
    }
  | {
      readonly verb: "prune";
      readonly repo: Repo | null;
      readonly dryRun: boolean;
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

function parseFlags(
  flags: readonly string[],
  allowed: ReadonlySet<string>,
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < flags.length) {
    const flag = flags[index] ?? "";
    if (!allowed.has(flag) || values.has(flag)) {
      return null;
    }
    if (VALUE_FLAGS.has(flag)) {
      const next = flags[index + 1];
      if (next === undefined || next === "" || next.startsWith("--")) {
        return null;
      }
      values.set(flag, next);
      index += 1;
    } else {
      values.set(flag, "true");
    }
    index += 1;
  }
  return values;
}

function parseEnsure(
  repo: Repo,
  values: ReadonlyMap<string, string>,
): ParsedArgs | null {
  const branch = values.get("--branch");
  const prRaw = values.get("--pr");
  const shaRaw = values.get("--sha");
  if (branch !== undefined && prRaw === undefined && shaRaw === undefined) {
    return { branch, repo, verb: "ensure" };
  }
  const pr = prRaw === undefined ? Number.NaN : Number(prRaw);
  const sha = shaRaw === undefined ? null : parseSha(shaRaw);
  if (branch === undefined && Number.isInteger(pr) && pr >= 1 && sha !== null) {
    return { pr, repo, sha, verb: "ensure" };
  }
  return null;
}

function parsePrune(values: ReadonlyMap<string, string>): ParsedArgs | null {
  if (!values.has("--auto")) {
    return null;
  }
  const rawRepo = values.get("--repo");
  if (rawRepo === undefined) {
    return { dryRun: values.has("--dry-run"), repo: null, verb: "prune" };
  }
  const repo = parseRepo(rawRepo);
  return repo === null
    ? null
    : { dryRun: values.has("--dry-run"), repo, verb: "prune" };
}

function allowedFlagsFor(
  verb: "list" | "ensure" | "prune",
): ReadonlySet<string> {
  if (verb === "list") {
    return LIST_FLAGS;
  }
  return verb === "ensure" ? ENSURE_FLAGS : PRUNE_FLAGS;
}

function parseArgs(argv: readonly string[]): ParsedArgs | null {
  const [verb, ...flags] = argv;
  if (verb !== "list" && verb !== "ensure" && verb !== "prune") {
    return null;
  }
  const values = parseFlags(flags, allowedFlagsFor(verb));
  if (values === null || !values.has("--json")) {
    return null;
  }
  if (verb === "prune") {
    return parsePrune(values);
  }
  const repo = parseRepo(values.get("--repo") ?? "");
  if (repo === null) {
    return null;
  }
  return verb === "list" ? { repo, verb } : parseEnsure(repo, values);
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
  const result = await ensureWorktree(buildEnsureRequest(parsed, checkout), io);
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
}

async function runPrune(
  parsed: Extract<ParsedArgs, { verb: "prune" }>,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`wt: ${loaded.error}\n`);
    return EXIT.usage;
  }
  const targets =
    parsed.repo === null
      ? [...loaded.config.repos]
      : [...loaded.config.repos].filter(([repo]) => repo === parsed.repo);
  if (parsed.repo !== null && targets.length === 0) {
    io.err(`wt: ${parsed.repo} is not configured\n`);
    return EXIT.usage;
  }
  const { errors, items } = await runPruneForTargets(targets, {
    dryRun: parsed.dryRun,
    io,
    lockPath: paths.lock,
    registryPath: paths.registry,
    stateDirectory: paths.stateDirectory,
  });
  writeEnvelope(io, {
    complete: errors.length === 0,
    errors,
    items,
    source: parsed.repo === null ? "wt:all" : `wt:${parsed.repo}`,
  });
  return errors.length === 0 ? EXIT.ok : EXIT.partial;
}

const main: Tool = (argv, io) => {
  const parsed = parseArgs(argv);
  if (parsed === null) {
    io.err(USAGE);
    return Promise.resolve(EXIT.usage);
  }
  if (parsed.verb === "prune") {
    return runPrune(parsed, io);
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

import type { Config, FeedbackConfig, RepoConfig } from "../config.ts";
import type { Database } from "bun:sqlite";
import type { Repo } from "../contracts.ts";
import { openRegistryReadOnly } from "../registry.ts";
import { parseRepo } from "../contracts.ts";
import { z } from "zod";

const MAX_PINNED = 20;
const MAX_REPO_LENGTH = 100;
const PROTECTED_KEYS = new Set(["public", "trusted"]);
const REPO_KEY_PATTERN = /^repo\.(?<repo>[^/]+\/.+)\.(?<field>[a-z_]+)$/u;
const REPO_VALUE_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;

const countSchema = z.int().min(0);
const flagSchema = z.boolean();
const pinnedSchema = z.array(z.string().min(1)).max(MAX_PINNED);
const feedbackModeSchema = z.enum(["manual", "auto"]);
const feedbackRepoSchema = z
  .string()
  .max(MAX_REPO_LENGTH)
  .regex(REPO_VALUE_PATTERN);

const lockedOffSchema = z.literal(false, {
  error: "auto_review stays off on public or untrusted repos",
});

const lockedRebaseOffSchema = z.literal(false, {
  error: "auto_rebase stays off on untrusted repos",
});

const lockedMergeOffSchema = z.literal(false, {
  error: "auto_merge stays off on bitbucket repos",
});

const GLOBAL_KEYS = new Map<string, z.ZodType>([
  ["feedback.harness_repo", feedbackRepoSchema],
  ["feedback.mode", feedbackModeSchema],
  ["max_active", countSchema],
  ["paused", flagSchema],
  ["pinned_ids", pinnedSchema],
]);

const REPO_KEYS = new Map<string, z.ZodType>([
  ["auto_merge", flagSchema],
  ["auto_rebase", flagSchema],
  ["auto_review", flagSchema],
  ["auto_tickets", flagSchema],
  ["max_active", countSchema],
]);

interface EffectiveRepo extends RepoConfig {
  readonly overridden: readonly string[];
}

interface EffectiveConfig {
  readonly feedback?: FeedbackConfig | undefined;
  readonly paused: boolean;
  readonly max_active: number;
  readonly pinned_ids: readonly string[];
  readonly repos: ReadonlyMap<Repo, EffectiveRepo>;
}

type KeyCheck =
  | { readonly ok: true; readonly schema: z.ZodType }
  | { readonly ok: false; readonly protected: boolean; readonly error: string };

function reviewable(repo: RepoConfig | undefined): boolean {
  return repo !== undefined && !repo.public && repo.trusted;
}

function rebaseable(repo: RepoConfig | undefined): boolean {
  return repo !== undefined && repo.trusted;
}

function autoMergeable(repo: RepoConfig | undefined): boolean {
  return repo !== undefined && repo.forge === "github";
}

function refuse(error: string, isProtected = false): KeyCheck {
  return { error, ok: false, protected: isProtected };
}

function checkRepoKey(
  config: Config,
  repoName: string,
  field: string,
): KeyCheck {
  if (PROTECTED_KEYS.has(field)) {
    return refuse(`${field} cannot be overridden`, true);
  }
  const repo = parseRepo(repoName);
  if (repo === null || !config.repos.has(repo)) {
    return refuse(`unknown repo in config.toml: ${repoName}`);
  }
  if (field === "auto_review" && !reviewable(config.repos.get(repo))) {
    return { ok: true, schema: lockedOffSchema };
  }
  if (field === "auto_rebase" && !rebaseable(config.repos.get(repo))) {
    return { ok: true, schema: lockedRebaseOffSchema };
  }
  if (field === "auto_merge" && !autoMergeable(config.repos.get(repo))) {
    return { ok: true, schema: lockedMergeOffSchema };
  }
  const schema = REPO_KEYS.get(field);
  return schema === undefined
    ? refuse(`unsupported repo key: ${field}`)
    : { ok: true, schema };
}

function checkKey(config: Config, key: string): KeyCheck {
  const groups = REPO_KEY_PATTERN.exec(key)?.groups;
  if (groups !== undefined) {
    return checkRepoKey(config, groups.repo ?? "", groups.field ?? "");
  }
  if (PROTECTED_KEYS.has(key)) {
    return refuse(`${key} cannot be overridden`, true);
  }
  const schema = GLOBAL_KEYS.get(key);
  return schema === undefined
    ? refuse(`unsupported key: ${key}`)
    : { ok: true, schema };
}

function readOverrides(database: Database): ReadonlyMap<string, unknown> {
  const rows = database
    .query<{ key: string; value_json: string }, []>(
      "SELECT key, value_json FROM overrides",
    )
    .all();
  return new Map(
    rows.map((row) => {
      const value: unknown = JSON.parse(row.value_json);
      return [row.key, value];
    }),
  );
}

function pick<Value>(
  raw: unknown,
  schema: z.ZodType<Value>,
  fallback: Value,
): Value {
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

function effectiveRepo(
  repo: Repo,
  base: RepoConfig,
  overrides: ReadonlyMap<string, unknown>,
): EffectiveRepo {
  const overridden = [...REPO_KEYS.keys()].filter((field) =>
    overrides.has(`repo.${repo}.${field}`),
  );
  const read = <Value>(
    field: string,
    schema: z.ZodType<Value>,
    fallback: Value,
  ): Value => pick(overrides.get(`repo.${repo}.${field}`), schema, fallback);
  return {
    ...base,
    auto_merge:
      read("auto_merge", flagSchema, base.auto_merge) && autoMergeable(base),
    auto_rebase:
      read("auto_rebase", flagSchema, base.auto_rebase) && rebaseable(base),
    auto_review:
      read("auto_review", flagSchema, base.auto_review) && reviewable(base),
    auto_tickets: read("auto_tickets", flagSchema, base.auto_tickets),
    max_active: read("max_active", countSchema, base.max_active),
    overridden,
  };
}

function effectiveFeedback(
  base: FeedbackConfig,
  overrides: ReadonlyMap<string, unknown>,
): FeedbackConfig {
  const rawHarness = overrides.get("feedback.harness_repo");
  const parsedHarness = feedbackRepoSchema.safeParse(rawHarness);
  const harnessRepo = parsedHarness.success
    ? (parseRepo(parsedHarness.data) ?? base.harness_repo)
    : base.harness_repo;
  const mode = pick(
    overrides.get("feedback.mode"),
    feedbackModeSchema,
    base.mode,
  );
  return {
    cockpit_repo: base.cockpit_repo,
    harness_repo: harnessRepo,
    mode,
  };
}

function effectiveConfig(
  config: Config,
  overrides: ReadonlyMap<string, unknown>,
): EffectiveConfig {
  return {
    feedback: effectiveFeedback(config.feedback, overrides),
    max_active: pick(
      overrides.get("max_active"),
      countSchema,
      config.max_active,
    ),
    paused: pick(overrides.get("paused"), flagSchema, config.paused),
    pinned_ids: pick(overrides.get("pinned_ids"), pinnedSchema, []),
    repos: new Map(
      [...config.repos].map(([repo, base]) => [
        repo,
        effectiveRepo(repo, base, overrides),
      ]),
    ),
  };
}

function readOverridesFromRegistry(
  registryPath: string,
): ReadonlyMap<string, unknown> {
  const database = openRegistryReadOnly(registryPath);
  if (database === null) {
    return new Map();
  }
  try {
    return readOverrides(database);
  } finally {
    database.close();
  }
}

export type { EffectiveConfig, EffectiveRepo, KeyCheck };
export { checkKey, effectiveConfig, readOverrides, readOverridesFromRegistry };

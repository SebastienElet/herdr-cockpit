import type { Repo } from "./contracts.ts";
import { parseRepo } from "./contracts.ts";
import { readFileSync } from "node:fs";
import { z } from "zod";

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const MAX_REPO_LENGTH = 100;
const LINEAR_TEAM_PATTERN = /^[A-Z][A-Z0-9]*$/u;
const DEFAULT_MAX_ACTIVE = 3;
const DEFAULT_NO_PROGRESS_MINUTES = 30;
const DEFAULT_FEEDBACK_COCKPIT_REPO = "SebastienElet/herdr-cockpit";
const DEFAULT_FEEDBACK_MODE = "manual" as const;

type FeedbackMode = "manual" | "auto";

function linearRoutingMatchesTracker(
  repo: Readonly<{ tracker: string; linear?: unknown }>,
): boolean {
  return (repo.tracker === "linear") === (repo.linear !== undefined);
}

const promptsSchema = z
  .strictObject({
    entry_skill: z.string().min(1).optional(),
    fix: z.string().min(1).optional(),
    fix_append: z.string().min(1).optional(),
    review: z.string().min(1).optional(),
    review_append: z.string().min(1).optional(),
    ticket: z.string().min(1).optional(),
    ticket_append: z.string().min(1).optional(),
  })
  .optional();

const repoSchema = z
  .strictObject({
    auto_merge: z.boolean().default(false),
    auto_rebase: z.boolean().default(false),
    auto_review: z.boolean().default(false),
    auto_tickets: z.boolean().default(false),
    checkout: z.string().min(1),
    forge: z.enum(["github", "bitbucket"]),
    linear: z
      .strictObject({
        team: z.string().regex(LINEAR_TEAM_PATTERN),
        workspace: z.string().min(1),
      })
      .optional(),
    max_active: z.int().min(0).default(1),
    preserve_ignored: z.array(z.string().min(1)).default([]),
    product_project: z.string().min(1).optional(),
    prompts: promptsSchema,
    public: z.boolean(),
    review_template: z.string().min(1).optional(),
    ticket_template: z.string().min(1).optional(),
    tracker: z.enum(["github", "linear"]),
    trusted: z.boolean(),
  })
  .refine(linearRoutingMatchesTracker, {
    error:
      'linear = { workspace, team } is required exactly when tracker = "linear"',
    path: ["linear"],
  });

function linearTeamsAreUnique(
  repos: Readonly<
    Record<
      string,
      Readonly<{
        linear?: Readonly<{ team: string; workspace: string }> | undefined;
      }>
    >
  >,
): boolean {
  const routes = Object.values(repos).flatMap((repo) =>
    repo.linear === undefined
      ? []
      : [`${repo.linear.workspace}/${repo.linear.team}`],
  );
  return new Set(routes).size === routes.length;
}

const feedbackSchema = z
  .strictObject({
    cockpit_repo: z
      .string()
      .max(MAX_REPO_LENGTH)
      .regex(REPO_PATTERN)
      .default(DEFAULT_FEEDBACK_COCKPIT_REPO),
    harness_repo: z
      .string()
      .max(MAX_REPO_LENGTH)
      .regex(REPO_PATTERN)
      .optional(),
    mode: z.enum(["manual", "auto"]).default(DEFAULT_FEEDBACK_MODE),
  })
  .optional();

const configSchema = z.strictObject({
  feedback: feedbackSchema,
  max_active: z.int().min(0).default(DEFAULT_MAX_ACTIVE),
  max_launches_per_tick: z.int().min(0).default(1),
  no_progress_minutes: z.int().min(1).default(DEFAULT_NO_PROGRESS_MINUTES),
  paused: z.boolean().default(true),
  repos: z
    .record(z.string().regex(REPO_PATTERN), repoSchema)
    .default({})
    .refine(linearTeamsAreUnique, {
      error: "a Linear workspace/team can route to one repo only",
    }),
});

type RepoPromptsConfig = Readonly<NonNullable<z.infer<typeof promptsSchema>>>;

type RepoConfig = Readonly<
  Omit<
    z.infer<typeof repoSchema>,
    "linear" | "preserve_ignored" | "prompts"
  > & {
    linear?: Readonly<{ team: string; workspace: string }> | undefined;
    preserve_ignored: readonly string[];
    prompts?: RepoPromptsConfig | undefined;
  }
>;

interface FeedbackConfig {
  readonly cockpit_repo: Repo;
  readonly harness_repo: Repo | null;
  readonly mode: FeedbackMode;
}

const PARSED_DEFAULT_COCKPIT_REPO = parseRepo(DEFAULT_FEEDBACK_COCKPIT_REPO);
if (PARSED_DEFAULT_COCKPIT_REPO === null) {
  throw new Error(
    `invalid default feedback cockpit_repo: ${DEFAULT_FEEDBACK_COCKPIT_REPO}`,
  );
}

const DEFAULT_FEEDBACK_CONFIG: FeedbackConfig = {
  cockpit_repo: PARSED_DEFAULT_COCKPIT_REPO,
  harness_repo: null,
  mode: DEFAULT_FEEDBACK_MODE,
};

interface Config {
  readonly feedback: FeedbackConfig;
  readonly paused: boolean;
  readonly max_active: number;
  readonly max_launches_per_tick: number;
  readonly no_progress_minutes: number;
  readonly repos: ReadonlyMap<Repo, RepoConfig>;
}

type ConfigResult =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly error: string };

function parseFeedbackConfig(
  raw: z.infer<typeof feedbackSchema>,
): FeedbackConfig {
  const cockpitRepo =
    parseRepo(raw?.cockpit_repo ?? DEFAULT_FEEDBACK_COCKPIT_REPO) ??
    DEFAULT_FEEDBACK_CONFIG.cockpit_repo;
  const harnessRepo =
    raw?.harness_repo === undefined
      ? null
      : (parseRepo(raw.harness_repo) ?? null);
  return {
    cockpit_repo: cockpitRepo,
    harness_repo: harnessRepo,
    mode: raw?.mode ?? DEFAULT_FEEDBACK_MODE,
  };
}

function parseConfig(text: string): ConfigResult {
  let document: unknown = null;
  try {
    document = Bun.TOML.parse(text);
  } catch (error) {
    return { error: `config.toml: ${String(error)}`, ok: false };
  }
  const parsed = configSchema.safeParse(document);
  if (!parsed.success) {
    return {
      error: `config.toml: ${z.prettifyError(parsed.error)}`,
      ok: false,
    };
  }
  const repos = new Map<Repo, RepoConfig>();
  for (const [name, repo] of Object.entries(parsed.data.repos)) {
    const key = parseRepo(name);
    if (key !== null) {
      repos.set(key, repo);
    }
  }
  const feedback = parseFeedbackConfig(parsed.data.feedback);
  return { config: { ...parsed.data, feedback, repos }, ok: true };
}

function loadConfig(path: string): ConfigResult {
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return { error: `config.toml unreadable: ${String(error)}`, ok: false };
  }
  return parseConfig(text);
}

export type {
  Config,
  ConfigResult,
  FeedbackConfig,
  FeedbackMode,
  RepoConfig,
  RepoPromptsConfig,
};
export { DEFAULT_FEEDBACK_CONFIG, loadConfig, parseConfig };

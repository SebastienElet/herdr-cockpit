import type { EffectiveConfig, EffectiveRepo } from "../overrides/store.ts";
import type { PullRequestItem, Repo, Sha, WorkId } from "../contracts.ts";
import type { Sources, State, StateMyPullRequest } from "./types.ts";
import { effectiveConfig, readOverrides } from "../overrides/store.ts";
import { hasAutoMerge, recordAutoMerge } from "./auto-merge-store.ts";
import type { Io } from "../tool.ts";
import { loadConfig } from "../config.ts";
import { openRegistry } from "../registry.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";
import { timestamp } from "../contracts.ts";
import { withLock } from "../lock.ts";

const MERGE_TIMEOUT_MS = 30_000;
const LOCK_TIMEOUT_SECONDS = 10;
const ACTIVE_RUN_STATES = new Set([
  "reserved",
  "launching",
  "active",
  "uncertain",
]);

function prKey(repo: Repo, number: number): string {
  return `${repo}#${number}`;
}

function activePullRequests(state: State): Readonly<{
  workIds: ReadonlySet<WorkId>;
  prKeys: ReadonlySet<string>;
}> {
  const workIds = new Set<WorkId>();
  const prKeys = new Set<string>();
  for (const run of state.runs) {
    if (ACTIVE_RUN_STATES.has(run.state)) {
      workIds.add(run.work_id);
    }
  }
  for (const ticket of state.tickets) {
    if (ticket.pr !== null && workIds.has(ticket.work_id)) {
      prKeys.add(prKey(ticket.repo, ticket.pr.number));
    }
  }
  return { prKeys, workIds };
}

function isCandidateEligible(
  pr: StateMyPullRequest,
  context: Readonly<{
    effective: EffectiveConfig;
    state: State;
    active: ReturnType<typeof activePullRequests>;
    alreadyMerged: ReadonlySet<WorkId>;
  }>,
): EffectiveRepo | null {
  const repoConfig = context.effective.repos.get(pr.repo);
  const forgeSource = context.state.sources.repos[pr.repo]?.forge;
  const ready =
    repoConfig !== undefined &&
    repoConfig.forge === "github" &&
    repoConfig.auto_merge &&
    forgeSource?.ok === true &&
    forgeSource.complete &&
    pr.forge === "github" &&
    !pr.is_draft &&
    pr.ci === "pass" &&
    pr.mergeable === "mergeable" &&
    pr.codex_review === "clear" &&
    !context.active.workIds.has(pr.work_id) &&
    !context.active.prKeys.has(prKey(pr.repo, pr.number)) &&
    !context.alreadyMerged.has(pr.work_id);
  return ready ? repoConfig : null;
}

function isFreshMergeable(
  fresh: PullRequestItem | undefined,
  expectedSha: Sha,
): fresh is PullRequestItem {
  return (
    fresh !== undefined &&
    fresh.state === "open" &&
    !fresh.is_draft &&
    fresh.head_sha === expectedSha &&
    fresh.ci === "pass" &&
    fresh.mergeable === "mergeable" &&
    fresh.codex_review === "clear"
  );
}

function mergeErrorDetail(result: Awaited<ReturnType<Io["runTool"]>>): string {
  if (result.kind === "failed") {
    return result.stderr.trim() || `exit ${result.code}`;
  }
  if (result.kind === "timeout") {
    return "timeout";
  }
  if (result.kind === "missing") {
    return result.message;
  }
  return "unexpected ok";
}

async function persistAutoMerge(
  pr: StateMyPullRequest,
  fresh: PullRequestItem,
  context: Readonly<{ io: Io; lockPath: string; registryPath: string }>,
): Promise<void> {
  const now = context.io.now();
  await withLock(context.lockPath, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(context.registryPath);
    try {
      recordAutoMerge(
        database,
        {
          head_sha: pr.head_sha,
          merged_at: timestamp(now),
          number: pr.number,
          repo: pr.repo,
          title: fresh.title,
          url: fresh.url,
          work_id: pr.work_id,
        },
        now,
      );
    } finally {
      database.close();
    }
    return Promise.resolve();
  });
}

async function mergeSinglePullRequest(
  pr: StateMyPullRequest,
  repoConfig: EffectiveRepo,
  context: Readonly<{
    sources: Sources;
    io: Io;
    lockPath: string;
    registryPath: string;
  }>,
): Promise<boolean> {
  const { io, sources } = context;
  const envelope = await sources.getPullRequest(
    { config: repoConfig, number: pr.number, repo: pr.repo },
    io,
  );
  const [fresh] = envelope.items;
  if (
    !envelope.complete ||
    envelope.errors.length > 0 ||
    !isFreshMergeable(fresh, pr.head_sha)
  ) {
    return false;
  }
  const merged = await io.runTool(
    [
      "gh",
      "pr",
      "merge",
      String(pr.number),
      "-R",
      pr.repo,
      "--squash",
      "--match-head-commit",
      pr.head_sha,
    ],
    { timeoutMs: MERGE_TIMEOUT_MS },
  );
  if (merged.kind !== "ok") {
    io.err(
      `cockpit-tick auto-merge (${pr.work_id}): ${mergeErrorDetail(merged)}\n`,
    );
    return false;
  }
  await persistAutoMerge(pr, fresh, context);
  return true;
}

function readEffectiveAndMerged(
  config: ReturnType<typeof loadConfig>,
  registryPath: string,
  candidates: readonly StateMyPullRequest[],
): Readonly<{
  effective: EffectiveConfig;
  alreadyMerged: ReadonlySet<WorkId>;
}> | null {
  if (!config.ok) {
    return null;
  }
  const database = openRegistry(registryPath);
  try {
    const effective = effectiveConfig(config.config, readOverrides(database));
    const alreadyMerged = new Set(
      candidates
        .filter((pr) => hasAutoMerge(database, pr.work_id))
        .map((pr) => pr.work_id),
    );
    return { alreadyMerged, effective };
  } finally {
    database.close();
  }
}

async function autoMerge(sources: Sources, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  const state = readPreviousState(paths.state);
  if (!loaded.ok || state === null || state.paused) {
    return 0;
  }
  const candidates = state.my_pull_requests ?? [];
  if (candidates.length === 0) {
    return 0;
  }
  const loadedState = readEffectiveAndMerged(
    loaded,
    paths.registry,
    candidates,
  );
  if (loadedState === null) {
    return 0;
  }
  const active = activePullRequests(state);
  let merged = 0;
  for (const pr of candidates) {
    const repoConfig = isCandidateEligible(pr, {
      active,
      alreadyMerged: loadedState.alreadyMerged,
      effective: loadedState.effective,
      state,
    });
    if (
      repoConfig !== null &&
      (await mergeSinglePullRequest(pr, repoConfig, {
        io,
        lockPath: paths.lock,
        registryPath: paths.registry,
        sources,
      }))
    ) {
      merged += 1;
    }
  }
  return merged;
}

export { autoMerge };

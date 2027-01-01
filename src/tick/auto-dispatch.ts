import type {
  ActivityEntry,
  ActivityReasonCode,
  QueueEntry,
  Sources,
  State,
} from "./types.ts";
import {
  type EffectiveConfig,
  type EffectiveRepo,
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import type { Sha, WorkId } from "../contracts.ts";
import {
  appendActivity,
  indexLastActivityByWorkId,
  recordAutoSkippedIfChanged,
} from "./activity.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { loadConfig } from "../config.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";
import { runLaunchWithOutcome } from "./launch.ts";

const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

type AutoDecision =
  | { readonly action: "launch"; readonly reason: ActivityReasonCode }
  | { readonly action: "skip"; readonly reason: ActivityReasonCode };

function fixHasCodexFindings(entry: QueueEntry, state: State): boolean {
  return (
    state.my_pull_requests?.some(
      (item) =>
        item.work_id === entry.work_id && item.codex_review === "findings",
    ) === true
  );
}

function evaluateRepoPolicy(
  entry: QueueEntry,
  repo: EffectiveRepo,
  state: State,
): AutoDecision {
  if (entry.kind === "review") {
    if (repo.public) {
      return { action: "skip", reason: "public_repo_guard" };
    }
    if (!repo.trusted) {
      return { action: "skip", reason: "untrusted_repo_guard" };
    }
    return repo.auto_review
      ? { action: "launch", reason: "auto_review" }
      : { action: "skip", reason: "auto_review_disabled" };
  }
  if (entry.kind === "fix") {
    if (repo.auto_rebase && repo.trusted) {
      return { action: "launch", reason: "auto_rebase" };
    }
    if (
      repo.auto_merge &&
      repo.forge === "github" &&
      fixHasCodexFindings(entry, state)
    ) {
      return { action: "launch", reason: "auto_codex_fix" };
    }
    return repo.auto_rebase
      ? { action: "skip", reason: "untrusted_repo_guard" }
      : { action: "skip", reason: "auto_rebase_disabled" };
  }
  return repo.auto_tickets
    ? { action: "launch", reason: "auto_tickets" }
    : { action: "skip", reason: "auto_tickets_disabled" };
}

function evaluateQueueEntry(
  input: Readonly<{
    entry: QueueEntry;
    effective: EffectiveConfig;
    state: State;
    budgetExhausted: boolean;
  }>,
): AutoDecision {
  const { budgetExhausted, effective, entry, state } = input;
  if (effective.paused) {
    return { action: "skip", reason: "paused" };
  }
  if (!entry.launchable) {
    return {
      action: "skip",
      reason: entry.wait?.code ?? "source_unavailable",
    };
  }
  const repo = effective.repos.get(entry.repo);
  if (repo === undefined) {
    return { action: "skip", reason: "source_unavailable" };
  }
  const policy = evaluateRepoPolicy(entry, repo, state);
  if (policy.action === "launch" && budgetExhausted) {
    return { action: "skip", reason: "tick_launch_cap_reached" };
  }
  return policy;
}

function fixHeadShaFor(entry: QueueEntry, state: State): Sha | null {
  const mine = state.my_pull_requests?.find(
    (item) => item.work_id === entry.work_id,
  );
  if (mine !== undefined) {
    return mine.head_sha;
  }
  const prNumber = Number(PR_NUMBER_RE.exec(entry.work_id)?.groups?.num ?? "0");
  if (!Number.isInteger(prNumber) || prNumber < 1) {
    return null;
  }
  return (
    state.tickets.find(
      (ticket) => ticket.repo === entry.repo && ticket.pr?.number === prNumber,
    )?.pr?.head_sha ?? null
  );
}

function launchCommandFor(
  entry: QueueEntry,
  state: State,
): Parameters<typeof runLaunchWithOutcome>[0] | null {
  if (entry.kind === "review") {
    const rev = state.reviews.find((item) => item.work_id === entry.work_id);
    if (rev === undefined) {
      return null;
    }
    return { ifSha: rev.head_sha, kind: "review", workId: entry.work_id };
  }
  if (entry.kind === "fix") {
    const sha = fixHeadShaFor(entry, state);
    if (sha === null) {
      return null;
    }
    return { ifSha: sha, kind: "fix", workId: entry.work_id };
  }
  if (entry.kind === "ticket") {
    const ticket = state.tickets.find((item) => item.work_id === entry.work_id);
    if (ticket === undefined) {
      return null;
    }
    return {
      ifUpdatedAt: ticket.updated_at,
      kind: "ticket",
      workId: entry.work_id,
    };
  }
  return null;
}

function skipContextFor(
  entry: QueueEntry,
  state: State,
): Readonly<{ branch?: string | null | undefined; sha?: Sha | null }> {
  if (entry.kind === "review") {
    const rev = state.reviews.find((item) => item.work_id === entry.work_id);
    return { sha: rev?.head_sha ?? null };
  }
  if (entry.kind === "fix") {
    const mine = state.my_pull_requests?.find(
      (item) => item.work_id === entry.work_id,
    );
    return {
      branch: mine?.head_ref ?? null,
      sha: mine?.head_sha ?? fixHeadShaFor(entry, state),
    };
  }
  return {};
}

interface EntryResult {
  readonly launched: boolean;
  readonly written: ActivityEntry | null;
}

function handleSkip(
  input: Readonly<{
    entry: QueueEntry;
    reason: ActivityReasonCode;
    state: State;
    stateDirectory: string;
    latestByWorkId: ReadonlyMap<WorkId, ActivityEntry>;
    now: Readonly<Date>;
  }>,
): EntryResult {
  const ctx = skipContextFor(input.entry, input.state);
  const written = recordAutoSkippedIfChanged({
    input: {
      branch: ctx.branch,
      kind: input.entry.kind,
      reason: input.reason,
      repo: input.entry.repo,
      run_id: null,
      sha: ctx.sha,
      work_id: input.entry.work_id,
    },
    latestByWorkId: input.latestByWorkId,
    now: input.now,
    stateDirectory: input.stateDirectory,
  });
  return { launched: false, written };
}

async function processQueueEntry(
  input: Readonly<{
    entry: QueueEntry;
    effective: EffectiveConfig;
    state: State;
    budgetExhausted: boolean;
    stateDirectory: string;
    latestByWorkId: ReadonlyMap<WorkId, ActivityEntry>;
    sources: Sources;
    io: Io;
  }>,
): Promise<EntryResult> {
  const { entry, io, sources, state, stateDirectory } = input;
  const decision = evaluateQueueEntry(input);
  if (decision.action === "skip") {
    return handleSkip({
      entry,
      latestByWorkId: input.latestByWorkId,
      now: io.now(),
      reason: decision.reason,
      state,
      stateDirectory,
    });
  }
  const command = launchCommandFor(entry, state);
  if (command === null) {
    return { launched: false, written: null };
  }
  const outcome = await runLaunchWithOutcome(command, sources, io);
  if (outcome.code !== EXIT.ok && outcome.code !== EXIT.uncertain) {
    return { launched: false, written: null };
  }
  const written = appendActivity(
    stateDirectory,
    {
      branch: outcome.branch,
      event: "auto_launched",
      kind: entry.kind,
      reason: decision.reason,
      repo: entry.repo,
      run_id: outcome.runId,
      sha: outcome.sha,
      work_id: entry.work_id,
    },
    io.now(),
  );
  return { launched: true, written };
}

async function autoDispatch(sources: Sources, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  const state = readPreviousState(paths.state);
  if (!loaded.ok || state === null || state.queue.length === 0) {
    return 0;
  }
  const budget = loaded.config.max_launches_per_tick;
  const latestByWorkId = indexLastActivityByWorkId(paths.stateDirectory);
  let launched = 0;
  for (const entry of state.queue) {
    const effective = effectiveConfig(
      loaded.config,
      readOverridesFromRegistry(paths.registry),
    );
    const result = await processQueueEntry({
      budgetExhausted: launched >= budget,
      effective,
      entry,
      io,
      latestByWorkId,
      sources,
      state,
      stateDirectory: paths.stateDirectory,
    });
    if (result.written !== null) {
      latestByWorkId.set(result.written.work_id, result.written);
    }
    if (result.launched) {
      launched += 1;
    }
  }
  return launched;
}

export { autoDispatch };

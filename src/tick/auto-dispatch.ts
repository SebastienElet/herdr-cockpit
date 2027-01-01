import {
  type EffectiveConfig,
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import type { QueueEntry, Sources, State } from "./types.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Sha } from "../contracts.ts";
import { loadConfig } from "../config.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";
import { runLaunch } from "./launch.ts";

const PR_NUMBER_RE = /\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;

function fixHasCodexFindings(entry: QueueEntry, state: State): boolean {
  return (
    state.my_pull_requests?.some(
      (item) =>
        item.work_id === entry.work_id && item.codex_review === "findings",
    ) === true
  );
}

function autoEligible(
  entry: QueueEntry,
  effective: EffectiveConfig,
  state: State,
): boolean {
  if (!entry.launchable || effective.paused) {
    return false;
  }
  const repo = effective.repos.get(entry.repo);
  if (repo === undefined) {
    return false;
  }
  if (entry.kind === "review") {
    return repo.auto_review && !repo.public && repo.trusted;
  }
  if (entry.kind === "fix") {
    return (
      (repo.auto_rebase && repo.trusted) ||
      (repo.auto_merge &&
        repo.forge === "github" &&
        fixHasCodexFindings(entry, state))
    );
  }
  return entry.kind === "ticket" ? repo.auto_tickets : false;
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
): Parameters<typeof runLaunch>[0] | null {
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

async function autoDispatch(sources: Sources, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  const state = readPreviousState(paths.state);
  if (!loaded.ok || state === null || state.paused) {
    return 0;
  }
  const budget = loaded.config.max_launches_per_tick;
  let launched = 0;
  for (const entry of state.queue) {
    if (launched >= budget) {
      break;
    }
    const effective = effectiveConfig(
      loaded.config,
      readOverridesFromRegistry(paths.registry),
    );
    if (effective.paused) {
      break;
    }
    const command = autoEligible(entry, effective, state)
      ? launchCommandFor(entry, state)
      : null;
    if (command !== null) {
      const code = await runLaunch(command, sources, io);
      if (code === EXIT.ok || code === EXIT.uncertain) {
        launched += 1;
      }
    }
  }
  return launched;
}

export { autoDispatch };

import {
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import type { Config } from "../config.ts";
import type { FeedbackCreateCommand } from "./feedback-parse.ts";
import type { Io } from "../tool.ts";
import type { Paths } from "../paths.ts";
import type { StateFeedbackCandidate } from "./types.ts";
import { createFeedbackIssue } from "./feedback-cli.ts";
import { isSuppressedByRecord } from "./feedback-target.ts";
import { loadConfig } from "../config.ts";
import { readFeedbackRecordsFromRegistry } from "./feedback-store.ts";
import { readPreviousState } from "./publish.ts";
import { resolvePaths } from "../paths.ts";

const MAX_AUTO_FEEDBACK_PER_TICK = 10;

function commandFromCandidate(
  candidate: StateFeedbackCandidate,
): FeedbackCreateCommand {
  return {
    count: candidate.count,
    fingerprint: candidate.fingerprint,
    ifPreviewHash: null,
    motif: candidate.motif,
    note: "",
    reason: null,
    repo: candidate.repo,
    runId: candidate.run_id,
    sha: candidate.sha ?? null,
    target: candidate.suggested_target,
    title: candidate.title,
    url: candidate.url ?? null,
    workId: candidate.work_id,
    yes: true,
  };
}

function targetConfiguredForCandidate(
  candidate: StateFeedbackCandidate,
  feedback: Readonly<{ harness_repo: string | null }>,
): boolean {
  return (
    candidate.suggested_target === "cockpit" || feedback.harness_repo !== null
  );
}

type AutoCandidateOutcome = "stop" | "skip" | "created";

async function processAutoCandidate(
  candidate: StateFeedbackCandidate,
  context: Readonly<{ config: Config; io: Io; paths: Paths }>,
): Promise<AutoCandidateOutcome> {
  const effective = effectiveConfig(
    context.config,
    readOverridesFromRegistry(context.paths.registry),
  );
  const feedbackConfig = effective.feedback ?? context.config.feedback;
  if (effective.paused || feedbackConfig.mode !== "auto") {
    return "stop";
  }
  if (!targetConfiguredForCandidate(candidate, feedbackConfig)) {
    return "skip";
  }
  const existing = readFeedbackRecordsFromRegistry(context.paths.registry).get(
    candidate.fingerprint,
  );
  if (
    isSuppressedByRecord(
      existing,
      candidate.last_observed_at,
      context.io.now().getTime(),
    )
  ) {
    return "skip";
  }
  const result = await createFeedbackIssue(
    commandFromCandidate(candidate),
    context.paths,
    context.io,
  );
  return result.ok ? "created" : "skip";
}

async function autoFeedback(io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  const candidates = readPreviousState(paths.state)?.feedback?.candidates ?? [];
  if (!loaded.ok || candidates.length === 0) {
    return 0;
  }
  const seen = new Set<string>();
  let createdCount = 0;
  for (const candidate of candidates) {
    if (createdCount >= MAX_AUTO_FEEDBACK_PER_TICK) {
      break;
    }
    if (!seen.has(candidate.fingerprint)) {
      seen.add(candidate.fingerprint);
      const outcome = await processAutoCandidate(candidate, {
        config: loaded.config,
        io,
        paths,
      });
      if (outcome === "stop") {
        break;
      }
      if (outcome === "created") {
        createdCount += 1;
      }
    }
  }
  return createdCount;
}

export { autoFeedback };

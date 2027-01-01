import {
  type AnomalySample,
  type SharedFeedbackContext,
  aggregateSamples,
  buildPruneCandidate,
  collectRunAnomalySamples,
  isNewerThanRecord,
} from "./feedback-candidates.ts";
import type {
  FeedbackMotif,
  FeedbackRecordRow,
  RunRow,
  State,
  StateFeedback,
  StateFeedbackCandidate,
  StateIntervention,
} from "./types.ts";
import {
  MAX_FEEDBACK_CANDIDATES,
  MAX_FEEDBACK_REASON_LENGTH,
} from "./schema-feedback.ts";
import {
  MAX_TITLE_LENGTH,
  MOTIF_LABELS,
  readRecentInterventionAudits,
  shortRepoName,
  truncateText,
  workLabelFor,
} from "./feedback-audit.ts";
import { type SourceError, type Timestamp, parseRepo } from "../contracts.ts";
import { DEFAULT_FEEDBACK_CONFIG } from "../config.ts";
import type { Snapshot } from "./collect.ts";
import { hashFingerprint } from "./prune-interventions.ts";
import packageJson from "../../package.json" with { type: "json" };

const FEEDBACK_WINDOW_MS = 604_800_000;
const RECURRING_MIN_COUNT = 2;
const SOURCE_REPO_RE = /^(?:forge|tracker|triage):(?<repo>[^/]+\/[^/]+)$/u;
const AUDIT_STATUS_MOTIF: Readonly<Record<string, FeedbackMotif>> = {
  auth: "terminal_auth",
  blocked: "terminal_blocked",
  error: "terminal_error",
  trust: "terminal_trust",
};

interface ProjectFeedbackInput {
  readonly errors: readonly SourceError[];
  readonly generatedAt: Timestamp;
  readonly interventions: readonly StateIntervention[];
  readonly now: Readonly<Date>;
  readonly previous: State | null;
  readonly snapshot: Snapshot;
}

function buildAuditCandidates(
  stateDirectory: string,
  context: SharedFeedbackContext,
): StateFeedbackCandidate[] {
  const samples: AnomalySample[] = readRecentInterventionAudits(
    stateDirectory,
    context.cutoffMs,
  ).map((event) => {
    const motif =
      (event.fromStatus === null
        ? undefined
        : AUDIT_STATUS_MOTIF[event.fromStatus]) ?? "intervention_recurring";
    return {
      dedupKey: event.fingerprint ?? `${event.event}:${event.at}`,
      harnessFingerprint:
        event.harnessFingerprint ?? context.harnessFingerprint,
      motif,
      observedAt: event.at,
      reason: `${MOTIF_LABELS[motif]} (${event.event})`,
      repo: event.repo,
      runId: event.runId,
      workId: event.workId,
    };
  });
  return aggregateSamples(samples, {
    cockpitVersion: context.cockpitVersion,
    minCount: RECURRING_MIN_COUNT,
    records: context.records,
  });
}

function summarizeFixGroup(
  list: readonly RunRow[],
  context: SharedFeedbackContext,
): StateFeedbackCandidate | null {
  const [first] = list;
  if (first === undefined) {
    return null;
  }
  const fingerprint = hashFingerprint([
    "feedback",
    "post_pr_fix_cycle",
    first.repo,
    first.work_id,
  ]);
  const record = context.records.get(fingerprint);
  const fresh = list
    .filter((run) => isNewerThanRecord(record, run.updated_at))
    .toSorted((left, right) => right.updated_at.localeCompare(left.updated_at));
  const [latest] = fresh;
  if (latest === undefined) {
    return null;
  }
  const label = workLabelFor(latest.work_id, latest.work_id);
  return {
    cockpit_version: context.cockpitVersion,
    count: fresh.length,
    fingerprint,
    harness_fingerprint: context.harnessFingerprint,
    last_observed_at: latest.updated_at,
    motif: "post_pr_fix_cycle",
    reason: truncateText(
      `${fresh.length} post-PR fix cycle(s) on ${label}`,
      MAX_FEEDBACK_REASON_LENGTH,
    ),
    repo: latest.repo,
    run_id: latest.run_id,
    suggested_target: "harness",
    title: truncateText(
      `Post-PR fix cycle on ${label} (${shortRepoName(latest.repo)})`,
      MAX_TITLE_LENGTH,
    ),
    work_id: latest.work_id,
  };
}

function buildFixCycleCandidates(
  runs: readonly RunRow[],
  context: SharedFeedbackContext,
): StateFeedbackCandidate[] {
  const grouped = new Map<string, RunRow[]>();
  for (const run of runs) {
    if (
      run.kind === "fix" &&
      run.state !== "reserved" &&
      Date.parse(run.updated_at) >= context.cutoffMs
    ) {
      const key = `${run.repo}|${run.work_id}`;
      const list = grouped.get(key) ?? [];
      list.push(run);
      grouped.set(key, list);
    }
  }
  return [...grouped.values()]
    .map((list) => summarizeFixGroup(list, context))
    .filter((item): item is StateFeedbackCandidate => item !== null);
}

function sourceErrorCandidate(
  error: SourceError,
  input: Readonly<{
    context: SharedFeedbackContext;
    generatedAt: Timestamp;
    nowMs: number;
    previousCounts: ReadonlyMap<string, number>;
    previousKeys: ReadonlySet<string>;
  }>,
): StateFeedbackCandidate | null {
  if (!input.previousKeys.has(`${error.source}\u0000${error.code}`)) {
    return null;
  }
  const fingerprint = hashFingerprint([
    "feedback",
    "source_error",
    error.source,
    error.code,
  ]);
  const record = input.context.records.get(fingerprint);
  if (
    record !== undefined &&
    input.nowMs - Date.parse(record.recorded_at) < FEEDBACK_WINDOW_MS
  ) {
    return null;
  }
  const repoMatch = SOURCE_REPO_RE.exec(error.source)?.groups?.repo;
  const repo = repoMatch === undefined ? null : (parseRepo(repoMatch) ?? null);
  const count = Math.max(
    RECURRING_MIN_COUNT,
    (input.previousCounts.get(fingerprint) ?? 1) + 1,
  );
  return {
    cockpit_version: input.context.cockpitVersion,
    count,
    fingerprint,
    harness_fingerprint: input.context.harnessFingerprint,
    last_observed_at: input.generatedAt,
    motif: "source_error",
    reason: truncateText(error.message, MAX_FEEDBACK_REASON_LENGTH),
    repo,
    run_id: null,
    suggested_target: "cockpit",
    title: truncateText(
      `Repeated source error: ${error.source} (${error.code})`,
      MAX_TITLE_LENGTH,
    ),
    work_id: null,
  };
}

function buildRepeatedSourceErrorCandidates(
  input: ProjectFeedbackInput,
  context: SharedFeedbackContext,
): StateFeedbackCandidate[] {
  if (input.previous === null || input.errors.length === 0) {
    return [];
  }
  const previousKeys = new Set(
    input.previous.errors.map((err) => `${err.source}\u0000${err.code}`),
  );
  const previousCounts = new Map(
    (input.previous.feedback?.candidates ?? [])
      .filter((item) => item.motif === "source_error")
      .map((item) => [item.fingerprint, item.count]),
  );
  const nowMs = input.now.getTime();
  return input.errors
    .map((error) =>
      sourceErrorCandidate(error, {
        context,
        generatedAt: input.generatedAt,
        nowMs,
        previousCounts,
        previousKeys,
      }),
    )
    .filter((item): item is StateFeedbackCandidate => item !== null);
}

function projectFeedback(input: ProjectFeedbackInput): StateFeedback {
  const { snapshot } = input;
  const context: SharedFeedbackContext = {
    cockpitVersion: packageJson.version,
    cutoffMs: input.now.getTime() - FEEDBACK_WINDOW_MS,
    harnessFingerprint: snapshot.harnessFingerprint ?? null,
    records: snapshot.feedbackRecords ?? new Map<string, FeedbackRecordRow>(),
  };
  const targets = snapshot.config.feedback ?? DEFAULT_FEEDBACK_CONFIG;
  const prune = (snapshot.pruneFailures ?? [])
    .map((failure) => buildPruneCandidate(failure, context))
    .filter((item): item is StateFeedbackCandidate => item !== null);
  const anomalies = aggregateSamples(
    collectRunAnomalySamples({
      cutoffMs: context.cutoffMs,
      harnessFingerprint: context.harnessFingerprint,
      interventions: input.interventions,
      runs: snapshot.runs,
    }),
    {
      cockpitVersion: context.cockpitVersion,
      minCount: 1,
      records: context.records,
    },
  );
  const candidates = [
    ...prune,
    ...anomalies,
    ...buildAuditCandidates(snapshot.stateDirectory ?? "", context),
    ...buildFixCycleCandidates(snapshot.runs, context),
    ...buildRepeatedSourceErrorCandidates(input, context),
  ]
    .toSorted(
      (left, right) =>
        right.last_observed_at.localeCompare(left.last_observed_at) ||
        right.count - left.count ||
        left.fingerprint.localeCompare(right.fingerprint),
    )
    .slice(0, MAX_FEEDBACK_CANDIDATES);
  return {
    candidates,
    cockpit_version: context.cockpitVersion,
    harness_fingerprint: context.harnessFingerprint,
    targets: {
      cockpit_repo: targets.cockpit_repo,
      harness_repo: targets.harness_repo,
    },
  };
}

export type { ProjectFeedbackInput };
export { projectFeedback };

import {
  COCKPIT_MOTIFS,
  MAX_TITLE_LENGTH,
  MOTIF_LABELS,
  RUN_ANOMALY_CODES,
  collapseWhitespace,
  parseOptionalWorkId,
  shortRepoName,
  truncateText,
  workLabelFor,
} from "./feedback-audit.ts";
import type {
  FeedbackMotif,
  FeedbackRecordRow,
  FeedbackSuggestedTarget,
  RunRow,
  StateFeedbackCandidate,
  StateIntervention,
} from "./types.ts";
import type { Repo, Timestamp, WorkId } from "../contracts.ts";
import { MAX_FEEDBACK_REASON_LENGTH } from "./schema-feedback.ts";
import type { PruneFailureRow } from "../wt/prune-store.ts";
import { basename } from "node:path";
import { hashFingerprint } from "./prune-interventions.ts";

interface AnomalySample {
  readonly dedupKey: string;
  readonly harnessFingerprint: string | null;
  readonly motif: FeedbackMotif;
  readonly observedAt: Timestamp;
  readonly reason: string;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly workId: WorkId | null;
}

interface SharedFeedbackContext {
  readonly cockpitVersion: string;
  readonly cutoffMs: number;
  readonly harnessFingerprint: string | null;
  readonly records: ReadonlyMap<string, FeedbackRecordRow>;
}

function suggestedTargetFor(motif: FeedbackMotif): FeedbackSuggestedTarget {
  return COCKPIT_MOTIFS.has(motif) ? "cockpit" : "harness";
}

function isNewerThanRecord(
  record: FeedbackRecordRow | undefined,
  observedAt: Timestamp,
): boolean {
  return record === undefined || observedAt > record.recorded_at;
}

function buildPruneCandidate(
  failure: PruneFailureRow,
  context: SharedFeedbackContext,
): StateFeedbackCandidate | null {
  const cleanReason =
    collapseWhitespace(failure.reason) || "git worktree remove failed";
  const fingerprint = hashFingerprint([
    "feedback",
    "prune_failed",
    failure.canonical_path,
    cleanReason,
  ]);
  if (!isNewerThanRecord(context.records.get(fingerprint), failure.failed_at)) {
    return null;
  }
  const parsedWork = parseOptionalWorkId(failure.work_key);
  const label = workLabelFor(
    parsedWork,
    basename(failure.canonical_path) || failure.canonical_path,
  );
  return {
    cockpit_version: context.cockpitVersion,
    count: 1,
    fingerprint,
    harness_fingerprint: context.harnessFingerprint,
    last_observed_at: failure.failed_at,
    motif: "prune_failed",
    reason: truncateText(cleanReason, MAX_FEEDBACK_REASON_LENGTH),
    repo: failure.repo,
    run_id: null,
    suggested_target: "cockpit",
    title: truncateText(
      `prune_failed on ${label} (v${context.cockpitVersion})`,
      MAX_TITLE_LENGTH,
    ),
    work_id: parsedWork,
  };
}

function asRunAnomalyMotif(code: string | undefined): FeedbackMotif | null {
  for (const motif of RUN_ANOMALY_CODES) {
    if (motif === code) {
      return motif;
    }
  }
  return null;
}

function findMatchingRun(
  item: StateIntervention,
  motif: FeedbackMotif,
  runs: readonly RunRow[],
): RunRow | undefined {
  return runs.find(
    (run) =>
      hashFingerprint(["run", run.run_id, motif]) === item.fingerprint ||
      (item.terminal_id !== null && run.terminal_id === item.terminal_id),
  );
}

function sampleFromIntervention(
  item: StateIntervention,
  input: Readonly<{
    harnessFingerprint: string | null;
    runs: readonly RunRow[];
  }>,
): AnomalySample | null {
  const motif = asRunAnomalyMotif(item.reason?.code);
  if (motif === null) {
    return null;
  }
  const matchedRun = findMatchingRun(item, motif, input.runs);
  return {
    dedupKey:
      matchedRun === undefined ? item.fingerprint : `run:${matchedRun.run_id}`,
    harnessFingerprint: input.harnessFingerprint,
    motif,
    observedAt: matchedRun?.updated_at ?? item.observed_at,
    reason: truncateText(item.body || item.title, MAX_FEEDBACK_REASON_LENGTH),
    repo: matchedRun?.repo ?? item.repo,
    runId: matchedRun?.run_id ?? null,
    workId: matchedRun?.work_id ?? null,
  };
}

function sampleFromRun(
  run: RunRow,
  input: Readonly<{
    cutoffMs: number;
    harnessFingerprint: string | null;
    seenRunMotif: ReadonlySet<string>;
  }>,
): AnomalySample | null {
  if (
    (run.state !== "lost" && run.state !== "uncertain") ||
    Date.parse(run.updated_at) < input.cutoffMs
  ) {
    return null;
  }
  const motif: FeedbackMotif =
    run.state === "lost" ? "terminal_not_found" : "launch_uncertain";
  if (input.seenRunMotif.has(`${motif}|${run.run_id}`)) {
    return null;
  }
  return {
    dedupKey: `run:${run.run_id}`,
    harnessFingerprint: input.harnessFingerprint,
    motif,
    observedAt: run.updated_at,
    reason:
      motif === "terminal_not_found"
        ? `Run ${run.run_id} lost its terminal`
        : `Run ${run.run_id} launch state is uncertain`,
    repo: run.repo,
    runId: run.run_id,
    workId: run.work_id,
  };
}

function collectRunAnomalySamples(
  input: Readonly<{
    cutoffMs: number;
    harnessFingerprint: string | null;
    interventions: readonly StateIntervention[];
    runs: readonly RunRow[];
  }>,
): AnomalySample[] {
  const fromInterventions = input.interventions
    .map((item) =>
      sampleFromIntervention(item, {
        harnessFingerprint: input.harnessFingerprint,
        runs: input.runs,
      }),
    )
    .filter((sample): sample is AnomalySample => sample !== null);
  const seenRunMotif = new Set(
    fromInterventions
      .filter((sample) => sample.runId !== null)
      .map((sample) => `${sample.motif}|${sample.runId ?? ""}`),
  );
  const fromRuns = input.runs
    .map((run) =>
      sampleFromRun(run, {
        cutoffMs: input.cutoffMs,
        harnessFingerprint: input.harnessFingerprint,
        seenRunMotif,
      }),
    )
    .filter((sample): sample is AnomalySample => sample !== null);
  return [...fromInterventions, ...fromRuns];
}

function dedupFreshSamples(
  list: readonly AnomalySample[],
  record: FeedbackRecordRow | undefined,
): AnomalySample[] {
  const distinct = new Map<string, AnomalySample>();
  for (const sample of list) {
    if (isNewerThanRecord(record, sample.observedAt)) {
      const prev = distinct.get(sample.dedupKey);
      if (prev === undefined || sample.observedAt > prev.observedAt) {
        distinct.set(sample.dedupKey, sample);
      }
    }
  }
  return [...distinct.values()].toSorted((left, right) =>
    right.observedAt.localeCompare(left.observedAt),
  );
}

function summarizeGroup(
  list: readonly AnomalySample[],
  options: Readonly<{
    cockpitVersion: string;
    minCount: number;
    records: ReadonlyMap<string, FeedbackRecordRow>;
  }>,
): StateFeedbackCandidate | null {
  const [first] = list;
  if (first === undefined) {
    return null;
  }
  const fingerprint = hashFingerprint([
    "feedback",
    first.motif,
    first.repo ?? "global",
  ]);
  const items = dedupFreshSamples(list, options.records.get(fingerprint));
  const [latest] = items;
  if (latest === undefined || items.length < options.minCount) {
    return null;
  }
  const suffix = latest.repo === null ? "" : ` (${shortRepoName(latest.repo)})`;
  return {
    cockpit_version: options.cockpitVersion,
    count: items.length,
    fingerprint,
    harness_fingerprint: latest.harnessFingerprint,
    last_observed_at: latest.observedAt,
    motif: latest.motif,
    reason: latest.reason,
    repo: latest.repo,
    run_id: latest.runId,
    suggested_target: suggestedTargetFor(latest.motif),
    title: truncateText(
      `${MOTIF_LABELS[latest.motif]}${suffix}`,
      MAX_TITLE_LENGTH,
    ),
    work_id: latest.workId,
  };
}

function aggregateSamples(
  samples: readonly AnomalySample[],
  options: Readonly<{
    cockpitVersion: string;
    minCount: number;
    records: ReadonlyMap<string, FeedbackRecordRow>;
  }>,
): StateFeedbackCandidate[] {
  const groups = new Map<string, AnomalySample[]>();
  for (const sample of samples) {
    const key = `${sample.motif}|${sample.repo ?? "global"}`;
    const list = groups.get(key) ?? [];
    list.push(sample);
    groups.set(key, list);
  }
  return [...groups.values()]
    .map((list) => summarizeGroup(list, options))
    .filter((item): item is StateFeedbackCandidate => item !== null);
}

export type { AnomalySample, SharedFeedbackContext };
export {
  aggregateSamples,
  buildPruneCandidate,
  collectRunAnomalySamples,
  isNewerThanRecord,
};

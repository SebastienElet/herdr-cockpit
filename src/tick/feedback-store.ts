import type { Environment, Paths } from "../paths.ts";
import type {
  FeedbackMotif,
  FeedbackRecordRow,
  FeedbackTarget,
} from "./types.ts";
import {
  type Repo,
  type Timestamp,
  type WorkId,
  parseRepo,
  parseTimestamp,
  timestamp,
} from "../contracts.ts";
import { openRegistry, openRegistryReadOnly } from "../registry.ts";
import type { Database } from "bun:sqlite";
import { appendAudit } from "../arbitrate/store.ts";
import { feedbackTargetSchema } from "./schema-feedback.ts";
import packageJson from "../../package.json" with { type: "json" };
import { readHarnessFingerprint } from "./intervention-audit.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

const MAX_FEEDBACK_RECORDS = 2000;

interface RawFeedbackRow {
  readonly fingerprint: string;
  readonly status: string;
  readonly target: string | null;
  readonly target_repo: string | null;
  readonly issue_url: string | null;
  readonly title: string | null;
  readonly recorded_at: string;
}

function normalizeFeedbackRow(raw: RawFeedbackRow): FeedbackRecordRow | null {
  if (raw.status !== "reported" && raw.status !== "dismissed") {
    return null;
  }
  const recordedAt = parseTimestamp(raw.recorded_at);
  if (recordedAt === null) {
    return null;
  }
  const parsedTarget =
    raw.target === null ? null : feedbackTargetSchema.safeParse(raw.target);
  return {
    fingerprint: raw.fingerprint,
    issue_url: raw.issue_url,
    recorded_at: recordedAt,
    status: raw.status,
    target:
      parsedTarget !== null && parsedTarget.success ? parsedTarget.data : null,
    target_repo:
      raw.target_repo === null ? null : (parseRepo(raw.target_repo) ?? null),
    title: raw.title,
  };
}

function hasFeedbackTable(database: Database): boolean {
  const row = database
    .query<{ found: number }, []>(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'feedback_records' LIMIT 1",
    )
    .get();
  return row?.found === 1;
}

function listFeedbackRecords(
  database: Database,
): Map<string, FeedbackRecordRow> {
  if (!hasFeedbackTable(database)) {
    return new Map();
  }
  const rows = database
    .query<RawFeedbackRow, [number]>(
      "SELECT fingerprint, status, target, target_repo, issue_url, title, recorded_at FROM feedback_records ORDER BY recorded_at DESC LIMIT ?",
    )
    .all(MAX_FEEDBACK_RECORDS);
  const map = new Map<string, FeedbackRecordRow>();
  for (const row of rows) {
    const normalized = normalizeFeedbackRow(row);
    if (normalized !== null) {
      map.set(normalized.fingerprint, normalized);
    }
  }
  return map;
}

function readFeedbackRecordsFromRegistry(
  registryPath: string,
): ReadonlyMap<string, FeedbackRecordRow> {
  const database = openRegistryReadOnly(registryPath);
  if (database === null) {
    return new Map();
  }
  try {
    return listFeedbackRecords(database);
  } finally {
    database.close();
  }
}

function pruneExcessFeedbackRecords(database: Database): void {
  database
    .query(
      "DELETE FROM feedback_records WHERE fingerprint NOT IN (SELECT fingerprint FROM feedback_records ORDER BY recorded_at DESC LIMIT ?)",
    )
    .run(MAX_FEEDBACK_RECORDS);
}

function recordFeedbackReported(
  database: Database,
  input: Readonly<{
    fingerprint: string;
    issueUrl: string;
    recordedAt: Timestamp;
    target: FeedbackTarget;
    targetRepo: Repo;
    title: string;
  }>,
): void {
  database
    .transaction(() => {
      database
        .query(
          "INSERT INTO feedback_records (fingerprint, status, target, target_repo, issue_url, title, recorded_at) VALUES (?, 'reported', ?, ?, ?, ?, ?) ON CONFLICT (fingerprint) DO UPDATE SET status = 'reported', target = excluded.target, target_repo = excluded.target_repo, issue_url = excluded.issue_url, title = excluded.title, recorded_at = excluded.recorded_at",
        )
        .run(
          input.fingerprint,
          input.target,
          input.targetRepo,
          input.issueUrl,
          input.title,
          input.recordedAt,
        );
      pruneExcessFeedbackRecords(database);
    })
    .immediate();
}

function recordFeedbackDismissed(
  database: Database,
  fingerprint: string,
  recordedAt: Timestamp,
): Readonly<{ alreadyDismissed: boolean }> {
  const existing = database
    .query<{ status: string }, [string]>(
      "SELECT status FROM feedback_records WHERE fingerprint = ?",
    )
    .get(fingerprint);
  const alreadyDismissed = existing?.status === "dismissed";
  database
    .transaction(() => {
      if (existing === null) {
        database
          .query(
            "INSERT INTO feedback_records (fingerprint, status, target, target_repo, issue_url, title, recorded_at) VALUES (?, 'dismissed', NULL, NULL, NULL, NULL, ?)",
          )
          .run(fingerprint, recordedAt);
        pruneExcessFeedbackRecords(database);
      } else {
        database
          .query(
            "UPDATE feedback_records SET recorded_at = ? WHERE fingerprint = ?",
          )
          .run(recordedAt, fingerprint);
      }
    })
    .immediate();
  return { alreadyDismissed };
}

function appendFeedbackAudit(
  target: Readonly<{
    environment: Environment;
    now: Readonly<Date>;
    stateDirectory: string;
  }>,
  input: Readonly<{
    event: "feedback_reported" | "feedback_dismissed";
    fingerprint: string;
    issueUrl?: string | null | undefined;
    motif: FeedbackMotif | null;
    repo: Repo | null;
    runId: string | null;
    target?: FeedbackTarget | undefined;
    targetRepo?: Repo | undefined;
    title?: string | undefined;
    workId: WorkId | null;
  }>,
): void {
  const detail: Record<string, unknown> = {
    cockpit_version: packageJson.version,
    fingerprint: input.fingerprint,
    harness_fingerprint: readHarnessFingerprint(target.environment),
    motif: input.motif,
    run_id: input.runId,
    work_id: input.workId,
  };
  if (input.event === "feedback_reported") {
    detail.issue_url = input.issueUrl ?? null;
    detail.target = input.target ?? null;
    detail.target_repo = input.targetRepo ?? null;
    detail.title = input.title ?? null;
  }
  appendAudit(
    target.stateDirectory,
    { detail, event: input.event, repo: input.repo },
    target.now,
  );
}

function persistFeedbackReported(
  paths: Paths,
  input: Readonly<{
    environment: Environment;
    fingerprint: string;
    issueUrl: string;
    motif: FeedbackMotif | null;
    now: Readonly<Date>;
    repo: Repo | null;
    runId: string | null;
    target: FeedbackTarget;
    targetRepo: Repo;
    title: string;
    workId: WorkId | null;
  }>,
): Promise<Timestamp> {
  const recordedAt = timestamp(input.now);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      recordFeedbackReported(database, { ...input, recordedAt });
    } finally {
      database.close();
    }
  }).then(() => {
    appendFeedbackAudit(
      {
        environment: input.environment,
        now: input.now,
        stateDirectory: paths.stateDirectory,
      },
      { ...input, event: "feedback_reported" },
    );
    return recordedAt;
  });
}

export {
  appendFeedbackAudit,
  listFeedbackRecords,
  persistFeedbackReported,
  readFeedbackRecordsFromRegistry,
  recordFeedbackDismissed,
  recordFeedbackReported,
};

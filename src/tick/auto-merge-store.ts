import type { Repo, Sha, Timestamp, WorkId } from "../contracts.ts";
import type { Database } from "bun:sqlite";

const MAX_AUTO_MERGES = 50;
const RETENTION_MS = 2_592_000_000;
const MAX_TITLE_LENGTH = 300;

interface AutoMergedPullRequestRow {
  readonly work_id: WorkId;
  readonly repo: Repo;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly head_sha: Sha;
  readonly merged_at: Timestamp;
}

function listAutoMerges(
  database: Database,
  now: Readonly<Date>,
): AutoMergedPullRequestRow[] {
  const cutoff = new Date(now.getTime() - RETENTION_MS).toISOString();
  return database
    .query<AutoMergedPullRequestRow, [string, number]>(
      "SELECT work_key AS work_id, repo, number, title, url, head_sha, merged_at FROM auto_merges WHERE merged_at >= ? ORDER BY merged_at DESC, work_key DESC LIMIT ?",
    )
    .all(cutoff, MAX_AUTO_MERGES);
}

function hasAutoMerge(database: Database, workId: WorkId): boolean {
  const row = database
    .query<{ found: number }, [string]>(
      "SELECT 1 AS found FROM auto_merges WHERE work_key = ? LIMIT 1",
    )
    .get(workId);
  return row !== null && row !== undefined;
}

function recordAutoMerge(
  database: Database,
  entry: AutoMergedPullRequestRow,
  now: Readonly<Date>,
): void {
  const cutoff = new Date(now.getTime() - RETENTION_MS).toISOString();
  const title = entry.title.slice(0, MAX_TITLE_LENGTH) || `#${entry.number}`;
  database
    .transaction(() => {
      database
        .query(
          "INSERT INTO auto_merges (work_key, repo, number, title, url, head_sha, merged_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (work_key) DO UPDATE SET title = excluded.title, url = excluded.url, head_sha = excluded.head_sha, merged_at = excluded.merged_at",
        )
        .run(
          entry.work_id,
          entry.repo,
          entry.number,
          title,
          entry.url,
          entry.head_sha,
          entry.merged_at,
        );
      database.query("DELETE FROM auto_merges WHERE merged_at < ?").run(cutoff);
      database
        .query(
          "DELETE FROM auto_merges WHERE work_key NOT IN (SELECT work_key FROM auto_merges ORDER BY merged_at DESC, work_key DESC LIMIT ?)",
        )
        .run(MAX_AUTO_MERGES);
    })
    .immediate();
}

export type { AutoMergedPullRequestRow };
export { MAX_AUTO_MERGES, hasAutoMerge, listAutoMerges, recordAutoMerge };

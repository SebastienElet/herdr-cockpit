import { Database, SQLiteError } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA_VERSION = 6;
const BUSY_TIMEOUT_MS = 5000;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;
const INIT_RETRY_MS = 25;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  work_key TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  kind TEXT NOT NULL,
  repo TEXT NOT NULL,
  sha TEXT,
  run_id TEXT NOT NULL UNIQUE,
  terminal_id TEXT,
  state TEXT NOT NULL,
  verdict TEXT,
  title TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (work_key, attempt)
) STRICT;
CREATE TABLE IF NOT EXISTS deliveries (
  fingerprint TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  state TEXT NOT NULL,
  sent_at TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS worktrees (
  canonical_path TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  work_key TEXT NOT NULL,
  branch_or_sha TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS overrides (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS prune_failures (
  canonical_path TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  work_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  failed_at TEXT NOT NULL,
  dismissed_fingerprint TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS auto_merges (
  work_key TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  merged_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS feedback_records (
  fingerprint TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  target TEXT,
  target_repo TEXT,
  issue_url TEXT,
  title TEXT,
  recorded_at TEXT NOT NULL
) STRICT;
`;

function journalMode(database: Database, statement: string): string {
  return (
    database.query<{ journal_mode: string }, []>(statement).get()
      ?.journal_mode ?? "unknown"
  );
}

function enableWal(database: Database): void {
  if (journalMode(database, "PRAGMA journal_mode") === "wal") {
    return;
  }
  const mode = journalMode(database, "PRAGMA journal_mode = WAL");
  if (mode !== "wal") {
    throw new Error(`registry: WAL unavailable (${mode})`);
  }
}

function isBusy(error: unknown): boolean {
  return error instanceof SQLiteError && error.code === "SQLITE_BUSY";
}

function initialise(database: Database): void {
  const deadline = Date.now() + BUSY_TIMEOUT_MS;
  for (;;) {
    try {
      enableWal(database);
      migrate(database);
      return;
    } catch (error) {
      if (!isBusy(error) || Date.now() > deadline) {
        throw error;
      }
      Bun.sleepSync(INIT_RETRY_MS);
    }
  }
}

function migrate(database: Database): void {
  const row = database
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  const version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(`registry: unsupported schema version ${version}`);
  }
  if (version === SCHEMA_VERSION) {
    return;
  }
  database
    .transaction(() => {
      database.run(SCHEMA);
      const pruneColumns = database
        .query<{ name: string }, []>("PRAGMA table_info(prune_failures)")
        .all();
      if (
        !pruneColumns.some((column) => column.name === "dismissed_fingerprint")
      ) {
        database.run(
          "ALTER TABLE prune_failures ADD COLUMN dismissed_fingerprint TEXT",
        );
      }
      const runColumns = database
        .query<{ name: string }, []>("PRAGMA table_info(runs)")
        .all();
      if (!runColumns.some((column) => column.name === "title")) {
        database.run("ALTER TABLE runs ADD COLUMN title TEXT");
      }
      database.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    })
    .immediate();
}

function openRegistry(path: string): Database {
  mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIRECTORY });
  const database = new Database(path, { create: true, strict: true });
  chmodSync(path, PRIVATE_FILE);
  database.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  initialise(database);
  return database;
}

function openRegistryReadOnly(path: string): Database | null {
  if (!existsSync(path)) {
    return null;
  }
  const database = new Database(path, { create: false, strict: true });
  database.run("PRAGMA query_only = ON");
  database.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  const row = database
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  const version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    database.close();
    throw new Error(`registry: unsupported schema version ${version}`);
  }
  if (version === 0) {
    database.close();
    return null;
  }
  return database;
}

export { openRegistry, openRegistryReadOnly };

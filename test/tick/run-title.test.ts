import { afterEach, describe, expect, test } from "bun:test";
import {
  findRunById,
  latestRunForWork,
  listRunsForWork,
  reserveRun,
} from "../../src/tick/run-store.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { openRegistry, openRegistryReadOnly } from "../../src/registry.ts";
import { parseRepo, parseTimestamp, workId } from "../../src/contracts.ts";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { readRegistry } from "../../src/tick/runs.ts";
import { runRowSchema } from "../../src/tick/schemas.ts";
import { tmpdir } from "node:os";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-run-title-"));
  tempDirs.push(dir);
  return join(dir, "registry.sqlite");
}

function seedLegacyV5Database(
  input: Readonly<{
    readonly dbPath: string;
    readonly issueWorkId: string;
    readonly repo: string;
    readonly now: string;
  }>,
): void {
  const legacy = new Database(input.dbPath, { create: true, strict: true });
  legacy.run(`
    CREATE TABLE runs (
      work_key TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      kind TEXT NOT NULL,
      repo TEXT NOT NULL,
      sha TEXT,
      run_id TEXT NOT NULL UNIQUE,
      terminal_id TEXT,
      state TEXT NOT NULL,
      verdict TEXT,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (work_key, attempt)
    ) STRICT;
    CREATE TABLE prune_failures (
      canonical_path TEXT PRIMARY KEY,
      repo TEXT NOT NULL,
      work_key TEXT NOT NULL,
      reason TEXT NOT NULL,
      failed_at TEXT NOT NULL,
      dismissed_fingerprint TEXT
    ) STRICT;
    PRAGMA user_version = 5;
  `);
  legacy
    .query(
      "INSERT INTO runs (work_key, attempt, kind, repo, sha, run_id, terminal_id, state, verdict, started_at, updated_at) VALUES (?, 1, 'ticket', ?, NULL, '20270102T080000Z-legacy', 't9s', 'closed', NULL, ?, ?)",
    )
    .run(input.issueWorkId, input.repo, input.now, input.now);
  legacy.close();
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("runs.title persistence and migration (#116)", () => {
  test("persists ticket and PR titles on reserveRun and exposes them via readRegistry and runRowSchema", () => {
    const dbPath = createTempDbPath();
    const repo = parseRepo("SebastienElet/dotfiles");
    const now = parseTimestamp("2027-01-02T09:00:00Z");
    if (repo === null || now === null) {
      throw new Error("invalid fixture values");
    }
    const issueWorkId = workId.githubIssue(repo, 1138);

    const db = openRegistry(dbPath);
    try {
      const reserved = reserveRun(db, {
        kind: "ticket",
        now,
        repo,
        runId: "20270102T090000Z-abc123",
        sha: null,
        title: "  Spaces : afficher l’état des agents\n  sur chaque worktree  ",
        workId: issueWorkId,
      });
      expect(reserved).toEqual({ attempt: 1, ok: true });

      const byId = findRunById(db, "20270102T090000Z-abc123");
      expect(byId?.title).toBe(
        "Spaces : afficher l’état des agents sur chaque worktree",
      );

      const latest = latestRunForWork(db, issueWorkId);
      expect(latest?.title).toBe(
        "Spaces : afficher l’état des agents sur chaque worktree",
      );
    } finally {
      db.close();
    }

    const snapshot = readRegistry(dbPath);
    expect(snapshot.runs).toHaveLength(1);
    expect(snapshot.runs[0]?.title).toBe(
      "Spaces : afficher l’état des agents sur chaque worktree",
    );
    expect(runRowSchema.parse(snapshot.runs[0]).title).toBe(
      "Spaces : afficher l’état des agents sur chaque worktree",
    );
  });

  test("migrates a v5 registry without runs.title cleanly and remains readable read-only before migration", () => {
    const dbPath = createTempDbPath();
    const repo = parseRepo("SebastienElet/dotfiles");
    const now = parseTimestamp("2027-01-02T09:00:00Z");
    if (repo === null || now === null) {
      throw new Error("invalid fixture values");
    }
    const issueWorkId = workId.githubIssue(repo, 1138);
    seedLegacyV5Database({ dbPath, issueWorkId, now, repo });

    const readOnly = openRegistryReadOnly(dbPath);
    expect(readOnly).not.toBeNull();
    if (readOnly !== null) {
      try {
        expect(listRunsForWork(readOnly, issueWorkId)[0]?.title).toBeNull();
      } finally {
        readOnly.close();
      }
    }

    const migrated = openRegistry(dbPath);
    try {
      expect(
        migrated
          .query<{ user_version: number }, []>("PRAGMA user_version")
          .get()?.user_version,
      ).toBe(6);
      const columns = migrated
        .query<{ name: string }, []>("PRAGMA table_info(runs)")
        .all()
        .map((column) => column.name);
      expect(columns).toContain("title");
      expect(listRunsForWork(migrated, issueWorkId)[0]?.title).toBeNull();
    } finally {
      migrated.close();
    }
  });
});

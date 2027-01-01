import { type PruneFailureRow, listPruneFailures } from "./prune-store.ts";
import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { openRegistryReadOnly } from "../registry.ts";

const FINGERPRINT_HEX_LEN = 24;
const DISMISS_SCAN_LIMIT = 10_000;

interface DismissPruneFailureResult {
  readonly alreadyDismissed: boolean;
  readonly row: PruneFailureRow;
}

function collapseWhitespace(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function pruneFailureFingerprint(
  canonicalPath: string,
  reason: string,
): string {
  return createHash("sha256")
    .update(
      ["wt_prune_failure", canonicalPath, collapseWhitespace(reason)].join("|"),
    )
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_LEN);
}

function isPruneFailureDismissed(row: PruneFailureRow): boolean {
  return (
    row.dismissed_fingerprint !== null &&
    row.dismissed_fingerprint !== undefined &&
    row.dismissed_fingerprint ===
      pruneFailureFingerprint(row.canonical_path, row.reason)
  );
}

function dismissPruneFailure(
  database: Database,
  fingerprint: string,
): DismissPruneFailureResult | null {
  const rows = listPruneFailures(database, DISMISS_SCAN_LIMIT);
  const match = rows.find(
    (row) =>
      pruneFailureFingerprint(row.canonical_path, row.reason) === fingerprint,
  );
  if (match === undefined) {
    return null;
  }
  const alreadyDismissed = match.dismissed_fingerprint === fingerprint;
  if (!alreadyDismissed) {
    database
      .query(
        "UPDATE prune_failures SET dismissed_fingerprint = ? WHERE canonical_path = ?",
      )
      .run(fingerprint, match.canonical_path);
  }
  return {
    alreadyDismissed,
    row: { ...match, dismissed_fingerprint: fingerprint },
  };
}

function readDismissedPruneFingerprints(
  registryPath: string,
): ReadonlySet<string> {
  const database = openRegistryReadOnly(registryPath);
  if (database === null) {
    return new Set();
  }
  try {
    const columns = database
      .query<{ name: string }, []>("PRAGMA table_info(prune_failures)")
      .all();
    if (!columns.some((column) => column.name === "dismissed_fingerprint")) {
      return new Set();
    }
    const rows = listPruneFailures(database, DISMISS_SCAN_LIMIT);
    return new Set(
      rows
        .filter((row) => isPruneFailureDismissed(row))
        .map((row) => pruneFailureFingerprint(row.canonical_path, row.reason)),
    );
  } finally {
    database.close();
  }
}

export type { DismissPruneFailureResult };
export {
  dismissPruneFailure,
  isPruneFailureDismissed,
  pruneFailureFingerprint,
  readDismissedPruneFingerprints,
};

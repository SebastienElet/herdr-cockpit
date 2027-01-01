import type { DeliveryRow } from "./run-store.ts";
import type { PruneFailureRow } from "../wt/prune-store.ts";
import type { Repo } from "../contracts.ts";
import type { StateIntervention } from "./types.ts";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { pruneFailureFingerprint } from "../wt/prune-dismiss.ts";

const BLOCKED_STATUS_LIST = ["blocked", "auth", "trust", "error"] as const;
type BlockedStatus = (typeof BLOCKED_STATUS_LIST)[number];
const FINGERPRINT_HEX_LEN = 24;
const MAX_INTERVENTIONS = 50;
const MAX_PRUNE_TITLE_LEN = 180;
const MAX_PRUNE_REASON_LEN = 2000;
const MAX_PRUNE_PATH_LEN = 1024;
const PRUNE_TITLE_PREFIX = "Worktree ";
const PRUNE_TITLE_SUFFIX = " — wt prune failed";
const PRUNE_BODY_PATH_PREFIX = "Worktree: ";

function collapseWhitespace(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength <= 1) {
    return value.slice(0, maxLength);
  }
  return `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function truncatePathTail(path: string, maxLength: number): string {
  if (path.length <= maxLength) {
    return path;
  }
  return `…${path.slice(-(maxLength - 1))}`;
}

function hashFingerprint(parts: readonly string[]): string {
  return createHash("sha256")
    .update(parts.join("|"))
    .digest("hex")
    .slice(0, FINGERPRINT_HEX_LEN);
}

function formatPruneFailureTitle(cleanPath: string): string {
  const name = basename(cleanPath) || cleanPath;
  const maxNameLen =
    MAX_PRUNE_TITLE_LEN - PRUNE_TITLE_PREFIX.length - PRUNE_TITLE_SUFFIX.length;
  return `${PRUNE_TITLE_PREFIX}${truncateText(name, maxNameLen)}${PRUNE_TITLE_SUFFIX}`;
}

function formatPruneFailureReason(reason: string): string {
  return truncateText(
    collapseWhitespace(reason) || "git worktree remove failed",
    MAX_PRUNE_REASON_LEN,
  );
}

function formatPruneFailureBody(cleanPath: string, reason: string): string {
  const pathPart = truncatePathTail(cleanPath, MAX_PRUNE_PATH_LEN);
  return `${reason}\n${PRUNE_BODY_PATH_PREFIX}${pathPart}`;
}

function deliveryFor(
  fingerprint: string,
  deliveries: ReadonlyMap<string, DeliveryRow>,
): StateIntervention["delivery"] {
  return deliveries.get(fingerprint)?.state ?? "none";
}

function pruneFailureIntervention(
  failure: PruneFailureRow,
  deliveries: ReadonlyMap<string, DeliveryRow>,
): StateIntervention {
  const cleanPath = collapseWhitespace(failure.canonical_path);
  const reason = formatPruneFailureReason(failure.reason);
  const fingerprint = pruneFailureFingerprint(
    failure.canonical_path,
    failure.reason,
  );
  return {
    body: formatPruneFailureBody(cleanPath, reason),
    category: "human_action",
    delivery: deliveryFor(fingerprint, deliveries),
    fingerprint,
    observed_at: failure.failed_at,
    origin: "agent",
    prune_failure: {
      path: cleanPath.slice(0, MAX_PRUNE_PATH_LEN),
      reason,
    },
    reason: { code: "worktree_prune_failed" },
    repo: failure.repo,
    terminal_id: null,
    title: formatPruneFailureTitle(cleanPath),
  };
}

function sortAndCapInterventions(
  items: readonly StateIntervention[],
): StateIntervention[] {
  const byRepo = (repo: Repo | null): string => repo ?? "";
  return items
    .toSorted(
      (left, right) =>
        byRepo(left.repo).localeCompare(byRepo(right.repo)) ||
        left.fingerprint.localeCompare(right.fingerprint),
    )
    .slice(0, MAX_INTERVENTIONS);
}

export type { BlockedStatus };
export {
  BLOCKED_STATUS_LIST,
  deliveryFor,
  hashFingerprint,
  pruneFailureIntervention,
  sortAndCapInterventions,
};

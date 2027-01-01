import type { DeliveryRow } from "./run-store.ts";
import type { PruneFailureRow } from "../wt/prune-store.ts";
import type { Repo } from "../contracts.ts";
import type { StateIntervention } from "./types.ts";
import { basename } from "node:path";
import { createHash } from "node:crypto";

const BLOCKED_STATUS_LIST = ["blocked", "auth", "trust", "error"] as const;
type BlockedStatus = (typeof BLOCKED_STATUS_LIST)[number];
const FINGERPRINT_HEX_LEN = 24;
const MAX_INTERVENTIONS = 50;
const MAX_PRUNE_TITLE_LEN = 180;
const MAX_PRUNE_BODY_LEN = 500;
const MAX_PRUNE_PATH_LEN = 220;
const MIN_DETAIL_BUDGET = 16;
const PRUNE_TITLE_PREFIX = "Worktree ";
const PRUNE_TITLE_SUFFIX = " — Échec wt prune";
const PRUNE_BODY_PREFIX = "Échec de suppression du worktree ";
const PRUNE_BODY_SEP = " : ";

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

function formatPruneFailureBody(cleanPath: string, reason: string): string {
  const pathPart = truncatePathTail(cleanPath, MAX_PRUNE_PATH_LEN);
  const reasonBudget = Math.max(
    MIN_DETAIL_BUDGET,
    MAX_PRUNE_BODY_LEN -
      PRUNE_BODY_PREFIX.length -
      pathPart.length -
      PRUNE_BODY_SEP.length,
  );
  const reasonPart = truncateText(
    collapseWhitespace(reason) || "git worktree remove failed",
    reasonBudget,
  );
  return `${PRUNE_BODY_PREFIX}${pathPart}${PRUNE_BODY_SEP}${reasonPart}`;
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
  const normalizedReason = collapseWhitespace(failure.reason);
  const fingerprint = hashFingerprint([
    "wt_prune_failure",
    failure.canonical_path,
    normalizedReason,
  ]);
  return {
    body: formatPruneFailureBody(cleanPath, failure.reason),
    category: "human_action",
    delivery: deliveryFor(fingerprint, deliveries),
    fingerprint,
    observed_at: failure.failed_at,
    origin: "agent",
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

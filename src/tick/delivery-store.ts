import type { Database } from "bun:sqlite";
import type { Timestamp } from "../contracts.ts";

type DeliveryState = "sending" | "sent" | "applied" | "uncertain" | "stale";

interface DeliveryRow {
  readonly fingerprint: string;
  readonly item_id: string;
  readonly state: DeliveryState;
  readonly sent_at: string | null;
  readonly updated_at: string;
}

const DELIVERY_RANK: Readonly<Record<DeliveryState, number>> = {
  applied: 4,
  sending: 1,
  sent: 2,
  stale: 0,
  uncertain: 3,
};

const DELIVERY_SQL =
  "SELECT fingerprint, item_id, state, sent_at, updated_at FROM deliveries";
const UPSERT_DELIVERY_SQL =
  "INSERT INTO deliveries (fingerprint, item_id, state, sent_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (fingerprint) DO UPDATE SET state = excluded.state, sent_at = COALESCE(excluded.sent_at, deliveries.sent_at), updated_at = excluded.updated_at";
const RECOVER_DELIVERY_SQL =
  "UPDATE deliveries SET state = 'uncertain', updated_at = ? WHERE state IN ('sending', 'sent')";

function listDeliveries(database: Database): ReadonlyMap<string, DeliveryRow> {
  const rows = database.query<DeliveryRow, []>(DELIVERY_SQL).all();
  return new Map(rows.map((row) => [row.fingerprint, row]));
}

function readDelivery(
  database: Database,
  fingerprint: string,
): DeliveryRow | null {
  return (
    database
      .query<DeliveryRow, [string]>(`${DELIVERY_SQL} WHERE fingerprint = ?`)
      .get(fingerprint) ?? null
  );
}

function canTransitionDelivery(
  existing: DeliveryRow | null,
  nextState: DeliveryState,
  now: Timestamp,
): boolean {
  if (existing === null) {
    return true;
  }
  if (existing.state === "applied" || now < existing.updated_at) {
    return false;
  }
  return (
    now > existing.updated_at ||
    DELIVERY_RANK[nextState] >= DELIVERY_RANK[existing.state]
  );
}

function writeDelivery(
  database: Database,
  entry: Readonly<{
    fingerprint: string;
    itemId: string;
    state: DeliveryState;
    sentAt: Timestamp | null;
    now: Timestamp;
  }>,
): boolean {
  const existing = readDelivery(database, entry.fingerprint);
  if (!canTransitionDelivery(existing, entry.state, entry.now)) {
    return false;
  }
  database
    .query(UPSERT_DELIVERY_SQL)
    .run(entry.fingerprint, entry.itemId, entry.state, entry.sentAt, entry.now);
  return true;
}

function recoverInterruptedDeliveries(
  database: Database,
  now: Timestamp,
): number {
  return database.query(RECOVER_DELIVERY_SQL).run(now).changes;
}

export type { DeliveryRow, DeliveryState };
export {
  listDeliveries,
  readDelivery,
  recoverInterruptedDeliveries,
  writeDelivery,
};

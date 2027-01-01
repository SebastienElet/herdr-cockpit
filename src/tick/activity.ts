import type {
  ActivityEntry,
  ActivityEvent,
  ActivityReasonCode,
  ActivityWorkKind,
} from "./types.ts";
import {
  MAX_ACTIVITY,
  MAX_ACTIVITY_BRANCH_LENGTH,
  MAX_ACTIVITY_DETAIL_LENGTH,
  activityEntrySchema,
} from "./schema-activity.ts";
import type { Repo, Sha, WorkId } from "../contracts.ts";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
} from "node:fs";
import { parseSha, timestamp } from "../contracts.ts";
import { join } from "node:path";
import { stateWorkIdSchema } from "./schema-primitives.ts";

const ACTIVITY_FILE = "activity.jsonl";
const MAX_STATE_ACTIVITY = MAX_ACTIVITY;
const MAX_CLI_ACTIVITY_LIMIT = 500;
const MAX_TAIL_BYTES = 524_288;
const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;

interface ActivityInput {
  readonly event: ActivityEvent;
  readonly reason: ActivityReasonCode;
  readonly repo: Repo;
  readonly work_id: WorkId;
  readonly run_id: string | null;
  readonly kind?: ActivityWorkKind | undefined;
  readonly branch?: string | null | undefined;
  readonly sha?: Sha | null | undefined;
  readonly detail?: string | null | undefined;
}

interface ActivityQuery {
  readonly repo?: Repo | undefined;
  readonly event?: ActivityEvent | undefined;
  readonly limit?: number | undefined;
}

function sanitizeText(
  value: string | null | undefined,
  maxLength: number,
): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const clean = value.replaceAll(/\s+/gu, " ").trim();
  return clean.length === 0 ? undefined : clean.slice(0, maxLength);
}

function parseActivityWorkId(raw: string): WorkId | null {
  const parsed = stateWorkIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function buildEntry(
  input: ActivityInput,
  now: Readonly<Date>,
): ActivityEntry | null {
  const branch = sanitizeText(input.branch, MAX_ACTIVITY_BRANCH_LENGTH);
  const detail = sanitizeText(input.detail, MAX_ACTIVITY_DETAIL_LENGTH);
  const sha =
    typeof input.sha === "string"
      ? (parseSha(input.sha) ?? undefined)
      : undefined;
  const candidate = {
    at: timestamp(now),
    ...(branch === undefined ? {} : { branch }),
    ...(detail === undefined ? {} : { detail }),
    event: input.event,
    ...(input.kind === undefined ? {} : { kind: input.kind }),
    reason: input.reason,
    repo: input.repo,
    run_id: input.run_id,
    ...(sha === undefined ? {} : { sha }),
    work_id: input.work_id,
  };
  const parsed = activityEntrySchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function appendActivity(
  stateDirectory: string,
  input: ActivityInput,
  now: Readonly<Date>,
): ActivityEntry | null {
  const entry = buildEntry(input, now);
  if (entry === null) {
    return null;
  }
  mkdirSync(stateDirectory, { mode: PRIVATE_DIRECTORY, recursive: true });
  const path = join(stateDirectory, ACTIVITY_FILE);
  appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: PRIVATE_FILE });
  chmodSync(path, PRIVATE_FILE);
  return entry;
}

function readTailText(path: string): string {
  const descriptor = openSync(path, "r");
  try {
    const { size } = fstatSync(descriptor);
    if (size <= 0) {
      return "";
    }
    const readLength = Math.min(size, MAX_TAIL_BYTES);
    const offset = size - readLength;
    const buffer = Buffer.allocUnsafe(readLength);
    const totalRead = readSync(descriptor, buffer, 0, readLength, offset);
    const raw = buffer.subarray(0, totalRead).toString("utf8");
    if (offset === 0) {
      return raw;
    }
    const firstNewline = raw.indexOf("\n");
    return firstNewline === -1 ? "" : raw.slice(firstNewline + 1);
  } finally {
    closeSync(descriptor);
  }
}

function parseActivityLine(line: string): ActivityEntry | null {
  const trimmed = line.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed = activityEntrySchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function readActivityChronological(stateDirectory: string): ActivityEntry[] {
  const path = join(stateDirectory, ACTIVITY_FILE);
  if (!existsSync(path)) {
    return [];
  }
  try {
    return readTailText(path)
      .split("\n")
      .map((line) => parseActivityLine(line))
      .filter((entry): entry is ActivityEntry => entry !== null);
  } catch {
    return [];
  }
}

function filterActivity(
  entries: readonly ActivityEntry[],
  query: ActivityQuery,
): ActivityEntry[] {
  return entries.filter(
    (entry) =>
      (query.repo === undefined || entry.repo === query.repo) &&
      (query.event === undefined || entry.event === query.event),
  );
}

function readRecentActivity(
  stateDirectory: string,
  query: ActivityQuery = {},
): ActivityEntry[] {
  const limit = Math.max(
    1,
    Math.min(query.limit ?? MAX_STATE_ACTIVITY, MAX_CLI_ACTIVITY_LIMIT),
  );
  const filtered = filterActivity(
    readActivityChronological(stateDirectory),
    query,
  );
  return filtered.toReversed().slice(0, limit);
}

function indexLastActivityByWorkId(
  stateDirectory: string,
): Map<WorkId, ActivityEntry> {
  const latest = new Map<WorkId, ActivityEntry>();
  for (const entry of readActivityChronological(stateDirectory)) {
    latest.set(entry.work_id, entry);
  }
  return latest;
}

function recordAutoSkippedIfChanged(
  options: Readonly<{
    stateDirectory: string;
    input: Omit<ActivityInput, "event">;
    now: Readonly<Date>;
    latestByWorkId: ReadonlyMap<WorkId, ActivityEntry>;
  }>,
): ActivityEntry | null {
  const { input, latestByWorkId, now, stateDirectory } = options;
  const previous = latestByWorkId.get(input.work_id);
  if (
    previous !== undefined &&
    previous.event === "auto_skipped" &&
    previous.reason === input.reason
  ) {
    return null;
  }
  return appendActivity(
    stateDirectory,
    { ...input, event: "auto_skipped" },
    now,
  );
}

function projectActivity(
  source: Readonly<{
    activity?: readonly ActivityEntry[] | undefined;
    stateDirectory?: string | undefined;
  }>,
): readonly ActivityEntry[] {
  if (source.activity !== undefined) {
    return source.activity.slice(0, MAX_STATE_ACTIVITY);
  }
  if (source.stateDirectory !== undefined && source.stateDirectory !== "") {
    return readRecentActivity(source.stateDirectory, {
      limit: MAX_STATE_ACTIVITY,
    });
  }
  return [];
}

export type { ActivityInput, ActivityQuery };
export {
  ACTIVITY_FILE,
  MAX_CLI_ACTIVITY_LIMIT,
  MAX_STATE_ACTIVITY,
  appendActivity,
  filterActivity,
  indexLastActivityByWorkId,
  parseActivityWorkId,
  projectActivity,
  readActivityChronological,
  readRecentActivity,
  recordAutoSkippedIfChanged,
};

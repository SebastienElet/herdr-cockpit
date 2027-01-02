import type { ActivityEntry, ActivityEvent } from "./types.ts";
import { EXIT, parseRepo } from "../contracts.ts";
import {
  MAX_CLI_ACTIVITY_LIMIT,
  MAX_STATE_ACTIVITY,
  filterActivity,
  readActivityChronological,
} from "./activity.ts";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import { activityEventSchema } from "./schema-activity.ts";
import { resolvePaths } from "../paths.ts";

const SHORT_SHA_LEN = 7;
const VALUE_FLAGS = new Set(["--repo", "--event", "--limit"]);
const BOOL_FLAGS = new Set(["--json"]);

function parseCliFlags(
  argv: readonly string[],
  valueFlags: ReadonlySet<string>,
  boolFlags: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (values.has(token)) {
      return null;
    }
    if (valueFlags.has(token)) {
      const next = argv[index + 1];
      if (
        next === undefined ||
        (token !== "--answer" && token !== "--prompt" && next.startsWith("--"))
      ) {
        return null;
      }
      values.set(token, next);
      index += 1;
    } else if (boolFlags.has(token)) {
      values.set(token, "true");
    } else {
      return null;
    }
    index += 1;
  }
  return values;
}

function parseLimit(raw: string | undefined): number | null {
  if (raw === undefined) {
    return MAX_STATE_ACTIVITY;
  }
  const value = Number(raw);
  return Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_CLI_ACTIVITY_LIMIT
    ? value
    : null;
}

function parseEvent(raw: string | undefined): ActivityEvent | undefined | null {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = activityEventSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parseRepoFlag(raw: string | undefined): Repo | undefined | null {
  return raw === undefined ? undefined : parseRepo(raw);
}

function formatActivityText(entries: readonly ActivityEntry[]): string {
  if (entries.length === 0) {
    return "(no activity)\n";
  }
  return `${entries
    .map((entry) => {
      const extras = [
        entry.kind,
        entry.reason,
        entry.run_id === null ? undefined : `run=${entry.run_id}`,
        entry.branch === undefined ? undefined : `branch=${entry.branch}`,
        entry.sha === undefined
          ? undefined
          : `sha=${entry.sha.slice(0, SHORT_SHA_LEN)}`,
        entry.detail,
      ].filter((part): part is string => part !== undefined);
      return `${entry.at}  ${entry.repo}  ${entry.event}  ${entry.work_id}  ${extras.join(" · ")}`;
    })
    .join("\n")}\n`;
}

function dispatchActivity(
  flags: readonly string[],
  io: Io,
  usage: string,
): Promise<number> {
  const parsed = parseCliFlags(flags, VALUE_FLAGS, BOOL_FLAGS);
  const repo = parseRepoFlag(parsed?.get("--repo"));
  const event = parseEvent(parsed?.get("--event"));
  const limit = parseLimit(parsed?.get("--limit"));
  if (parsed === null || repo === null || event === null || limit === null) {
    io.err(usage);
    return Promise.resolve(EXIT.usage);
  }
  const paths = resolvePaths(io.env);
  const all = filterActivity(readActivityChronological(paths.stateDirectory), {
    event,
    repo,
  });
  const items = all.toReversed().slice(0, limit);
  if (parsed.has("--json")) {
    io.out(`${JSON.stringify({ items, total: all.length, v: 1 })}\n`);
  } else {
    io.out(formatActivityText(items));
  }
  return Promise.resolve(EXIT.ok);
}

export { dispatchActivity, parseCliFlags };

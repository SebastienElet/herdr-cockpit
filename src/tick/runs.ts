import type { AutoMergedPullRequestRow, DeliveryRow } from "./run-store.ts";
import type { RunResult, VerdictFile } from "./schemas.ts";
import { listAutoMerges, listDeliveries } from "./run-store.ts";
import { runResultSchema, verdictFileSchema } from "./schemas.ts";
import type { RunRow } from "./types.ts";
import type { SourceError } from "../contracts.ts";
import type { ZodType } from "zod";
import { join } from "node:path";
import { openRegistry } from "../registry.ts";
import { readFileSync } from "node:fs";
import { readOverrides } from "../overrides/store.ts";

const MAX_RUNS = 100;

type FileRead<Value> =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly value: Value }
  | { readonly kind: "invalid"; readonly error: SourceError };

function readRegistry(
  path: string,
  now: Readonly<Date> = new Date(),
): {
  autoMerges: readonly AutoMergedPullRequestRow[];
  deliveries: ReadonlyMap<string, DeliveryRow>;
  openWorktrees: ReadonlySet<string>;
  overrides: ReadonlyMap<string, unknown>;
  runs: RunRow[];
} {
  const database = openRegistry(path);
  try {
    const runs = database
      .query<RunRow, [number]>(
        "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, title, started_at, updated_at FROM runs ORDER BY updated_at DESC, attempt DESC LIMIT ?",
      )
      .all(MAX_RUNS);
    const openRows = database
      .query<{ work_key: string }, []>(
        "SELECT work_key FROM worktrees WHERE finished_at IS NULL",
      )
      .all();
    return {
      autoMerges: listAutoMerges(database, now),
      deliveries: listDeliveries(database),
      openWorktrees: new Set(openRows.map((row) => row.work_key)),
      overrides: readOverrides(database),
      runs,
    };
  } finally {
    database.close();
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readJsonFile<Value extends { readonly run_id: string }>(
  path: string,
  runId: string,
  schema: ZodType<Value>,
): FileRead<Value> {
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { kind: "absent" };
  }
  const parsed = schema.safeParse(parseJson(text));
  if (parsed.success && parsed.data.run_id === runId) {
    return { kind: "valid", value: parsed.data };
  }
  return {
    error: {
      code: "schema",
      message: `invalid result file: ${path}`,
      source: `run:${runId}`,
    },
    kind: "invalid",
  };
}

function readRunResult(
  stateDirectory: string,
  runId: string,
): FileRead<RunResult> {
  return readJsonFile(
    join(stateDirectory, "runs", `${runId}.json`),
    runId,
    runResultSchema,
  );
}

function readVerdict(
  stateDirectory: string,
  runId: string,
): FileRead<VerdictFile> {
  return readJsonFile(
    join(stateDirectory, "verdicts", `${runId}.json`),
    runId,
    verdictFileSchema,
  );
}

export type { FileRead };
export type { RunResult, VerdictFile } from "./schemas.ts";
export { readRegistry, readRunResult, readVerdict };

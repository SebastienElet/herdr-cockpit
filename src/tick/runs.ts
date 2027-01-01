import type { AutoMergedPullRequestRow, DeliveryRow } from "./run-store.ts";
import { listAutoMerges, listDeliveries } from "./run-store.ts";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { RunRow } from "./types.ts";
import type { SourceError } from "../contracts.ts";
import { join } from "node:path";
import { openRegistry } from "../registry.ts";
import { readFileSync } from "node:fs";
import { readOverrides } from "../overrides/store.ts";
import runSchema from "../../schemas/run.schema.json" with { type: "json" };
import verdictSchema from "../../schemas/verdict.schema.json" with { type: "json" };

const MAX_RUNS = 100;

interface RunResult {
  readonly run_id: string;
  readonly branch: string;
  readonly finished_at: string;
  readonly outcome: "pr_opened" | "pushed" | "no_change" | "blocked";
  readonly head_sha: string | null;
  readonly pr: { readonly number: number; readonly url: string } | null;
  readonly summary: string;
}

interface VerdictFile {
  readonly run_id: string;
  readonly head_sha: string;
  readonly verdict: "approved" | "changes-needed" | "commented";
  readonly reviewed_at: string;
}

type FileRead<Value> =
  | { readonly kind: "absent" }
  | { readonly kind: "valid"; readonly value: Value }
  | { readonly kind: "invalid"; readonly error: SourceError };

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const isRunResult = ajv.compile<RunResult>(runSchema);
const isVerdictFile = ajv.compile<VerdictFile>(verdictSchema);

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
        "SELECT run_id, work_key AS work_id, attempt, kind, repo, sha, terminal_id, state, verdict, started_at, updated_at FROM runs ORDER BY updated_at DESC, attempt DESC LIMIT ?",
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
  validate: (value: unknown) => value is Value,
): FileRead<Value> {
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { kind: "absent" };
  }
  const value = parseJson(text);
  if (validate(value) && value.run_id === runId) {
    return { kind: "valid", value };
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
    isRunResult,
  );
}

function readVerdict(
  stateDirectory: string,
  runId: string,
): FileRead<VerdictFile> {
  return readJsonFile(
    join(stateDirectory, "verdicts", `${runId}.json`),
    runId,
    isVerdictFile,
  );
}

export type { FileRead, RunResult, VerdictFile };
export { readRegistry, readRunResult, readVerdict };

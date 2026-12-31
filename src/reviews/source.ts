import type { Envelope, SourceError } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { ToolResult } from "../process.ts";
import { timestamp } from "../contracts.ts";

const TOOL_TIMEOUT_MS = 10_000;
const DETAIL_LENGTH = 300;
const COMMAND_WORDS = 2;
const LIST_CAP = 500;
const AUTH_PATTERN =
  /auth|log ?in|credential|token|\b401\b|\b403\b|no active context/iu;

type Fetched<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: SourceError };

type FailedResult = Exclude<ToolResult, { readonly kind: "ok" }>;

interface Collected<Item> {
  readonly items: readonly Item[];
  readonly errors: readonly SourceError[];
}

function detailOf(stderr: string): string {
  const line = stderr.trim().split("\n")[0] ?? "";
  return line.slice(0, DETAIL_LENGTH) || "no diagnostic";
}

function commandOf(argv: readonly string[]): string {
  return argv.slice(0, COMMAND_WORDS).join(" ");
}

function toolError(
  source: string,
  command: string,
  result: FailedResult,
): SourceError {
  if (result.kind === "timeout") {
    return { code: "timeout", message: `${command}: timed out`, source };
  }
  if (result.kind === "missing") {
    return {
      code: "source",
      message: `${command}: ${detailOf(result.message)}`,
      source,
    };
  }
  return {
    code: AUTH_PATTERN.test(result.stderr) ? "auth" : "source",
    message: `${command} exited ${result.code}: ${detailOf(result.stderr)}`,
    source,
  };
}

async function runText(
  io: Io,
  source: string,
  argv: readonly string[],
): Promise<Fetched<string>> {
  const result = await io.runTool(argv, { timeoutMs: TOOL_TIMEOUT_MS });
  return result.kind === "ok"
    ? { ok: true, value: result.stdout }
    : { error: toolError(source, commandOf(argv), result), ok: false };
}

function schemaError(source: string, message: string): SourceError {
  return { code: "schema", message: message.slice(0, DETAIL_LENGTH), source };
}

async function runJson(
  io: Io,
  source: string,
  argv: readonly string[],
): Promise<Fetched<unknown>> {
  const text = await runText(io, source, argv);
  if (!text.ok) {
    return text;
  }
  try {
    return { ok: true, value: JSON.parse(text.value) as unknown };
  } catch {
    return {
      error: schemaError(source, `${commandOf(argv)}: stdout is not JSON`),
      ok: false,
    };
  }
}

function envelope<Item>(
  io: Io,
  source: string,
  collected: Collected<Item>,
): Envelope<Item> {
  return {
    complete: collected.errors.length === 0,
    errors: collected.errors,
    items: collected.items,
    observed_at: timestamp(io.now()),
    source,
    v: 1,
  };
}

function failure<Item>(
  io: Io,
  source: string,
  error: SourceError,
): Envelope<Item> {
  return envelope<Item>(io, source, { errors: [error], items: [] });
}

function capped(
  source: string,
  command: string,
  raws: readonly unknown[],
): Readonly<{ raws: readonly unknown[]; errors: readonly SourceError[] }> {
  if (raws.length <= LIST_CAP) {
    return { errors: [], raws };
  }
  const message = `${command}: more than ${LIST_CAP} pull requests, list truncated`;
  return {
    errors: [{ code: "partial", message, source }],
    raws: raws.slice(0, LIST_CAP),
  };
}

function partition<Item>(
  parsed: readonly Readonly<Fetched<Item>>[],
  extraErrors: readonly SourceError[],
): Collected<Item> {
  const items: Item[] = [];
  const errors: SourceError[] = [];
  for (const result of parsed) {
    if (result.ok) {
      items.push(result.value);
    } else {
      errors.push(result.error);
    }
  }
  return { errors: [...errors, ...extraErrors], items };
}

export type { Collected, Fetched };
export {
  LIST_CAP,
  capped,
  envelope,
  failure,
  partition,
  runJson,
  runText,
  schemaError,
};

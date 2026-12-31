import type { Envelope, SourceError } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { timestamp } from "../contracts.ts";

const TIMEOUT_MS = 10_000;
const LIST_CAP = 500;
const DETAIL_LENGTH = 300;
const COMMAND_WORDS = 2;
const AUTH = /auth|log ?in|credential|token|\b40[13]\b|no active context/iu;

type Fetched<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: SourceError };

function fail(
  source: string,
  code: SourceError["code"],
  message: string,
): Fetched<never> {
  return {
    error: { code, message: message.slice(0, DETAIL_LENGTH), source },
    ok: false,
  };
}

async function runJson(
  io: Io,
  source: string,
  argv: readonly string[],
): Promise<Fetched<unknown>> {
  const result = await io.runTool(argv, { timeoutMs: TIMEOUT_MS });
  const command = argv.slice(0, COMMAND_WORDS).join(" ");
  if (result.kind === "timeout") {
    return fail(source, "timeout", `${command}: timed out`);
  }
  if (result.kind === "ok") {
    try {
      return { ok: true, value: JSON.parse(result.stdout) as unknown };
    } catch {
      return fail(source, "schema", `${command}: stdout is not JSON`);
    }
  }
  const failed = result.kind === "failed";
  const detail = failed
    ? `exited ${result.code}: ${result.stderr}`
    : result.message;
  const code = failed && AUTH.test(result.stderr) ? "auth" : "source";
  return fail(source, code, `${command} ${detail.trim().split("\n")[0] ?? ""}`);
}

function capped(
  source: string,
  raws: readonly unknown[],
): readonly Fetched<unknown>[] {
  const kept = raws
    .slice(0, LIST_CAP)
    .map((value) => ({ ok: true, value }) as const);
  return raws.length > LIST_CAP
    ? [
        ...kept,
        fail(
          source,
          "partial",
          `more than ${LIST_CAP} pull requests, list truncated`,
        ),
      ]
    : kept;
}

function envelope<Item>(
  io: Io,
  source: string,
  results: readonly Fetched<Item>[],
): Envelope<Item> {
  const items = results.flatMap((result) => (result.ok ? [result.value] : []));
  const errors = results.flatMap((result) => (result.ok ? [] : [result.error]));
  return {
    complete: errors.length === 0,
    errors,
    items,
    observed_at: timestamp(io.now()),
    source,
    v: 1,
  };
}

export type { Fetched };
export { LIST_CAP, capped, envelope, fail, runJson };

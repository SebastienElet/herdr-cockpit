import { LockBusyError, withLock } from "../lock.ts";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import { formatSchemaError, stateSchema } from "./schemas.ts";
import type { State } from "./types.ts";
import { dirname } from "node:path";

const MAX_STATE_BYTES = 786_432;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;
const STATE_LOCK_TIMEOUT_SECONDS = 5;

type Publication =
  | { readonly ok: true; readonly bytes: number }
  | { readonly ok: false; readonly error: string };

function readPreviousState(path: string): State | null {
  try {
    const parsed = stateSchema.safeParse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeAtomically(path: string, content: string): void {
  mkdirSync(dirname(path), { mode: PRIVATE_DIRECTORY, recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  const fd = openSync(temporary, "w", PRIVATE_FILE);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

function fitActivityWithinLimit(state: State): {
  readonly content: string;
  readonly bytes: number;
} {
  let content = `${JSON.stringify(state)}\n`;
  let bytes = Buffer.byteLength(content);
  if (
    bytes < MAX_STATE_BYTES ||
    state.activity === undefined ||
    state.activity.length === 0
  ) {
    return { bytes, content };
  }
  const trimmed = [...state.activity];
  while (bytes >= MAX_STATE_BYTES && trimmed.length > 0) {
    trimmed.pop();
    content = `${JSON.stringify({ ...state, activity: trimmed })}\n`;
    bytes = Buffer.byteLength(content);
  }
  return { bytes, content };
}

function publish(path: string, state: State): Publication {
  const parsed = stateSchema.safeParse(state);
  if (!parsed.success) {
    return {
      error: `state.json violates its schema: ${formatSchemaError(parsed.error.issues)}`,
      ok: false,
    };
  }
  const { bytes, content } = fitActivityWithinLimit(parsed.data);
  if (bytes >= MAX_STATE_BYTES) {
    return {
      error: `state.json would be ${bytes} bytes (limit ${MAX_STATE_BYTES})`,
      ok: false,
    };
  }
  writeAtomically(path, content);
  return { bytes, ok: true };
}

type StateLockResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: string };

async function withStateLock<Value>(
  lockPath: string,
  critical: () => Promise<Value> | Value,
  timeoutSeconds = STATE_LOCK_TIMEOUT_SECONDS,
): Promise<StateLockResult<Value>> {
  try {
    return {
      ok: true,
      value: await withLock(lockPath, timeoutSeconds, critical),
    };
  } catch (error) {
    if (error instanceof LockBusyError) {
      return { error: error.message, ok: false };
    }
    throw error;
  }
}

export type { Publication, StateLockResult };
export { publish, readPreviousState, withStateLock };

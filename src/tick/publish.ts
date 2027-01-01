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
import { Ajv2020 } from "ajv/dist/2020.js";
import type { State } from "./types.ts";
import { dirname } from "node:path";
import stateSchema from "../../schemas/state.schema.json" with { type: "json" };

const MAX_STATE_BYTES = 786_432;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;
const STATE_LOCK_TIMEOUT_SECONDS = 5;

const ajv = new Ajv2020({
  allErrors: false,
  allowUnionTypes: true,
  strict: true,
});
const isState = ajv.compile<State>(stateSchema);

type Publication =
  | { readonly ok: true; readonly bytes: number }
  | { readonly ok: false; readonly error: string };

function readPreviousState(path: string): State | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isState(value) ? value : null;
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

function publish(path: string, state: State): Publication {
  if (!isState(state)) {
    return {
      error: `state.json violates its schema: ${ajv.errorsText(isState.errors)}`,
      ok: false,
    };
  }
  const content = `${JSON.stringify(state)}\n`;
  const bytes = Buffer.byteLength(content);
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

import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";

const LOCKF = "/usr/bin/lockf";
const LOCK_FD = 3;
const EX_TEMPFAIL = 75;
const PRIVATE_FILE = 0o600;
const PRIVATE_DIRECTORY = 0o700;

class LockBusyError extends Error {
  public override readonly name = "LockBusyError";

  public constructor(public readonly path: string) {
    super(`lock busy: ${path}`);
  }
}

/*
 * The fd form of lockf(1) flocks the open file description it inherits;
 * flock(2) ties the lock to that description, so it stays held by this
 * process after lockf exits and the kernel releases it if this process
 * dies, even on SIGKILL.
 */
function acquire(path: string, timeoutSeconds: number): number {
  mkdirSync(dirname(path), { mode: PRIVATE_DIRECTORY, recursive: true });
  const fd = openSync(path, "a", PRIVATE_FILE);
  const result = Bun.spawnSync(
    [LOCKF, "-s", "-t", String(timeoutSeconds), String(LOCK_FD)],
    { stdio: ["ignore", "ignore", "pipe", fd] },
  );
  if (result.exitCode === 0) {
    return fd;
  }
  closeSync(fd);
  if (result.exitCode === EX_TEMPFAIL) {
    throw new LockBusyError(path);
  }
  throw new Error(
    `lockf failed (${result.exitCode}): ${result.stderr.toString().trim()}`,
  );
}

async function withLock<Result>(
  path: string,
  timeoutSeconds: number,
  critical: () => Promise<Result> | Result,
): Promise<Result> {
  const fd = acquire(path, timeoutSeconds);
  try {
    return await critical();
  } finally {
    closeSync(fd);
  }
}

export { LockBusyError, withLock };

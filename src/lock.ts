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
async function acquire(path: string, timeoutSeconds: number): Promise<number> {
  mkdirSync(dirname(path), { mode: PRIVATE_DIRECTORY, recursive: true });
  const fd = openSync(path, "a", PRIVATE_FILE);
  let locked = false;
  try {
    const child = Bun.spawn(
      [LOCKF, "-s", "-t", String(timeoutSeconds), String(LOCK_FD)],
      { stdio: ["ignore", "ignore", "pipe", fd] },
    );
    const [exitCode, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
    ]);
    if (exitCode === 0) {
      locked = true;
      return fd;
    }
    if (exitCode === EX_TEMPFAIL) {
      throw new LockBusyError(path);
    }
    throw new Error(`lockf failed (${exitCode}): ${stderr.trim()}`);
  } finally {
    if (!locked) {
      closeSync(fd);
    }
  }
}

async function withLock<Result>(
  path: string,
  timeoutSeconds: number,
  critical: () => Promise<Result> | Result,
): Promise<Result> {
  const fd = await acquire(path, timeoutSeconds);
  try {
    return await critical();
  } finally {
    closeSync(fd);
  }
}

export { LockBusyError, withLock };

import { EXIT, parseRepo } from "../contracts.ts";
import { FULL_AUTO_BLOCKERS, appendAudit } from "./store.ts";
import type { ArbitrateArgs } from "./prepare.ts";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import { loadConfig } from "../config.ts";
import { prepareBatch } from "./prepare.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

function runArbitrate(args: ArbitrateArgs, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  if (args.mode === "full_auto") {
    const detail = { blockers: FULL_AUTO_BLOCKERS, mode: "full_auto" };
    appendAudit(
      paths.stateDirectory,
      { detail, event: "arbitrate_full_auto_blocked", repo: args.repo },
      io.now(),
    );
    io.err(
      `cockpit-tick arbitrate: full_auto locked (${FULL_AUTO_BLOCKERS.join("; ")})\n`,
    );
    return Promise.resolve(EXIT.conflict);
  }
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick arbitrate: ${loaded.error}\n`);
    return Promise.resolve(EXIT.usage);
  }
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () =>
    prepareBatch({ args, config: loaded.config, io, paths }),
  );
}

function parseRepoStrict(raw: string | undefined): Repo | null {
  return raw === undefined ? null : parseRepo(raw);
}

export { parseRepoStrict, runArbitrate };

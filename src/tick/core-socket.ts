import { dirname, join } from "node:path";
import type { Environment } from "../paths.ts";
import { existsSync } from "node:fs";
import { expandHome } from "../paths.ts";

const DEFAULT_SESSION = "default";
const LOCKF = "/usr/bin/lockf";
const EX_TEMPFAIL = 75;

function coreSocketPath(environment: Environment): string {
  if (environment.HC_SOCKET !== undefined && environment.HC_SOCKET !== "") {
    return expandHome(environment.HC_SOCKET, environment);
  }
  const session =
    environment.HC_SESSION !== undefined && environment.HC_SESSION !== ""
      ? environment.HC_SESSION
      : DEFAULT_SESSION;
  const stateHome =
    environment.XDG_STATE_HOME !== undefined &&
    environment.XDG_STATE_HOME !== ""
      ? expandHome(environment.XDG_STATE_HOME, environment)
      : expandHome("~/.local/state", environment);
  return join(stateHome, "herdr-core", session, `${session}.sock`);
}

function corePidAlive(environment: Environment): boolean {
  const socket = coreSocketPath(environment);
  if (!existsSync(socket)) {
    return false;
  }
  const coreLock = join(dirname(socket), "core.lock");
  if (!existsSync(coreLock)) {
    return false;
  }
  const probe = Bun.spawnSync(
    [LOCKF, "-s", "-t", "0", coreLock, "/usr/bin/true"],
    {
      stdio: ["ignore", "ignore", "ignore"],
    },
  );
  return probe.exitCode === EX_TEMPFAIL;
}

export { corePidAlive, coreSocketPath };

import { existsSync, readFileSync } from "node:fs";
import type { Environment } from "../paths.ts";
import { expandHome } from "../paths.ts";
import { join } from "node:path";
import { z } from "zod";

const DEFAULT_SESSION = "default";
const coreMetaSchema = z.object({ pid: z.int().positive() });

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
  const coreJson = join(socket, "..", "core.json");
  try {
    const parsed = coreMetaSchema.safeParse(
      JSON.parse(readFileSync(coreJson, "utf8")),
    );
    if (parsed.success) {
      process.kill(parsed.data.pid, 0);
      return true;
    }
  } catch {
    return existsSync(socket);
  }
  return true;
}

export { corePidAlive, coreSocketPath };

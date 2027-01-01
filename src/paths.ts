import { homedir } from "node:os";
import { join } from "node:path";

interface Paths {
  readonly config: string;
  readonly stateDirectory: string;
  readonly state: string;
  readonly stateLock: string;
  readonly registry: string;
  readonly lock: string;
}

type Environment = Readonly<Record<string, string | undefined>>;

function resolvePaths(environment: Environment = process.env): Paths {
  const home = environment.HOME ?? homedir();
  const configHome = environment.XDG_CONFIG_HOME ?? join(home, ".config");
  const stateHome = environment.XDG_STATE_HOME ?? join(home, ".local", "state");
  const stateDirectory = join(stateHome, "herdr-cockpit");
  return {
    config: join(configHome, "herdr-cockpit", "config.toml"),
    lock: join(stateDirectory, "cockpit.lock"),
    registry: join(stateDirectory, "registry.sqlite"),
    state: join(stateDirectory, "state.json"),
    stateDirectory,
    stateLock: join(stateDirectory, "state.lock"),
  };
}

function expandHome(
  path: string,
  environment: Environment = process.env,
): string {
  return path === "~" || path.startsWith("~/")
    ? join(environment.HOME ?? homedir(), path.slice(1))
    : path;
}

export type { Environment, Paths };
export { expandHome, resolvePaths };

import { checkCapacity, resolveLaunchTarget } from "./launch-target.ts";
import { effectiveConfig, readOverrides } from "../overrides/store.ts";
import { executeLaunch, withLaunchLock } from "./launch-exec.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { LaunchCommand } from "./launch-target.ts";
import type { Sources } from "./types.ts";
import { collectAgents } from "./hc.ts";
import { loadConfig } from "../config.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";

function runLaunch(
  command: LaunchCommand,
  sources: Sources,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick: ${loaded.error}\n`);
    return Promise.resolve(EXIT.usage);
  }
  return withLaunchLock(paths.lock, async () => {
    const database = openRegistry(paths.registry);
    try {
      const effective = effectiveConfig(loaded.config, readOverrides(database));
      const target = await resolveLaunchTarget(
        command,
        {
          database,
          effective,
          sources,
          stateDirectory: paths.stateDirectory,
        },
        io,
      );
      if (!target.ok) {
        io.err(`cockpit-tick: ${target.error}\n`);
        return target.code;
      }
      const agents = await collectAgents([...effective.repos.keys()], io);
      if (!agents.status.ok) {
        io.err(`cockpit-tick: hc unavailable (${agents.status.error})\n`);
        return EXIT.source;
      }
      const capError = checkCapacity(effective, target.repo, agents);
      if (capError !== null) {
        io.err(`cockpit-tick: ${capError}\n`);
        return EXIT.conflict;
      }
      return await executeLaunch({ command, database, io, paths, target });
    } finally {
      database.close();
    }
  });
}

export { runLaunch };

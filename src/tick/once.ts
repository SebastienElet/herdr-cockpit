import type { Sources, State } from "./types.ts";
import { publish, readPreviousState } from "./publish.ts";
import { readRegistry, reconcileOpenRuns } from "./reconcile.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { collect } from "./collect.ts";
import { effectiveConfig } from "../overrides/store.ts";
import { loadConfig } from "../config.ts";
import { project } from "./project.ts";
import { resolvePaths } from "../paths.ts";

function complete(state: State): boolean {
  return (
    state.sources.hc.complete &&
    Object.values(state.sources.repos).every(
      (repo) => repo.forge.complete && repo.tracker.complete,
    )
  );
}

async function runOnce(
  options: Readonly<{ json: boolean; readOnly: boolean }>,
  sources: Sources,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick: ${loaded.error}\n`);
    return EXIT.usage;
  }
  const registry = readRegistry(paths.registry);
  const config = effectiveConfig(loaded.config, registry.overrides);
  const snapshot = await collect(
    { config, io, sources, stateDirectory: paths.stateDirectory },
    registry.runs,
  );
  const reconciled = options.readOnly
    ? { arbitrations: [], runs: registry.runs }
    : await reconcileOpenRuns(
        snapshot,
        { ...paths, openWorktrees: registry.openWorktrees },
        io,
      );
  const state = project(
    {
      ...snapshot,
      arbitrations: reconciled.arbitrations,
      deliveries: registry.deliveries,
      runs: reconciled.runs,
      stateDirectory: paths.stateDirectory,
    },
    readPreviousState(paths.state),
    io.now(),
  );
  const publication = publish(paths.state, state);
  if (!publication.ok) {
    io.err(`cockpit-tick: ${publication.error}\n`);
    return EXIT.partial;
  }
  const isComplete = complete(state);
  if (options.json) {
    io.out(
      `${JSON.stringify({ bytes: publication.bytes, complete: isComplete, errors: state.errors, path: paths.state, v: 1 })}\n`,
    );
  }
  return isComplete ? EXIT.ok : EXIT.partial;
}

export { runOnce };

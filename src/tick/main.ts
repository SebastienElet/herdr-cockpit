import type { Io, Tool } from "../tool.ts";
import type { Sources, State } from "./types.ts";
import { publish, readPreviousState } from "./publish.ts";
import { EXIT } from "../contracts.ts";
import { collect } from "./collect.ts";
import { effectiveConfig } from "../overrides/store.ts";
import { loadConfig } from "../config.ts";
import { project } from "./project.ts";
import { readRegistry } from "./runs.ts";
import { resolvePaths } from "../paths.ts";

const USAGE = "Usage: cockpit-tick once [--read-only] [--json]\n";
const ONCE_FLAGS = new Set(["--read-only", "--json"]);

function complete(state: State): boolean {
  return (
    state.sources.hc.complete &&
    Object.values(state.sources.repos).every(
      (repo) => repo.forge.complete && repo.tracker.complete,
    )
  );
}

async function once(json: boolean, sources: Sources, io: Io): Promise<number> {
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
  const state = project(snapshot, readPreviousState(paths.state), io.now());
  const publication = publish(paths.state, state);
  if (!publication.ok) {
    io.err(`cockpit-tick: ${publication.error}\n`);
    return EXIT.partial;
  }
  const isComplete = complete(state);
  if (json) {
    io.out(
      `${JSON.stringify({ bytes: publication.bytes, complete: isComplete, errors: state.errors, path: paths.state, v: 1 })}\n`,
    );
  }
  return isComplete ? EXIT.ok : EXIT.partial;
}

function tick(sources: Sources): Tool {
  return (argv, io) => {
    const [verb, ...flags] = argv;
    if (verb !== "once" || flags.some((flag) => !ONCE_FLAGS.has(flag))) {
      io.err(USAGE);
      return Promise.resolve(EXIT.usage);
    }
    return once(flags.includes("--json"), sources, io);
  };
}

export { tick };

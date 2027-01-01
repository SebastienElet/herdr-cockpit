import type { Sources, State } from "./types.ts";
import { publish, readPreviousState } from "./publish.ts";
import {
  readRegistry,
  reconcileOpenRuns,
  recordResumedInterventions,
} from "./reconcile.ts";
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
      (repo) =>
        repo.forge.complete &&
        repo.tracker.complete &&
        (repo.triage?.complete ?? true),
    )
  );
}

function publishAndFinish(
  input: Readonly<{
    agents: Parameters<typeof recordResumedInterventions>[1]["agents"];
    deliveries: Parameters<typeof recordResumedInterventions>[1]["deliveries"];
    json: boolean;
    now: Readonly<Date>;
    path: string;
    previous: State | null;
    runs: Parameters<typeof recordResumedInterventions>[1]["runs"];
    state: State;
    stateDirectory: string;
  }>,
  io: Io,
): number {
  const publication = publish(input.path, input.state);
  if (!publication.ok) {
    io.err(`cockpit-tick: ${publication.error}\n`);
    return EXIT.partial;
  }
  recordResumedInterventions(
    {
      environment: io.env,
      now: input.now,
      stateDirectory: input.stateDirectory,
    },
    {
      agents: input.agents,
      current: input.state,
      deliveries: input.deliveries,
      previous: input.previous,
      runs: input.runs,
    },
  );
  const isComplete = complete(input.state);
  if (input.json) {
    io.out(
      `${JSON.stringify({ bytes: publication.bytes, complete: isComplete, errors: input.state.errors, path: input.path, v: 1 })}\n`,
    );
  }
  return isComplete ? EXIT.ok : EXIT.partial;
}

function projectTickState(
  input: Readonly<{
    deliveries: ReturnType<typeof readRegistry>["deliveries"];
    now: Readonly<Date>;
    previous: State | null;
    reconciled: Awaited<ReturnType<typeof reconcileOpenRuns>>;
    snapshot: Awaited<ReturnType<typeof collect>>;
    stateDirectory: string;
  }>,
): State {
  return project(
    {
      ...input.snapshot,
      arbitrations: input.reconciled.arbitrations,
      deliveries: input.deliveries,
      pruneFailures: input.reconciled.pruneFailures,
      runs: input.reconciled.runs,
      stateDirectory: input.stateDirectory,
    },
    input.previous,
    input.now,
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
  const reconciled = await reconcileOpenRuns(
    snapshot,
    { ...paths, openWorktrees: registry.openWorktrees },
    { io, readOnly: options.readOnly },
  );
  const previous = readPreviousState(paths.state);
  const now = io.now();
  const state = projectTickState({
    deliveries: registry.deliveries,
    now,
    previous,
    reconciled,
    snapshot,
    stateDirectory: paths.stateDirectory,
  });
  return publishAndFinish(
    {
      agents: snapshot.agents,
      deliveries: registry.deliveries,
      json: options.json,
      now,
      path: paths.state,
      previous,
      runs: reconciled.runs,
      state,
      stateDirectory: paths.stateDirectory,
    },
    io,
  );
}

export { runOnce };

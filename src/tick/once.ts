import {
  type Publication,
  publish,
  readPreviousState,
  withStateLock,
} from "./publish.ts";
import type { Sources, State } from "./types.ts";
import {
  effectiveConfig,
  readOverridesFromRegistry,
} from "../overrides/store.ts";
import {
  filterUndismissedPruneFailures,
  readFeedbackRecordsFromRegistry,
  readHarnessFingerprint,
  readRegistry,
  reconcileOpenRuns,
  recordResumedInterventions,
} from "./reconcile.ts";
import type { Config } from "../config.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Paths } from "../paths.ts";
import { collect } from "./collect.ts";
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

function finishPublication(
  input: Readonly<{
    agents: Parameters<typeof recordResumedInterventions>[1]["agents"];
    deliveries: Parameters<typeof recordResumedInterventions>[1]["deliveries"];
    json: boolean;
    now: Readonly<Date>;
    path: string;
    previous: State | null;
    publication: Publication;
    runs: Parameters<typeof recordResumedInterventions>[1]["runs"];
    state: State;
    stateDirectory: string;
  }>,
  io: Io,
): number {
  if (!input.publication.ok) {
    io.err(`cockpit-tick: ${input.publication.error}\n`);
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
      `${JSON.stringify({ bytes: input.publication.bytes, complete: isComplete, errors: input.state.errors, path: input.path, v: 1 })}\n`,
    );
  }
  return isComplete ? EXIT.ok : EXIT.partial;
}

function projectTickState(
  input: Readonly<{
    autoMerges: ReturnType<typeof readRegistry>["autoMerges"];
    deliveries: ReturnType<typeof readRegistry>["deliveries"];
    feedbackRecords: ReturnType<typeof readFeedbackRecordsFromRegistry>;
    harnessFingerprint: string | null;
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
      autoMerges: input.autoMerges,
      deliveries: input.deliveries,
      feedbackRecords: input.feedbackRecords,
      harnessFingerprint: input.harnessFingerprint,
      pruneFailures: input.reconciled.pruneFailures,
      runs: input.reconciled.runs,
      stateDirectory: input.stateDirectory,
    },
    input.previous,
    input.now,
  );
}

interface PublishedTick {
  readonly now: Readonly<Date>;
  readonly previous: State | null;
  readonly publication: Publication;
  readonly state: State;
}

function projectAndPublishLocked(
  input: Readonly<{
    config: Config;
    io: Io;
    paths: Paths;
    reconciled: Awaited<ReturnType<typeof reconcileOpenRuns>>;
    registry: Readonly<
      Pick<ReturnType<typeof readRegistry>, "autoMerges" | "deliveries">
    >;
    snapshot: Awaited<ReturnType<typeof collect>>;
  }>,
): Promise<
  | { readonly ok: true; readonly value: PublishedTick }
  | { readonly ok: false; readonly error: string }
> {
  return withStateLock(input.paths.stateLock, () => {
    const latestConfig = effectiveConfig(
      input.config,
      readOverridesFromRegistry(input.paths.registry),
    );
    const visiblePruneFailures = filterUndismissedPruneFailures(
      input.reconciled.pruneFailures,
      input.paths.registry,
    );
    const feedbackRecords = readFeedbackRecordsFromRegistry(
      input.paths.registry,
    );
    const harnessFingerprint = readHarnessFingerprint(input.io.env);
    const previous = readPreviousState(input.paths.state);
    const now = input.io.now();
    const state = projectTickState({
      autoMerges: input.registry.autoMerges,
      deliveries: input.registry.deliveries,
      feedbackRecords,
      harnessFingerprint,
      now,
      previous,
      reconciled: { ...input.reconciled, pruneFailures: visiblePruneFailures },
      snapshot: { ...input.snapshot, config: latestConfig },
      stateDirectory: input.paths.stateDirectory,
    });
    const publication = publish(input.paths.state, state);
    return { now, previous, publication, state };
  });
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
  const registry = readRegistry(paths.registry, io.now());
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
  const locked = await projectAndPublishLocked({
    config: loaded.config,
    io,
    paths,
    reconciled,
    registry,
    snapshot,
  });
  if (!locked.ok) {
    io.err(`cockpit-tick: ${locked.error}\n`);
    return EXIT.partial;
  }
  return finishPublication(
    {
      agents: snapshot.agents,
      deliveries: registry.deliveries,
      json: options.json,
      now: locked.value.now,
      path: paths.state,
      previous: locked.value.previous,
      publication: locked.value.publication,
      runs: reconciled.runs,
      state: locked.value.state,
      stateDirectory: paths.stateDirectory,
    },
    io,
  );
}

export { runOnce };

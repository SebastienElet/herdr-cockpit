import type { Config, RepoConfig } from "../config.ts";
import type { State, StateIntervention } from "../tick/types.ts";
import { effectiveConfig, readOverrides } from "../overrides/store.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { Paths } from "../paths.ts";
import type { Repo } from "../contracts.ts";
import { collectAgents } from "../tick/hc.ts";
import { launchArbitratorBatch } from "./launch.ts";
import { openRegistry } from "../registry.ts";
import { readPreviousState } from "../tick/publish.ts";

const ACTIVE_RUN_STATES = new Set(["reserved", "launching", "active"]);

interface ArbitrateArgs {
  readonly repo: Repo;
  readonly mode: "prepare" | "full_auto";
  readonly template?: string | undefined;
  readonly space?: string | undefined;
  readonly tab?: string | undefined;
}

interface PrepareContext {
  readonly args: ArbitrateArgs;
  readonly config: Config;
  readonly paths: Paths;
  readonly io: Io;
}

function isArbitrableItem(item: StateIntervention, repo: Repo): boolean {
  return (
    item.repo === repo &&
    item.delivery !== "applied" &&
    (item.origin === "product" || item.category === "decision")
  );
}

function hasActiveArbitrator(state: State | null, repo: Repo): boolean {
  return (
    state?.runs.some(
      (run) =>
        run.kind === "arbitrate" &&
        run.repo === repo &&
        ACTIVE_RUN_STATES.has(run.state),
    ) ?? false
  );
}

function selectItems(
  context: PrepareContext,
):
  | { ok: true; repoConfig: RepoConfig; items: StateIntervention[] }
  | { ok: false; code: number } {
  const { args, config, io, paths } = context;
  const repoConfig = config.repos.get(args.repo);
  if (repoConfig === undefined) {
    io.err(`cockpit-tick arbitrate: unknown repo ${args.repo}\n`);
    return { code: EXIT.usage, ok: false };
  }
  const previous = readPreviousState(paths.state);
  if (hasActiveArbitrator(previous, args.repo)) {
    io.err(
      `cockpit-tick arbitrate: arbitrator already active for ${args.repo}\n`,
    );
    return { code: EXIT.conflict, ok: false };
  }
  const items = (previous?.interventions ?? []).filter((item) =>
    isArbitrableItem(item, args.repo),
  );
  if (items.length === 0) {
    io.err(
      `cockpit-tick arbitrate: no open arbitrable items for ${args.repo}\n`,
    );
    return { code: EXIT.conflict, ok: false };
  }
  return { items, ok: true, repoConfig };
}

async function prepareBatch(context: PrepareContext): Promise<number> {
  const selected = selectItems(context);
  if (!selected.ok) {
    return selected.code;
  }
  const { args, config, io, paths } = context;
  const database = openRegistry(paths.registry);
  try {
    const effective = effectiveConfig(config, readOverrides(database));
    const agents = await collectAgents([...effective.repos.keys()], io);
    if (!agents.status.ok) {
      io.err(
        `cockpit-tick arbitrate: hc unavailable (${agents.status.error})\n`,
      );
      return EXIT.source;
    }
    if (agents.active >= effective.max_active) {
      io.err(
        `cockpit-tick arbitrate: global slot cap reached (${agents.active}/${effective.max_active})\n`,
      );
      return EXIT.conflict;
    }
    return await launchArbitratorBatch({
      args,
      database,
      io,
      items: selected.items,
      checkout: selected.repoConfig.checkout,
      defaultTemplate: selected.repoConfig.review_template,
      stateDirectory: paths.stateDirectory,
    });
  } finally {
    database.close();
  }
}

export type { ArbitrateArgs, PrepareContext };
export { isArbitrableItem, prepareBatch };

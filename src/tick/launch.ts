import {
  type LaunchOutcome,
  type ReadyTarget,
  executeLaunch,
  renderLaunchPrompt,
  withLaunchLock,
} from "./launch-exec.ts";
import { checkCapacity, resolveLaunchTarget } from "./launch-target.ts";
import { effectiveConfig, readOverrides } from "../overrides/store.ts";
import { openRegistry, openRegistryReadOnly } from "../registry.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import type { LaunchCommand } from "./launch-target.ts";
import type { Sources } from "./types.ts";
import { collectAgents } from "./hc.ts";
import { loadConfig } from "../config.ts";
import { resolvePaths } from "../paths.ts";

const PREVIEW_RUN_ID = "<run_id>";

function failedLaunch(code: number): LaunchOutcome {
  return { branch: null, code, runId: null, sha: null };
}

function runLaunchWithOutcome(
  command: LaunchCommand,
  sources: Sources,
  io: Io,
): Promise<LaunchOutcome> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick: ${loaded.error}\n`);
    return Promise.resolve(failedLaunch(EXIT.usage));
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
        return failedLaunch(target.code);
      }
      const agents = await collectAgents([...effective.repos.keys()], io);
      if (!agents.status.ok) {
        io.err(`cockpit-tick: hc unavailable (${agents.status.error})\n`);
        return failedLaunch(EXIT.source);
      }
      const capError = checkCapacity(effective, target.repo, agents);
      if (capError !== null) {
        io.err(`cockpit-tick: ${capError}\n`);
        return failedLaunch(EXIT.conflict);
      }
      return await executeLaunch({ command, database, io, paths, target });
    } finally {
      database.close();
    }
  });
}

async function runLaunch(
  command: LaunchCommand,
  sources: Sources,
  io: Io,
): Promise<number> {
  const outcome = await runLaunchWithOutcome(command, sources, io);
  return outcome.code;
}

function writePreviewPrompt(
  input: Readonly<{
    command: LaunchCommand;
    stateDirectory: string;
    target: ReadyTarget;
  }>,
  io: Io,
): number {
  const { command, stateDirectory, target } = input;
  const promptResult = renderLaunchPrompt({
    environment: io.env,
    kind: command.kind,
    runId: PREVIEW_RUN_ID,
    stateDirectory,
    target,
  });
  if (!promptResult.ok) {
    io.err(`cockpit-tick: ${promptResult.error}\n`);
    return EXIT.usage;
  }
  const payload = {
    branch: target.branch,
    entry_skill: promptResult.entrySkill,
    kind: command.kind,
    previous_merged_pr: target.previousMergedPr ?? null,
    prompt: promptResult.prompt,
    repo: target.repo,
    source_path: promptResult.sourcePath,
    v: 1,
    work_id: command.workId,
  };
  io.out(`${JSON.stringify(payload)}\n`);
  return EXIT.ok;
}

async function runLaunchPreview(
  command: LaunchCommand,
  sources: Sources,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-tick: ${loaded.error}\n`);
    return EXIT.usage;
  }
  const database = openRegistryReadOnly(paths.registry);
  try {
    const overrides =
      database === null ? new Map<string, unknown>() : readOverrides(database);
    const effective = effectiveConfig(loaded.config, overrides);
    const target = await resolveLaunchTarget(
      command,
      {
        database: database ?? undefined,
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
    return writePreviewPrompt(
      { command, stateDirectory: paths.stateDirectory, target },
      io,
    );
  } finally {
    database?.close();
  }
}

export { parseQuickLaunchFlags, runQuickLaunch } from "./quick-launch.ts";
export { runLaunch, runLaunchPreview, runLaunchWithOutcome };

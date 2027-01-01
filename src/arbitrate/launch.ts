import { EXIT, timestamp, workId } from "../contracts.ts";
import {
  buildArbitratorPrompt,
  makeBatchId,
  writePrivateJson,
} from "./files.ts";
import { reserveRun, updateRun } from "../tick/run-store.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import type { StateIntervention } from "../tick/types.ts";
import { appendAudit } from "./store.ts";
import { expandHome } from "../paths.ts";
import { join } from "node:path";
import { launchTerminal } from "../tick/hc-actions.ts";

const DEFAULT_TEMPLATE = "agy";
const MAX_NAME_LEN = 32;

interface LaunchArgs {
  readonly repo: Repo;
  readonly template?: string | undefined;
  readonly space?: string | undefined;
  readonly tab?: string | undefined;
}

interface LaunchBatchInput {
  readonly args: LaunchArgs;
  readonly database: Database;
  readonly io: Io;
  readonly items: readonly StateIntervention[];
  readonly checkout: string;
  readonly defaultTemplate: string | undefined;
  readonly stateDirectory: string;
}

interface StagedBatch {
  readonly batchId: string;
  readonly requestPath: string;
  readonly proposalPath: string;
  readonly workKey: ReturnType<typeof workId.arbitrate>;
}

function stageBatchFiles(input: LaunchBatchInput): StagedBatch {
  const { args, database, io, items, stateDirectory } = input;
  const now = io.now();
  const batchId = makeBatchId(now);
  const requestPath = join(stateDirectory, "requests", `${batchId}.json`);
  const proposalPath = join(stateDirectory, "proposals", `${batchId}.json`);
  writePrivateJson(requestPath, {
    batch_id: batchId,
    created_at: timestamp(now),
    items,
    mode: "prepare",
    repo: args.repo,
    v: 1,
  });
  const workKey = workId.arbitrate(args.repo);
  reserveRun(database, {
    kind: "arbitrate",
    now: timestamp(now),
    repo: args.repo,
    runId: batchId,
    sha: null,
    workId: workKey,
  });
  return { batchId, proposalPath, requestPath, workKey };
}

function recordLaunch(
  input: LaunchBatchInput,
  staged: StagedBatch,
  result: Readonly<{
    state: "active" | "uncertain";
    terminalId: string | null;
  }>,
): number {
  const { args, database, io, items, stateDirectory } = input;
  updateRun(database, {
    now: timestamp(io.now()),
    runId: staged.batchId,
    state: result.state,
    terminalId: result.terminalId,
    verdict: null,
  });
  appendAudit(
    stateDirectory,
    {
      detail: {
        batch_id: staged.batchId,
        item_count: items.length,
        mode: "prepare",
        state: result.state,
        terminal_id: result.terminalId,
      },
      event: "arbitrate_prepared",
      repo: args.repo,
    },
    io.now(),
  );
  io.out(
    `${JSON.stringify({
      batch_id: staged.batchId,
      item_count: items.length,
      mode: "prepare",
      proposal_path: staged.proposalPath,
      repo: args.repo,
      request_path: staged.requestPath,
      run_id: staged.batchId,
      terminal_id: result.terminalId,
      v: 1,
    })}\n`,
  );
  return result.state === "active" ? EXIT.ok : EXIT.uncertain;
}

async function launchArbitratorBatch(input: LaunchBatchInput): Promise<number> {
  const { args, checkout, defaultTemplate, io } = input;
  const staged = stageBatchFiles(input);
  const launched = await launchTerminal(
    {
      cwd: expandHome(checkout, io.env),
      labels: {
        kind: "arbitrate",
        repo: args.repo,
        runId: staged.batchId,
        space: args.space,
        tab: args.tab,
        workId: staged.workKey,
      },
      name: `arbitre-${args.repo.split("/")[1] ?? "repo"}`.slice(
        0,
        MAX_NAME_LEN,
      ),
      prompt: buildArbitratorPrompt(staged.batchId, args.repo, staged),
      template: args.template ?? defaultTemplate ?? DEFAULT_TEMPLATE,
    },
    io,
  );
  const state =
    launched.ok && launched.firstMessageSent ? "active" : "uncertain";
  const terminalId = launched.ok ? launched.address : null;
  return recordLaunch(input, staged, { state, terminalId });
}

export type { LaunchBatchInput };
export { launchArbitratorBatch };

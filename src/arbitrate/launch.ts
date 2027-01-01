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
  readonly checkout: string;
  readonly database: Database;
  readonly defaultTemplate: string | undefined;
  readonly io: Io;
  readonly items: readonly StateIntervention[];
  readonly stateDirectory: string;
}

interface StagedBatch {
  readonly batchId: string;
  readonly requestPath: string;
  readonly proposalPath: string;
  readonly workKey: ReturnType<typeof workId.arbitrate>;
}

type StageResult =
  | { readonly ok: true; readonly staged: StagedBatch }
  | { readonly ok: false; readonly reason: string };

function stageBatchFiles(input: LaunchBatchInput): StageResult {
  const { args, database, io, items, stateDirectory } = input;
  const now = io.now();
  const batchId = makeBatchId(now);
  const workKey = workId.arbitrate(args.repo);
  const reserved = reserveRun(database, {
    kind: "arbitrate",
    now: timestamp(now),
    repo: args.repo,
    runId: batchId,
    sha: null,
    workId: workKey,
  });
  if (!reserved.ok) {
    return { ok: false, reason: reserved.reason };
  }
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
  return {
    ok: true,
    staged: { batchId, proposalPath, requestPath, workKey },
  };
}

interface LaunchOutcome {
  readonly code: number;
  readonly state: "active" | "uncertain" | "abandoned";
  readonly terminalId: string | null;
}

function classifyOutcome(
  launched: Awaited<ReturnType<typeof launchTerminal>>,
): LaunchOutcome {
  if (launched.ok) {
    return launched.firstMessageSent
      ? { code: EXIT.ok, state: "active", terminalId: launched.address }
      : {
          code: EXIT.uncertain,
          state: "uncertain",
          terminalId: launched.address,
        };
  }
  return launched.uncertain
    ? { code: EXIT.uncertain, state: "uncertain", terminalId: null }
    : { code: EXIT.source, state: "abandoned", terminalId: null };
}

function recordLaunch(
  input: LaunchBatchInput,
  staged: StagedBatch,
  outcome: LaunchOutcome,
): number {
  const { args, database, io, items, stateDirectory } = input;
  updateRun(database, {
    now: timestamp(io.now()),
    runId: staged.batchId,
    state: outcome.state,
    terminalId: outcome.terminalId,
    verdict: null,
  });
  appendAudit(
    stateDirectory,
    {
      detail: {
        batch_id: staged.batchId,
        item_count: items.length,
        mode: "prepare",
        state: outcome.state,
        terminal_id: outcome.terminalId,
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
      terminal_id: outcome.terminalId,
      v: 1,
    })}\n`,
  );
  return outcome.code;
}

async function launchArbitratorBatch(input: LaunchBatchInput): Promise<number> {
  const { args, checkout, defaultTemplate, io } = input;
  const stagedResult = stageBatchFiles(input);
  if (!stagedResult.ok) {
    io.err(`cockpit-tick arbitrate: ${stagedResult.reason}\n`);
    return EXIT.conflict;
  }
  const { staged } = stagedResult;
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
  return recordLaunch(input, staged, classifyOutcome(launched));
}

export type { LaunchBatchInput };
export { launchArbitratorBatch };

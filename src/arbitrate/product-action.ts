import { EXIT, timestamp } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { appendAudit } from "./store.ts";
import { mutateInbox } from "./inbox.ts";
import { resolvePaths } from "../paths.ts";

interface ProductActionArgs {
  readonly action: "decide" | "defer";
  readonly id: string;
  readonly expectedRevision: string;
  readonly note: string;
  readonly option?: string | undefined;
}

function handleFailure(
  args: ProductActionArgs,
  failure: Readonly<{ conflict: boolean; error: string }>,
  io: Io,
): number {
  const { stateDirectory } = resolvePaths(io.env);
  if (failure.conflict) {
    const detail = {
      action: args.action,
      expected_revision: args.expectedRevision,
      id: args.id,
    };
    appendAudit(
      stateDirectory,
      { detail, event: "product_conflict", repo: null },
      io.now(),
    );
  }
  io.err(`cockpit-tick ${args.action}: ${failure.error}\n`);
  return failure.conflict ? EXIT.conflict : EXIT.source;
}

async function runProductDecision(
  args: ProductActionArgs,
  io: Io,
): Promise<number> {
  const option = args.option?.trim() ?? "";
  const note =
    option === "" ? args.note.trim() : `Option ${option} — ${args.note.trim()}`;
  const outcome = await mutateInbox(
    {
      action: args.action,
      expectedRevision: args.expectedRevision,
      id: args.id,
      note,
    },
    io,
  );
  if (!outcome.ok) {
    return handleFailure(args, outcome, io);
  }
  const { stateDirectory } = resolvePaths(io.env);
  const event =
    outcome.state === "decided" ? "product_decided" : "product_deferred";
  const detail = {
    id: outcome.id,
    option: option || null,
    revision: outcome.revision,
    state: outcome.state,
  };
  appendAudit(stateDirectory, { detail, event, repo: null }, io.now());
  io.out(
    `${JSON.stringify({ id: outcome.id, recorded_at: timestamp(io.now()), revision: outcome.revision, state: outcome.state, v: 1 })}\n`,
  );
  return EXIT.ok;
}

export type { ProductActionArgs };
export { runProductDecision };

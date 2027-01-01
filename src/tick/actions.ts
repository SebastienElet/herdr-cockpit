import { EXIT, timestamp } from "../contracts.ts";
import { appendInterventionAudit, runAuditMeta } from "./intervention-audit.ts";
import { closeTerminal, interruptTerminal } from "./hc-actions.ts";
import { findRunByTerminal, updateRun } from "./run-store.ts";
import type { Io } from "../tool.ts";
import type { RunRow } from "./types.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

interface CloseCommand {
  readonly terminal: string;
  readonly fingerprint: string;
  readonly state: "abandoned" | "to_resume";
}

interface InterruptCommand {
  readonly terminal: string;
  readonly fingerprint: string;
}

function runClose(command: CloseCommand, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, async () => {
    const database = openRegistry(paths.registry);
    try {
      const closed = await closeTerminal(command.terminal, io);
      if (!closed.ok) {
        io.err(`cockpit-tick: ${closed.error}\n`);
        return EXIT.source;
      }
      const now = io.now();
      const run = findRunByTerminal(database, command.terminal);
      if (run !== null) {
        updateRun(database, {
          now: timestamp(now),
          runId: run.run_id,
          state: command.state,
        });
      }
      appendInterventionAudit(
        { environment: io.env, now, stateDirectory: paths.stateDirectory },
        {
          ...runAuditMeta(run),
          event: "intervention_closed",
          fingerprint: command.fingerprint,
          state: command.state,
          terminalId: command.terminal,
        },
      );
      io.out(
        `${JSON.stringify({
          fingerprint: command.fingerprint,
          removed: closed.removed,
          run_id: run?.run_id ?? null,
          state: command.state,
          v: 1,
        })}\n`,
      );
      return EXIT.ok;
    } finally {
      database.close();
    }
  });
}

function interruptedRunState(
  run: RunRow | null,
): "abandoned" | "closed" | null {
  if (run === null) {
    return null;
  }
  return run.state === "closed" ? "closed" : "abandoned";
}

function runInterrupt(command: InterruptCommand, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, async () => {
    const result = await interruptTerminal(command.terminal, io);
    if (!result.ok) {
      io.err(`cockpit-tick: ${result.error}\n`);
      return EXIT.source;
    }
    const database = openRegistry(paths.registry);
    try {
      const now = io.now();
      const run = findRunByTerminal(database, command.terminal);
      const nextState = interruptedRunState(run);
      if (run !== null && nextState === "abandoned") {
        updateRun(database, {
          now: timestamp(now),
          runId: run.run_id,
          state: "abandoned",
        });
      }
      appendInterventionAudit(
        { environment: io.env, now, stateDirectory: paths.stateDirectory },
        {
          ...runAuditMeta(run),
          event: "intervention_interrupted",
          fingerprint: command.fingerprint,
          state: nextState,
          terminalId: command.terminal,
        },
      );
      io.out(
        `${JSON.stringify({
          fingerprint: command.fingerprint,
          interrupted: command.terminal,
          run_id: run?.run_id ?? null,
          state: nextState,
          v: 1,
        })}\n`,
      );
      return EXIT.ok;
    } finally {
      database.close();
    }
  });
}

export type { CloseCommand, InterruptCommand };
export type { DismissCommand } from "./dismiss.ts";
export type { ReplyCommand } from "./reply.ts";
export { runClose, runInterrupt };
export { runDismiss } from "./dismiss.ts";
export { runReply } from "./reply.ts";

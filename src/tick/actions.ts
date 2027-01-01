import { EXIT, timestamp } from "../contracts.ts";
import {
  type RestorableRunState,
  findRunByTerminal,
  restoreAbandonedRun,
  updateRun,
} from "./run-store.ts";
import { appendInterventionAudit, runAuditMeta } from "./intervention-audit.ts";
import { closeTerminal, interruptTerminal } from "./hc-actions.ts";
import type { Io } from "../tool.ts";
import type { RunRow } from "./types.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;
const RESTORABLE_STATES: ReadonlyMap<string, RestorableRunState> = new Map([
  ["active", "active"],
  ["closed", "closed"],
  ["finished", "finished"],
  ["launching", "launching"],
  ["lost", "lost"],
  ["reserved", "reserved"],
  ["to_resume", "to_resume"],
  ["uncertain", "uncertain"],
]);

function parseRestorableRunState(raw: string): RestorableRunState | null {
  return RESTORABLE_STATES.get(raw) ?? null;
}

interface CloseCommand {
  readonly terminal: string;
  readonly fingerprint: string;
  readonly state: "abandoned" | "to_resume";
  readonly deferTerminal?: boolean | undefined;
}

interface InterruptCommand {
  readonly terminal: string;
  readonly fingerprint: string;
  readonly deferTerminal?: boolean | undefined;
}

interface RestoreCommand {
  readonly runId: string;
  readonly state: RestorableRunState;
  readonly fingerprint?: string | undefined;
}

function stageDeferredAbandon(
  input: Readonly<{
    fingerprint: string;
    keepClosed: boolean;
    terminal: string;
  }>,
  io: Io,
): Promise<number> {
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      const now = io.now();
      const run = findRunByTerminal(database, input.terminal);
      const previousState = run?.state ?? null;
      const nextState = input.keepClosed
        ? interruptedRunState(run)
        : "abandoned";
      if (
        run !== null &&
        nextState === "abandoned" &&
        run.state !== "abandoned"
      ) {
        updateRun(database, {
          now: timestamp(now),
          runId: run.run_id,
          state: "abandoned",
        });
      }
      io.out(
        `${JSON.stringify({
          deferred: true,
          fingerprint: input.fingerprint,
          previous_state: previousState,
          run_id: run?.run_id ?? null,
          state: nextState,
          terminal: input.terminal,
          v: 1,
        })}\n`,
      );
      return EXIT.ok;
    } finally {
      database.close();
    }
  });
}

function commitClose(command: CloseCommand, io: Io): Promise<number> {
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

function runClose(command: CloseCommand, io: Io): Promise<number> {
  if (command.deferTerminal === true) {
    return stageDeferredAbandon(
      {
        fingerprint: command.fingerprint,
        keepClosed: false,
        terminal: command.terminal,
      },
      io,
    );
  }
  return commitClose(command, io);
}

function interruptedRunState(
  run: RunRow | null,
): "abandoned" | "closed" | null {
  if (run === null) {
    return null;
  }
  return run.state === "closed" ? "closed" : "abandoned";
}

function commitInterrupt(command: InterruptCommand, io: Io): Promise<number> {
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

function runInterrupt(command: InterruptCommand, io: Io): Promise<number> {
  if (command.deferTerminal === true) {
    return stageDeferredAbandon(
      {
        fingerprint: command.fingerprint,
        keepClosed: true,
        terminal: command.terminal,
      },
      io,
    );
  }
  return commitInterrupt(command, io);
}

function runRestore(command: RestoreCommand, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      const result = restoreAbandonedRun(database, {
        now: timestamp(io.now()),
        runId: command.runId,
        state: command.state,
      });
      if (!result.ok) {
        io.err(`cockpit-tick: ${result.reason}\n`);
        return EXIT.conflict;
      }
      io.out(
        `${JSON.stringify({
          fingerprint: command.fingerprint ?? null,
          restored: true,
          run_id: result.run.run_id,
          state: result.run.state,
          v: 1,
        })}\n`,
      );
      return EXIT.ok;
    } finally {
      database.close();
    }
  });
}

export type { CloseCommand, InterruptCommand, RestoreCommand };
export type { DismissCommand } from "./dismiss.ts";
export type { ReplyCommand } from "./reply.ts";
export { parseRestorableRunState, runClose, runInterrupt, runRestore };
export { runDismiss } from "./dismiss.ts";
export { runReply } from "./reply.ts";

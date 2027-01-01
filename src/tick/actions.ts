import { EXIT, timestamp } from "../contracts.ts";
import {
  closeTerminal,
  getTerminal,
  interruptTerminal,
  sendToTerminal,
} from "./hc-actions.ts";
import {
  findRunByTerminal,
  readDelivery,
  recoverInterruptedDeliveries,
  updateRun,
  writeDelivery,
} from "./run-store.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import type { RunRow } from "./types.ts";
import { appendInterventionAudit } from "./intervention-audit.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

interface CloseCommand {
  readonly terminal: string;
  readonly fingerprint: string;
  readonly state: "abandoned" | "to_resume";
}

interface ReplyCommand {
  readonly itemId: string;
  readonly terminal: string;
  readonly fingerprint: string;
  readonly answer: string;
  readonly confirmRetry: boolean;
}

interface InterruptCommand {
  readonly terminal: string;
  readonly fingerprint: string;
}

interface ReplyContext {
  readonly database: Database;
  readonly io: Io;
  readonly stateDirectory: string;
}

function runMeta(run: RunRow | null): Readonly<{
  repo: RunRow["repo"] | null;
  runId: string | null;
  workId: RunRow["work_id"] | null;
}> {
  return {
    repo: run?.repo ?? null,
    runId: run?.run_id ?? null,
    workId: run?.work_id ?? null,
  };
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
          ...runMeta(run),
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

function checkReplyPreconditions(
  command: ReplyCommand,
  database: Database,
  io: Io,
): number | null {
  recoverInterruptedDeliveries(database, timestamp(io.now()));
  const existing = readDelivery(database, command.fingerprint);
  if (existing !== null && existing.state === "applied") {
    io.err(`cockpit-tick: delivery ${command.fingerprint} already applied\n`);
    return EXIT.conflict;
  }
  if (
    existing !== null &&
    existing.state === "uncertain" &&
    !command.confirmRetry
  ) {
    io.err(
      `cockpit-tick: delivery ${command.fingerprint} is uncertain; pass --confirm-retry to resend\n`,
    );
    return EXIT.uncertain;
  }
  return null;
}

function auditReply(
  context: ReplyContext,
  input: Readonly<{
    command: ReplyCommand;
    delivery: "applied" | "uncertain" | "stale";
    now: Readonly<Date>;
  }>,
): void {
  const run = findRunByTerminal(context.database, input.command.terminal);
  appendInterventionAudit(
    {
      environment: context.io.env,
      now: input.now,
      stateDirectory: context.stateDirectory,
    },
    {
      ...runMeta(run),
      delivery: input.delivery,
      event: "intervention_replied",
      fingerprint: input.command.fingerprint,
      terminalId: input.command.terminal,
    },
  );
}

async function verifyReplyTerminal(
  command: ReplyCommand,
  context: ReplyContext,
): Promise<number | null> {
  const { database, io } = context;
  const lookup = await getTerminal(command.terminal, io);
  if (lookup.kind === "error") {
    io.err(`cockpit-tick: ${lookup.error}\n`);
    return EXIT.source;
  }
  if (lookup.kind === "not_found" || lookup.state !== "live") {
    const now = io.now();
    writeDelivery(database, {
      fingerprint: command.fingerprint,
      itemId: command.itemId,
      now: timestamp(now),
      sentAt: null,
      state: "stale",
    });
    auditReply(context, { command, delivery: "stale", now });
    io.err(`cockpit-tick: terminal ${command.terminal} is no longer live\n`);
    return EXIT.conflict;
  }
  if (lookup.status === "blocked") {
    io.err(
      `cockpit-tick: terminal ${command.terminal} is blocked (permission); join the CLI instead of sending blindly\n`,
    );
    return EXIT.conflict;
  }
  return null;
}

async function deliverReply(
  command: ReplyCommand,
  context: ReplyContext,
): Promise<number> {
  const { database, io } = context;
  const blocked = await verifyReplyTerminal(command, context);
  if (blocked !== null) {
    return blocked;
  }
  const sentAt = timestamp(io.now());
  writeDelivery(database, {
    fingerprint: command.fingerprint,
    itemId: command.itemId,
    now: sentAt,
    sentAt,
    state: "sending",
  });
  const delivered = await sendToTerminal(command.terminal, command.answer, io);
  const finishedAt = io.now();
  const state = delivered.ok ? "applied" : "uncertain";
  writeDelivery(database, {
    fingerprint: command.fingerprint,
    itemId: command.itemId,
    now: timestamp(finishedAt),
    sentAt,
    state,
  });
  auditReply(context, { command, delivery: state, now: finishedAt });
  if (!delivered.ok) {
    io.err(`cockpit-tick: ${delivered.error}\n`);
    return delivered.uncertain ? EXIT.uncertain : EXIT.source;
  }
  io.out(
    `${JSON.stringify({
      fingerprint: command.fingerprint,
      item_id: command.itemId,
      state: "applied",
      terminal: command.terminal,
      v: 1,
    })}\n`,
  );
  return EXIT.ok;
}

function runReply(command: ReplyCommand, io: Io): Promise<number> {
  if (command.answer.trim() === "") {
    io.err("cockpit-tick: answer cannot be empty\n");
    return Promise.resolve(EXIT.usage);
  }
  const paths = resolvePaths(io.env);
  return withLock(paths.lock, LOCK_TIMEOUT_SECONDS, async () => {
    const database = openRegistry(paths.registry);
    try {
      const rejected = checkReplyPreconditions(command, database, io);
      if (rejected !== null) {
        return rejected;
      }
      return await deliverReply(command, {
        database,
        io,
        stateDirectory: paths.stateDirectory,
      });
    } finally {
      database.close();
    }
  });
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
      const run = findRunByTerminal(database, command.terminal);
      appendInterventionAudit(
        {
          environment: io.env,
          now: io.now(),
          stateDirectory: paths.stateDirectory,
        },
        {
          ...runMeta(run),
          event: "intervention_interrupted",
          fingerprint: command.fingerprint,
          state: "interrupted",
          terminalId: command.terminal,
        },
      );
      io.out(
        `${JSON.stringify({
          fingerprint: command.fingerprint,
          interrupted: command.terminal,
          v: 1,
        })}\n`,
      );
      return EXIT.ok;
    } finally {
      database.close();
    }
  });
}

export type { CloseCommand, InterruptCommand, ReplyCommand };
export { runClose, runInterrupt, runReply };

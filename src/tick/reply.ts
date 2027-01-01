import { EXIT, timestamp } from "../contracts.ts";
import { appendInterventionAudit, runAuditMeta } from "./intervention-audit.ts";
import {
  findRunByTerminal,
  readDelivery,
  recoverInterruptedDeliveries,
  writeDelivery,
} from "./run-store.ts";
import { getTerminal, sendToTerminal } from "./hc-actions.ts";
import type { Database } from "bun:sqlite";
import type { Io } from "../tool.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;

interface ReplyCommand {
  readonly itemId: string;
  readonly terminal: string;
  readonly fingerprint: string;
  readonly answer: string;
  readonly confirmRetry: boolean;
}

interface ReplyContext {
  readonly database: Database;
  readonly io: Io;
  readonly stateDirectory: string;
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
      ...runAuditMeta(run),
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

export type { ReplyCommand };
export { runReply };

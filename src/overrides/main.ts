import { EXIT, timestamp } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import { checkKey, effectiveConfig, readOverrides } from "./store.ts";
import { publish, readPreviousState, withStateLock } from "../tick/publish.ts";
import type { Config } from "../config.ts";
import type { Database } from "bun:sqlite";
import type { Paths } from "../paths.ts";
import { loadConfig } from "../config.ts";
import { openRegistry } from "../registry.ts";
import { reprojectOverrides } from "../tick/reproject.ts";
import { resolvePaths } from "../paths.ts";

const USAGE = `Usage: cockpit-config set <key> <json>
       cockpit-config unset <key>
       cockpit-config pin|unpin <work_id>
Keys: paused, max_active, pinned_ids, feedback.mode, feedback.harness_repo, repo.<owner/name>.{max_active,auto_tickets,auto_review,auto_rebase,auto_merge}
`;

interface Context {
  readonly database: Database;
  readonly config: Config;
  readonly io: Io;
}

type Command =
  | { readonly kind: "set"; readonly key: string; readonly valueJson: string }
  | { readonly kind: "unset"; readonly key: string }
  | { readonly kind: "pin"; readonly id: string; readonly pinned: boolean };

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

interface ValidationContext {
  readonly config: Config;
  readonly io: Io;
}

function validateSet(
  context: ValidationContext,
  key: string,
  raw: string,
): string | null {
  const check = checkKey(context.config, key);
  if (!check.ok) {
    context.io.err(`cockpit-config: ${check.error}\n`);
    return null;
  }
  const json = parseJson(raw);
  const parsed = json.ok ? check.schema.safeParse(json.value) : null;
  if (parsed === null || !parsed.success) {
    const reason = parsed?.error.issues[0]?.message ?? "not JSON";
    context.io.err(
      `cockpit-config: invalid value for ${key}: ${raw} (${reason})\n`,
    );
    return null;
  }
  return JSON.stringify(parsed.data);
}

function parseCommand(
  context: ValidationContext,
  argv: readonly string[],
): Command | null {
  const [verb = "", first = "", second = ""] = argv;
  switch (verb) {
    case "set": {
      const valueJson = validateSet(context, first, second);
      return valueJson === null ? null : { key: first, kind: "set", valueJson };
    }
    case "unset": {
      const check = checkKey(context.config, first);
      if (!check.ok && check.protected) {
        context.io.err(`cockpit-config: ${check.error}\n`);
        return null;
      }
      return { key: first, kind: "unset" };
    }
    case "pin":
    case "unpin": {
      if (first === "") {
        context.io.err(USAGE);
        return null;
      }
      return { id: first, kind: "pin", pinned: verb === "pin" };
    }
    default: {
      context.io.err(USAGE);
      return null;
    }
  }
}

function writeOverride(
  context: Context,
  key: string,
  valueJson: string,
): number {
  context.database
    .query(
      "INSERT INTO overrides (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .run(key, valueJson, timestamp(context.io.now()));
  return EXIT.ok;
}

function applyCommand(context: Context, command: Command): number {
  if (command.kind === "set") {
    return writeOverride(context, command.key, command.valueJson);
  }
  if (command.kind === "unset") {
    context.database
      .query("DELETE FROM overrides WHERE key = ?")
      .run(command.key);
    return EXIT.ok;
  }
  const others = effectiveConfig(
    context.config,
    readOverrides(context.database),
  ).pinned_ids.filter((existing) => existing !== command.id);
  const valueJson = validateSet(
    context,
    "pinned_ids",
    JSON.stringify(command.pinned ? [command.id, ...others] : others),
  );
  if (valueJson === null) {
    return EXIT.usage;
  }
  return writeOverride(context, "pinned_ids", valueJson);
}

function publishReprojected(context: Context, paths: Paths): number {
  const previous = readPreviousState(paths.state);
  if (previous === null) {
    return EXIT.ok;
  }
  const effective = effectiveConfig(
    context.config,
    readOverrides(context.database),
  );
  const publication = publish(
    paths.state,
    reprojectOverrides(previous, effective),
  );
  if (!publication.ok) {
    context.io.err(`cockpit-config: ${publication.error}\n`);
    return EXIT.partial;
  }
  return EXIT.ok;
}

const main: Tool = async (argv, io) => {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-config: ${loaded.error}\n`);
    return EXIT.usage;
  }
  const command = parseCommand({ config: loaded.config, io }, argv);
  if (command === null) {
    return EXIT.usage;
  }
  const locked = await withStateLock(paths.stateLock, () => {
    const database = openRegistry(paths.registry);
    try {
      const context = { config: loaded.config, database, io };
      const code = database
        .transaction(() => applyCommand(context, command))
        .immediate();
      if (code !== EXIT.ok) {
        return code;
      }
      return publishReprojected(context, paths);
    } finally {
      database.close();
    }
  });
  if (!locked.ok) {
    io.err(`cockpit-config: ${locked.error}\n`);
    return EXIT.conflict;
  }
  return locked.value;
};

export { main };

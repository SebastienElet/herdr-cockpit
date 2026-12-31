import { EXIT, timestamp } from "../contracts.ts";
import type { Io, Tool } from "../tool.ts";
import { checkKey, effectiveConfig, readOverrides } from "./store.ts";
import type { Config } from "../config.ts";
import type { Database } from "bun:sqlite";
import { loadConfig } from "../config.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";

const USAGE = `Usage: cockpit-config set <key> <json>
       cockpit-config unset <key>
       cockpit-config pin|unpin <work_id>
       cockpit-config get
Keys: paused, max_active, pinned_ids, repo.<owner/name>.{max_active,auto_tickets,auto_review}
`;

interface Context {
  readonly database: Database;
  readonly config: Config;
  readonly io: Io;
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value: unknown = JSON.parse(text);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function set(context: Context, key: string, raw: string): number {
  const check = checkKey(context.config, key);
  if (!check.ok) {
    context.io.err(`cockpit-config: ${check.error}\n`);
    return EXIT.usage;
  }
  const json = parseJson(raw);
  const parsed = json.ok ? check.schema.safeParse(json.value) : null;
  if (parsed === null || !parsed.success) {
    const reason = parsed?.error.issues[0]?.message ?? "not JSON";
    context.io.err(
      `cockpit-config: invalid value for ${key}: ${raw} (${reason})\n`,
    );
    return EXIT.usage;
  }
  context.database
    .query(
      "INSERT INTO overrides (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .run(key, JSON.stringify(parsed.data), timestamp(context.io.now()));
  return EXIT.ok;
}

function unset(context: Context, key: string): number {
  const check = checkKey(context.config, key);
  if (!check.ok && check.protected) {
    context.io.err(`cockpit-config: ${check.error}\n`);
    return EXIT.usage;
  }
  context.database.query("DELETE FROM overrides WHERE key = ?").run(key);
  return EXIT.ok;
}

function pin(context: Context, id: string, pinned: boolean): number {
  if (id === "") {
    context.io.err(USAGE);
    return EXIT.usage;
  }
  const others = effectiveConfig(
    context.config,
    readOverrides(context.database),
  ).pinned_ids.filter((existing) => existing !== id);
  return set(
    context,
    "pinned_ids",
    JSON.stringify(pinned ? [id, ...others] : others),
  );
}

function get(context: Context): number {
  const effective = effectiveConfig(
    context.config,
    readOverrides(context.database),
  );
  const repos = [...effective.repos].map(([repo, value]): [string, unknown] => [
    repo,
    {
      auto_review: value.auto_review,
      auto_tickets: value.auto_tickets,
      max_active: value.max_active,
      overridden: value.overridden,
      public: value.public,
      trusted: value.trusted,
    },
  ]);
  context.io.out(
    `${JSON.stringify({
      max_active: effective.max_active,
      paused: effective.paused,
      pinned_ids: effective.pinned_ids,
      repos: Object.fromEntries(repos),
    })}\n`,
  );
  return EXIT.ok;
}

function dispatch(context: Context, argv: readonly string[]): number {
  const [verb = "", first = "", second = ""] = argv;
  switch (verb) {
    case "set": {
      return set(context, first, second);
    }
    case "unset": {
      return unset(context, first);
    }
    case "pin":
    case "unpin": {
      return pin(context, first, verb === "pin");
    }
    case "get": {
      return get(context);
    }
    default: {
      context.io.err(USAGE);
      return EXIT.usage;
    }
  }
}

const main: Tool = (argv, io) => {
  const paths = resolvePaths(io.env);
  const loaded = loadConfig(paths.config);
  if (!loaded.ok) {
    io.err(`cockpit-config: ${loaded.error}\n`);
    return Promise.resolve(EXIT.usage);
  }
  const database = openRegistry(paths.registry);
  try {
    const context = { config: loaded.config, database, io };
    return Promise.resolve(
      database.transaction(() => dispatch(context, argv)).immediate(),
    );
  } finally {
    database.close();
  }
};

export { main };

import { parseRepoStrict, runArbitrate } from "./actions.ts";
import { EXIT } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { runProductDecision } from "./product-action.ts";

const ARBITRATE_USAGE = `Usage: cockpit-tick arbitrate --repo <owner/name> --mode <prepare|full_auto> [--template <name>] [--space <id>] [--tab <id>]
       cockpit-tick decide --id <D001> --if-revision <sha256> --note <text> [--option <key>]
       cockpit-tick defer --id <D001> --if-revision <sha256> --note <text>
`;

const PAIR_STEP = 2;
const ARBITRATE_FLAGS = new Set([
  "--repo",
  "--mode",
  "--template",
  "--space",
  "--tab",
]);
const PRODUCT_FLAGS = new Set(["--id", "--if-revision", "--note", "--option"]);
const DECISION_ID = /^D[0-9]{3,}$/u;

function parseValues(
  argv: readonly string[],
  allowed: ReadonlySet<string>,
): ReadonlyMap<string, string> | null {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += PAIR_STEP) {
    const flag = argv[index] ?? "";
    const value = argv[index + 1];
    if (
      !allowed.has(flag) ||
      values.has(flag) ||
      value === undefined ||
      (flag !== "--note" && value.startsWith("--"))
    ) {
      return null;
    }
    values.set(flag, value);
  }
  return values;
}

function handleArbitrate(flags: readonly string[], io: Io): Promise<number> {
  const parsed = parseValues(flags, ARBITRATE_FLAGS);
  const repo = parseRepoStrict(parsed?.get("--repo"));
  const mode = parsed?.get("--mode");
  if (
    parsed === null ||
    repo === null ||
    (mode !== "prepare" && mode !== "full_auto")
  ) {
    io.err(ARBITRATE_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runArbitrate(
    {
      mode,
      repo,
      space: parsed.get("--space"),
      tab: parsed.get("--tab"),
      template: parsed.get("--template"),
    },
    io,
  );
}

function handleProduct(
  action: "decide" | "defer",
  flags: readonly string[],
  io: Io,
): Promise<number> {
  const parsed = parseValues(flags, PRODUCT_FLAGS);
  const id = parsed?.get("--id") ?? "";
  const expectedRevision = parsed?.get("--if-revision") ?? "";
  const note = parsed?.get("--note") ?? "";
  if (
    parsed === null ||
    !DECISION_ID.test(id) ||
    expectedRevision === "" ||
    note.trim() === ""
  ) {
    io.err(ARBITRATE_USAGE);
    return Promise.resolve(EXIT.usage);
  }
  return runProductDecision(
    { action, expectedRevision, id, note, option: parsed.get("--option") },
    io,
  );
}

function dispatchArbitrate(
  verb: string,
  flags: readonly string[],
  io: Io,
): Promise<number> | null {
  if (verb === "arbitrate") {
    return handleArbitrate(flags, io);
  }
  if (verb === "decide" || verb === "defer") {
    return handleProduct(verb, flags, io);
  }
  return null;
}

export { ARBITRATE_USAGE, dispatchArbitrate };

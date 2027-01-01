import type { Repo, SourceError, Timestamp } from "../contracts.ts";
import type { EffectiveConfig } from "../overrides/store.ts";
import type { Environment } from "../paths.ts";
import type { Io } from "../tool.ts";
import type { SourceStatus } from "../tick/types.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { timestamp } from "../contracts.ts";
import { z } from "zod";

const REVIEW_TIMEOUT_MS = 10_000;
const REVISION_CONFLICT_EXIT = 5;
const ISO_DATE_LEN = 10;

const optionSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  recommended: z.boolean(),
  source_date: z.string().nullable(),
});

const decisionSchema = z.strictObject({
  affects: z.array(z.string().min(1)),
  id: z.string().min(1),
  note: z.string(),
  options: z.array(optionSchema),
  project: z.string().min(1),
  state: z.string().min(1),
  subject: z.string().min(1),
  unlocks: z.array(z.string().min(1)),
});

const detailedSchema = z.object({
  decisions: z.array(decisionSchema),
  revision: z.string().min(1),
});

const mutationSchema = z.object({
  id: z.string().min(1),
  revision: z.string().min(1),
  state: z.enum(["decided", "deferred"]),
});

interface ProductOption {
  readonly key: string;
  readonly label: string;
  readonly recommended: boolean;
  readonly source_date: string | null;
}

interface ProductDecision {
  readonly id: string;
  readonly project: string;
  readonly repo: Repo | null;
  readonly subject: string;
  readonly note: string;
  readonly revision: string;
  readonly affects: readonly string[];
  readonly unlocks: readonly string[];
  readonly options: readonly ProductOption[];
}

interface InboxSnapshot {
  readonly status: SourceStatus;
  readonly decisions: readonly ProductDecision[];
  readonly error: SourceError | null;
}

type MutationOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly state: "decided" | "deferred";
      readonly revision: string;
    }
  | { readonly ok: false; readonly conflict: boolean; readonly error: string };

interface ProductMutation {
  readonly action: "decide" | "defer";
  readonly id: string;
  readonly expectedRevision: string;
  readonly note: string;
}

function resolveInboxPath(environment: Environment): string {
  if (environment.HERDR_PRODUCT_INBOX !== undefined) {
    return environment.HERDR_PRODUCT_INBOX;
  }
  const home = environment.HOME ?? homedir();
  const dataHome = environment.XDG_DATA_HOME ?? join(home, ".local", "share");
  return join(dataHome, "product-discovery", "inbox.md");
}

function resolveReviewScript(environment: Environment): string | null {
  if (environment.HERDR_PRODUCT_DISCOVERY_REVIEW !== undefined) {
    return environment.HERDR_PRODUCT_DISCOVERY_REVIEW;
  }
  const home = environment.HOME ?? homedir();
  const candidates = [
    join(
      home,
      ".gemini",
      "config",
      "skills",
      "product-discovery",
      "scripts",
      "review.ts",
    ),
    join(
      home,
      ".agents",
      "skills",
      "product-discovery",
      "scripts",
      "review.ts",
    ),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function projectToRepo(project: string, config: EffectiveConfig): Repo | null {
  const lower = project.toLowerCase();
  for (const [repo, entry] of config.repos) {
    const shortName = repo.split("/")[1]?.toLowerCase() ?? "";
    if (entry.product_project?.toLowerCase() === lower || shortName === lower) {
      return repo;
    }
  }
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function failedInbox(
  message: string,
  code: SourceError["code"],
): InboxSnapshot {
  return {
    decisions: [],
    error: { code, message, source: "inbox" },
    status: { complete: false, error: message, observed_at: null, ok: false },
  };
}

function okInbox(
  decisions: readonly ProductDecision[],
  observedAt: Timestamp,
): InboxSnapshot {
  return {
    decisions,
    error: null,
    status: { complete: true, error: null, observed_at: observedAt, ok: true },
  };
}

function toProductDecisions(
  data: Readonly<{
    revision: string;
    decisions: readonly Readonly<{
      id: string;
      project: string;
      subject: string;
      note: string;
      affects: readonly string[];
      unlocks: readonly string[];
      options: readonly ProductOption[];
    }>[];
  }>,
  config: EffectiveConfig,
): ProductDecision[] {
  return data.decisions.map((item) => ({
    affects: item.affects,
    id: item.id,
    note: item.note,
    options: item.options,
    project: item.project,
    repo: projectToRepo(item.project, config),
    revision: data.revision,
    subject: item.subject,
    unlocks: item.unlocks,
  }));
}

async function collectInbox(
  config: EffectiveConfig,
  io: Io,
): Promise<InboxSnapshot> {
  const inboxPath = resolveInboxPath(io.env);
  if (!existsSync(inboxPath)) {
    return okInbox([], timestamp(io.now()));
  }
  const script = resolveReviewScript(io.env);
  if (script === null) {
    return failedInbox("product-discovery review.ts not found", "source");
  }
  const result = await io.runTool(["bun", script, "--detailed", inboxPath], {
    timeoutMs: REVIEW_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    const detail =
      result.kind === "failed"
        ? result.stderr.trim() || `exit ${result.code}`
        : result.kind;
    return failedInbox(
      `review.ts --detailed: ${detail}`,
      result.kind === "timeout" ? "timeout" : "source",
    );
  }
  const parsed = detailedSchema.safeParse(parseJson(result.stdout));
  return parsed.success
    ? okInbox(toProductDecisions(parsed.data, config), timestamp(io.now()))
    : failedInbox("review.ts --detailed: unexpected JSON shape", "schema");
}

function mutationArgv(
  script: string,
  mutation: ProductMutation,
  io: Io,
): string[] {
  return [
    "bun",
    script,
    mutation.action,
    resolveInboxPath(io.env),
    mutation.id,
    "--if-revision",
    mutation.expectedRevision,
    "--note",
    mutation.note,
    "--date",
    io.now().toISOString().slice(0, ISO_DATE_LEN),
  ];
}

async function mutateInbox(
  mutation: ProductMutation,
  io: Io,
): Promise<MutationOutcome> {
  const script = resolveReviewScript(io.env);
  if (script === null) {
    return {
      conflict: false,
      error: "product-discovery review.ts not found",
      ok: false,
    };
  }
  const result = await io.runTool(mutationArgv(script, mutation, io), {
    timeoutMs: REVIEW_TIMEOUT_MS,
  });
  if (result.kind !== "ok") {
    const conflict =
      result.kind === "failed" && result.code === REVISION_CONFLICT_EXIT;
    const error =
      result.kind === "failed"
        ? result.stderr.trim() || `exit ${result.code}`
        : result.kind;
    return { conflict, error, ok: false };
  }
  const parsed = mutationSchema.safeParse(parseJson(result.stdout));
  return parsed.success
    ? {
        id: parsed.data.id,
        ok: true,
        revision: parsed.data.revision,
        state: parsed.data.state,
      }
    : {
        conflict: false,
        error: "review.ts returned unexpected mutation JSON",
        ok: false,
      };
}

export type {
  InboxSnapshot,
  MutationOutcome,
  ProductDecision,
  ProductMutation,
  ProductOption,
};
export { collectInbox, mutateInbox, resolveInboxPath, resolveReviewScript };

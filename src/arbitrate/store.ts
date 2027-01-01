import type { Repo, SourceError, Timestamp } from "../contracts.ts";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { parseRepo, parseTimestamp, timestamp } from "../contracts.ts";
import type { FullAutoBlockerCode } from "../tick/types.ts";
import { join } from "node:path";
import { z } from "zod";

const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;
const AUDIT_FILE = "arbitration-audit.jsonl";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const FINGERPRINT_PATTERN = /^[0-9a-f]{16,64}$/u;
const MIN_BATCH_LEN = 8;
const MAX_BATCH_LEN = 64;
const MAX_OPTION_KEY = 8;
const MAX_LABEL_LEN = 200;
const MAX_RATIONALE_LEN = 2000;
const MAX_ANSWER_LEN = 4000;
const MAX_SOURCES = 10;
const MAX_ITEMS = 50;

const FULL_AUTO_BLOCKER_CODES: readonly FullAutoBlockerCode[] = [
  "p0_1_conditional_send_unproven",
  "p0_2_isolated_arbitrator_profile_unproven",
];

const FULL_AUTO_BLOCKERS: readonly string[] = [
  "P0-1: conditional hc send --if-question <fp> delivery is not proven in hc",
  "P0-2: isolated arbitrator profile without direct access to hc, Git, or inbox.md is not proven",
];

const sourceRefSchema = z.strictObject({
  date: z.string().regex(DATE_PATTERN),
  label: z.string().min(1).max(MAX_LABEL_LEN),
});

const proposalEntrySchema = z.strictObject({
  fingerprint: z.string().regex(FINGERPRINT_PATTERN),
  option_key: z.string().min(1).max(MAX_OPTION_KEY).nullable(),
  rationale: z.string().min(1).max(MAX_RATIONALE_LEN),
  sources: z.array(sourceRefSchema).max(MAX_SOURCES),
  suggested_answer: z.string().min(1).max(MAX_ANSWER_LEN),
});

const proposalBatchSchema = z.strictObject({
  batch_id: z.string().min(MIN_BATCH_LEN).max(MAX_BATCH_LEN),
  created_at: z.string().min(1),
  items: z.array(proposalEntrySchema).max(MAX_ITEMS),
  repo: z.string().min(1),
  v: z.literal(1),
});

interface ProposalSource {
  readonly label: string;
  readonly date: string;
}

interface InterventionProposal {
  readonly batch_id: string;
  readonly repo: Repo;
  readonly fingerprint: string;
  readonly suggested_answer: string;
  readonly option_key: string | null;
  readonly rationale: string;
  readonly sources: readonly ProposalSource[];
  readonly created_at: Timestamp;
}

interface AuditEntry {
  readonly at: Timestamp;
  readonly event:
    | "arbitrate_prepared"
    | "arbitrate_full_auto_blocked"
    | "feedback_reported"
    | "feedback_dismissed"
    | "intervention_replied"
    | "intervention_closed"
    | "intervention_dismissed"
    | "intervention_interrupted"
    | "intervention_resumed"
    | "product_decided"
    | "product_deferred"
    | "product_conflict";
  readonly repo: string | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

interface ProposalRead {
  readonly byFingerprint: ReadonlyMap<string, InterventionProposal>;
  readonly errors: readonly SourceError[];
}

function appendAudit(
  stateDirectory: string,
  entry: Omit<AuditEntry, "at">,
  now: Readonly<Date>,
): void {
  mkdirSync(stateDirectory, { mode: PRIVATE_DIRECTORY, recursive: true });
  const path = join(stateDirectory, AUDIT_FILE);
  const record: AuditEntry = { ...entry, at: timestamp(now) };
  appendFileSync(path, `${JSON.stringify(record)}\n`, { mode: PRIVATE_FILE });
  chmodSync(path, PRIVATE_FILE);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function extractBatch(
  path: string,
  fileName: string,
  validFingerprints: ReadonlySet<string>,
): { items: InterventionProposal[]; error: SourceError | null } {
  const parsed = proposalBatchSchema.safeParse(
    parseJson(readFileSync(path, "utf8")),
  );
  const repo = parsed.success ? parseRepo(parsed.data.repo) : null;
  const createdAt = parsed.success
    ? parseTimestamp(parsed.data.created_at)
    : null;
  if (!parsed.success || repo === null || createdAt === null) {
    return {
      error: {
        code: "schema",
        message: `invalid proposal batch: ${fileName}`,
        source: `proposal:${fileName}`,
      },
      items: [],
    };
  }
  const batch = parsed.data;
  const items = batch.items
    .filter((item) => validFingerprints.has(item.fingerprint))
    .map((item): InterventionProposal => ({
      batch_id: batch.batch_id,
      created_at: createdAt,
      fingerprint: item.fingerprint,
      option_key: item.option_key,
      rationale: item.rationale,
      repo,
      sources: item.sources,
      suggested_answer: item.suggested_answer,
    }));
  return { error: null, items };
}

function loadProposals(
  stateDirectory: string,
  validFingerprints: ReadonlySet<string>,
): ProposalRead {
  const directory = join(stateDirectory, "proposals");
  if (!existsSync(directory)) {
    return { byFingerprint: new Map(), errors: [] };
  }
  const byFingerprint = new Map<string, InterventionProposal>();
  const errors: SourceError[] = [];
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .toSorted();
  for (const fileName of files) {
    const { error, items } = extractBatch(
      join(directory, fileName),
      fileName,
      validFingerprints,
    );
    if (error !== null) {
      errors.push(error);
    }
    for (const proposal of items) {
      const existing = byFingerprint.get(proposal.fingerprint);
      if (existing === undefined || proposal.created_at > existing.created_at) {
        byFingerprint.set(proposal.fingerprint, proposal);
      }
    }
  }
  return { byFingerprint, errors };
}

export type { AuditEntry, InterventionProposal, ProposalRead, ProposalSource };
export {
  AUDIT_FILE,
  FULL_AUTO_BLOCKER_CODES,
  FULL_AUTO_BLOCKERS,
  appendAudit,
  loadProposals,
  proposalBatchSchema,
};

import type {
  Ci,
  Envelope,
  ObservedReview,
  PullRequestItem,
  PullRequestState,
  Repo,
  ReviewDecision,
  SourceError,
  Verdict,
} from "../contracts.ts";
import type { Collected, Fetched } from "./source.ts";
import {
  LIST_CAP,
  capped,
  envelope,
  failure,
  partition,
  runJson,
  runText,
  schemaError,
} from "./source.ts";
import { parseSha, parseTimestamp, workId } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { worstCi } from "./ci.ts";
import { z } from "zod";

const FIELDS =
  "number,title,url,author,headRefOid,isDraft,state,statusCheckRollup,reviewDecision,reviews,updatedAt";

const FAILED = new Set([
  "ACTION_REQUIRED",
  "CANCELLED",
  "ERROR",
  "FAILURE",
  "STARTUP_FAILURE",
  "TIMED_OUT",
]);
const PASSED = new Set(["NEUTRAL", "SKIPPED", "SUCCESS"]);
const PENDING = new Set(["EXPECTED", "PENDING"]);

const VERDICTS: Readonly<Record<string, Verdict>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes-needed",
  COMMENTED: "commented",
};

const DECISIONS: Readonly<Record<string, ReviewDecision>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes-needed",
  REVIEW_REQUIRED: "pending",
};

const STATES: Readonly<Record<string, PullRequestState>> = {
  CLOSED: "closed",
  MERGED: "merged",
  OPEN: "open",
};

const actorSchema = z.looseObject({ login: z.string() }).readonly().nullable();

const checkSchema = z
  .looseObject({
    conclusion: z.string().nullish(),
    state: z.string().nullish(),
    status: z.string().nullish(),
  })
  .readonly();

const reviewSchema = z
  .looseObject({
    author: actorSchema,
    commit: z.looseObject({ oid: z.string() }).readonly().nullish(),
    state: z.string(),
    submittedAt: z.string().nullish(),
  })
  .readonly();

const pullRequestSchema = z
  .looseObject({
    author: actorSchema,
    headRefOid: z.string(),
    isDraft: z.boolean(),
    number: z.int().positive(),
    reviewDecision: z.string().nullable(),
    reviews: z.array(reviewSchema).readonly(),
    state: z.string(),
    statusCheckRollup: z.array(checkSchema).readonly().nullable(),
    title: z.string().min(1),
    updatedAt: z.string(),
    url: z.url({ protocol: /^https$/u }),
  })
  .readonly();

type Check = z.infer<typeof checkSchema>;
type Review = z.infer<typeof reviewSchema>;
type Context = Readonly<{ io: Io; repo: Repo; source: string; viewer: string }>;

function checkOutcome(check: Check): Ci {
  const status = check.status ?? "COMPLETED";
  if (status !== "COMPLETED") {
    return "pending";
  }
  const value = check.conclusion ?? check.state ?? "";
  if (FAILED.has(value)) {
    return "fail";
  }
  if (PASSED.has(value)) {
    return "pass";
  }
  return PENDING.has(value) ? "pending" : "unknown";
}

function rollupCi(checks: readonly Check[] | null): Ci {
  return worstCi((checks ?? []).map((check) => checkOutcome(check)));
}

function observedReview(review: Review): ObservedReview | null {
  const value = VERDICTS[review.state];
  const sha = parseSha(review.commit?.oid ?? "");
  const observedAt = parseTimestamp(review.submittedAt ?? "");
  return value === undefined || sha === null || observedAt === null
    ? null
    : { observed_at: observedAt, sha, value };
}

function myReview(
  reviews: readonly Review[],
  viewer: string,
): ObservedReview | null {
  const mine = reviews
    .filter((review) => review.author?.login === viewer)
    .map((review) => observedReview(review))
    .filter((review) => review !== null)
    .toSorted((left, right) =>
      left.observed_at.localeCompare(right.observed_at),
    );
  return mine.at(-1) ?? null;
}

function toItem(context: Context, raw: unknown): Fetched<PullRequestItem> {
  const parsed = pullRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = z.prettifyError(parsed.error);
    return {
      error: schemaError(context.source, `gh pull request: ${detail}`),
      ok: false,
    };
  }
  const pr = parsed.data;
  const headSha = parseSha(pr.headRefOid);
  const updatedAt = parseTimestamp(pr.updatedAt);
  const state = STATES[pr.state];
  if (headSha === null || updatedAt === null || state === undefined) {
    const detail = `gh pull request #${pr.number}: invalid headRefOid, updatedAt or state`;
    return { error: schemaError(context.source, detail), ok: false };
  }
  const { repo } = context;
  return {
    ok: true,
    value: {
      author: pr.author?.login ?? "ghost",
      ci: rollupCi(pr.statusCheckRollup),
      forge: "github",
      head_sha: headSha,
      is_draft: pr.isDraft,
      my_review: myReview(pr.reviews, context.viewer),
      number: pr.number,
      repo,
      review_decision: DECISIONS[pr.reviewDecision ?? ""] ?? "none",
      state,
      title: pr.title,
      updated_at: updatedAt,
      url: pr.url,
      work_id: workId.githubPullRequest(repo, pr.number),
    },
  };
}

const viewers = new WeakMap<Io, Promise<Fetched<string>>>();

async function fetchViewer(io: Io, source: string): Promise<Fetched<string>> {
  const argv = ["gh", "api", "user", "--jq", ".login"];
  const fetched = await runText(io, source, argv);
  if (!fetched.ok) {
    return fetched;
  }
  const login = fetched.value.trim();
  return login === ""
    ? { error: schemaError(source, "gh api user: empty login"), ok: false }
    : { ok: true, value: login };
}

async function viewerLogin(io: Io, source: string): Promise<Fetched<string>> {
  const pending = viewers.get(io) ?? fetchViewer(io, source);
  viewers.set(io, pending);
  const viewer = await pending;
  return viewer.ok ? viewer : { error: { ...viewer.error, source }, ok: false };
}

function collect(
  context: Context,
  raws: readonly unknown[],
  extraErrors: readonly SourceError[] = [],
): Collected<PullRequestItem> {
  const parsed = raws.map((raw) => toItem(context, raw));
  return partition(parsed, extraErrors);
}

async function fetchWithViewer(
  io: Io,
  repo: Repo,
  argv: readonly string[],
): Promise<Fetched<Readonly<{ context: Context; value: unknown }>>> {
  const source = `forge:${repo}`;
  const [viewer, fetched] = await Promise.all([
    viewerLogin(io, source),
    runJson(io, source, argv),
  ]);
  if (!viewer.ok) {
    return viewer;
  }
  if (!fetched.ok) {
    return fetched;
  }
  const context = { io, repo, source, viewer: viewer.value };
  return { ok: true, value: { context, value: fetched.value } };
}

async function listGithub(
  repo: Repo,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const source = `forge:${repo}`;
  const argv = [
    "gh",
    "pr",
    "list",
    "-R",
    repo,
    "--search",
    "review-requested:@me",
    "--state",
    "open",
    "--limit",
    String(LIST_CAP + 1),
    "--json",
    FIELDS,
  ];
  const fetched = await fetchWithViewer(io, repo, argv);
  if (!fetched.ok) {
    return failure(io, source, fetched.error);
  }
  const { context, value } = fetched.value;
  if (!Array.isArray(value)) {
    return failure(
      io,
      source,
      schemaError(source, "gh pr list: expected a JSON array"),
    );
  }
  const page = capped(source, "gh pr list", value);
  return envelope(io, source, collect(context, page.raws, page.errors));
}

async function getGithub(
  repo: Repo,
  number: number,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const source = `forge:${repo}`;
  const argv = [
    "gh",
    "pr",
    "view",
    String(number),
    "-R",
    repo,
    "--json",
    FIELDS,
  ];
  const fetched = await fetchWithViewer(io, repo, argv);
  return fetched.ok
    ? envelope(
        io,
        source,
        collect(fetched.value.context, [fetched.value.value]),
      )
    : failure(io, source, fetched.error);
}

export { getGithub, listGithub, rollupCi };

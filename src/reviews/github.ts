import type {
  Envelope,
  Mergeable,
  PullRequestItem,
  Repo,
} from "../contracts.ts";
import { LIST_CAP, capped, envelope, fail, runJson } from "./source.ts";
import { evaluateCodexReview, isCodexLogin } from "./codex.ts";
import { parseSha, parseTimestamp, workId } from "../contracts.ts";
import type { Fetched } from "./source.ts";
import type { Io } from "../tool.ts";
import { fetchUnresolvedThreads } from "./github-threads.ts";
import { z } from "zod";

type Ci = PullRequestItem["ci"];
type Observed = NonNullable<PullRequestItem["my_review"]>;

const FIELDS =
  "number,title,url,author,baseRefName,headRefName,headRefOid,isDraft,mergeable,mergeStateStatus,state,statusCheckRollup,reviewDecision,reviews,createdAt,updatedAt,mergedAt,closedAt";
const MERGEABLE_STATES = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]);
const OUTCOMES: readonly (readonly [string, Ci])[] = [
  ["ACTION_REQUIRED CANCELLED ERROR FAILURE STARTUP_FAILURE TIMED_OUT", "fail"],
  ["NEUTRAL SKIPPED SUCCESS", "pass"],
  ["EXPECTED PENDING", "pending"],
];
const SEVERITY: readonly Ci[] = ["fail", "pending", "unknown", "pass"];
const VERDICTS: Partial<Record<string, Observed["value"]>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes-needed",
  COMMENTED: "commented",
};
const DECISIONS: Partial<Record<string, PullRequestItem["review_decision"]>> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes-needed",
  REVIEW_REQUIRED: "pending",
};
const STATES = { CLOSED: "closed", MERGED: "merged", OPEN: "open" } as const;

const actor = z.looseObject({ login: z.string() }).readonly().nullable();
const checkSchema = z
  .looseObject({
    conclusion: z.string().nullish(),
    state: z.string().nullish(),
    status: z.string().nullish(),
  })
  .readonly();
const reviewSchema = z
  .looseObject({
    author: actor,
    commit: z.looseObject({ oid: z.string() }).readonly().nullish(),
    state: z.string(),
    submittedAt: z.string().nullish(),
  })
  .readonly();
const pullRequestSchema = z.looseObject({
  author: actor,
  baseRefName: z.string().min(1).optional(),
  closedAt: z.string().nullish(),
  createdAt: z.string().nullish(),
  headRefName: z.string().min(1).optional(),
  headRefOid: z.string(),
  isDraft: z.boolean(),
  mergeStateStatus: z.string().nullish(),
  mergeable: z.string().nullish(),
  mergedAt: z.string().nullish(),
  number: z.int().positive(),
  reviewDecision: z.string().nullable(),
  reviews: z.array(reviewSchema).readonly(),
  state: z.enum(["OPEN", "MERGED", "CLOSED"]),
  statusCheckRollup: z.array(checkSchema).readonly().nullable(),
  title: z.string().min(1),
  updatedAt: z.string(),
  url: z.url({ protocol: /^https$/u }),
});

type Check = z.infer<typeof checkSchema>;
type Review = z.infer<typeof reviewSchema>;
type Context = Readonly<{ io: Io; repo: Repo; source: string; viewer: string }>;

function checkOutcome(check: Check): Ci {
  if ((check.status ?? "COMPLETED") !== "COMPLETED") {
    return "pending";
  }
  const value = check.conclusion ?? check.state ?? "";
  const outcome = OUTCOMES.find(([names]) => names.split(" ").includes(value));
  return outcome?.[1] ?? "unknown";
}

function rollupCi(checks: readonly Check[] | null): Ci {
  const outcomes = (checks ?? []).map((check) => checkOutcome(check));
  const worst = SEVERITY.find((ci) => outcomes.includes(ci));
  return outcomes.length === 0 ? "none" : (worst ?? "unknown");
}

function observed(review: Review): Observed | null {
  const value = VERDICTS[review.state];
  const sha = parseSha(review.commit?.oid ?? "");
  const observedAt = parseTimestamp(review.submittedAt ?? "");
  return value === undefined || sha === null || observedAt === null
    ? null
    : { observed_at: observedAt, sha, value };
}

function myReview(reviews: readonly Review[], viewer: string): Observed | null {
  const mine = reviews
    .filter((review) => review.author?.login === viewer)
    .map((review) => observed(review))
    .filter((review) => review !== null)
    .toSorted((left, right) =>
      left.observed_at.localeCompare(right.observed_at),
    );
  return mine.at(-1) ?? null;
}

function normalizeMergeable(
  mergeable: string | null | undefined,
  mergeStateStatus: string | null | undefined,
): Mergeable {
  if (mergeable === "CONFLICTING" || mergeStateStatus === "DIRTY") {
    return "conflicting";
  }
  if (
    mergeable === "MERGEABLE" ||
    MERGEABLE_STATES.has(mergeStateStatus ?? "")
  ) {
    return "mergeable";
  }
  return "unknown";
}

function optionalPrFields(
  pr: Readonly<z.infer<typeof pullRequestSchema>>,
): Partial<PullRequestItem> {
  const createdAt = parseTimestamp(pr.createdAt ?? "");
  const mergedAt = parseTimestamp(pr.mergedAt ?? "");
  const closedAt = parseTimestamp(pr.closedAt ?? "");
  return {
    ...(pr.baseRefName === undefined ? {} : { base_ref: pr.baseRefName }),
    ...(closedAt === null ? {} : { closed_at: closedAt }),
    ...(createdAt === null ? {} : { created_at: createdAt }),
    ...(pr.headRefName === undefined ? {} : { head_ref: pr.headRefName }),
    ...(mergedAt === null ? {} : { merged_at: mergedAt }),
  };
}

function toItem(context: Context, raw: unknown): Fetched<PullRequestItem> {
  const parsed = pullRequestSchema.safeParse(raw);
  const pr = parsed.data;
  const headSha = parseSha(pr?.headRefOid ?? "");
  const updatedAt = parseTimestamp(pr?.updatedAt ?? "");
  if (pr === undefined || headSha === null || updatedAt === null) {
    const detail =
      parsed.error === undefined
        ? "invalid headRefOid or updatedAt"
        : z.prettifyError(parsed.error);
    return fail(context.source, "schema", `gh pull request: ${detail}`);
  }
  const hasCodexReview = pr.reviews.some((review) =>
    isCodexLogin(review.author?.login),
  );
  return {
    ok: true,
    value: {
      ...optionalPrFields(pr),
      author: pr.author?.login ?? "ghost",
      ci: rollupCi(pr.statusCheckRollup),
      codex_review: hasCodexReview ? "clear" : "unknown",
      codex_unresolved_threads: 0,
      forge: "github",
      head_sha: headSha,
      is_draft: pr.isDraft,
      mergeable: normalizeMergeable(pr.mergeable, pr.mergeStateStatus),
      my_review: myReview(pr.reviews, context.viewer),
      number: pr.number,
      repo: context.repo,
      review_decision: DECISIONS[pr.reviewDecision ?? ""] ?? "none",
      state: STATES[pr.state],
      title: pr.title,
      unresolved_threads: 0,
      updated_at: updatedAt,
      url: pr.url,
      work_id: workId.githubPullRequest(context.repo, pr.number),
    },
  };
}

const viewers = new WeakMap<Io, Promise<Fetched<unknown>>>();

const viewerSchema = z.looseObject({ login: z.string().min(1) });

async function viewerLogin(io: Io, source: string): Promise<Fetched<string>> {
  const pending = viewers.get(io) ?? runJson(io, source, ["gh", "api", "user"]);
  viewers.set(io, pending);
  const viewer = await pending;
  const login = viewerSchema.safeParse(viewer.ok ? viewer.value : null).data;
  if (!viewer.ok) {
    return { error: { ...viewer.error, source }, ok: false };
  }
  return login === undefined
    ? fail(source, "schema", "gh api user: no login")
    : { ok: true, value: login.login };
}

async function enrichWithThreads(
  repo: Repo,
  results: readonly Fetched<PullRequestItem>[],
  io: Io,
): Promise<readonly Fetched<PullRequestItem>[]> {
  const openNumbers = results.flatMap((result) =>
    result.ok && result.value.state === "open" ? [result.value.number] : [],
  );
  const threads = await fetchUnresolvedThreads(repo, openNumbers, io);
  const now = io.now();
  const enriched: Fetched<PullRequestItem>[] = results.map((result) => {
    if (!result.ok || result.value.state !== "open") {
      return result;
    }
    const signal = threads.codex.get(result.value.number);
    return {
      ok: true,
      value: {
        ...result.value,
        codex_review: evaluateCodexReview(signal, {
          createdAt: result.value.created_at,
          hasCodexReview: result.value.codex_review === "clear",
          now,
        }),
        codex_unresolved_threads: signal?.codexUnresolvedThreads ?? 0,
        unresolved_threads: threads.counts.get(result.value.number) ?? 0,
      },
    };
  });
  return [
    ...enriched,
    ...threads.errors.map((error) => ({ error, ok: false }) as const),
  ];
}

async function fetchPullRequests(
  repo: Repo,
  io: Io,
  args: string,
): Promise<Envelope<PullRequestItem>> {
  const source = `forge:${repo}`;
  const argv = [
    ..."gh pr".split(" "),
    ...args.split(" "),
    "-R",
    repo,
    "--json",
    FIELDS,
  ];
  const [viewer, fetched] = await Promise.all([
    viewerLogin(io, source),
    runJson(io, source, argv),
  ]);
  if (!viewer.ok) {
    return envelope<PullRequestItem>(io, source, [viewer]);
  }
  if (!fetched.ok) {
    return envelope<PullRequestItem>(io, source, [fetched]);
  }
  const listed = Array.isArray(fetched.value);
  const raws = capped(source, listed ? fetched.value : [fetched.value]);
  const context = { io, repo, source, viewer: viewer.value };
  const results = raws.map((raw) =>
    raw.ok ? toItem(context, raw.value) : raw,
  );
  return envelope(io, source, await enrichWithThreads(repo, results, io));
}

function listGithub(repo: Repo, io: Io): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(
    repo,
    io,
    `list --search review-requested:@me --state open --limit ${LIST_CAP + 1}`,
  );
}

function listMineGithub(
  repo: Repo,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(
    repo,
    io,
    `list --author @me --state open --limit ${LIST_CAP + 1}`,
  );
}

function getGithub(
  repo: Repo,
  number: number,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(repo, io, `view ${number}`);
}

export { getGithub, listGithub, listMineGithub, normalizeMergeable, rollupCi };

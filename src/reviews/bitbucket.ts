import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import { LIST_CAP, capped, envelope, fail, runJson } from "./source.ts";
import { parseSha, parseTimestamp, workId } from "../contracts.ts";
import type { Fetched } from "./source.ts";
import type { Io } from "../tool.ts";
import { z } from "zod";

const STATES = {
  DECLINED: "closed",
  MERGED: "merged",
  OPEN: "open",
  SUPERSEDED: "closed",
} as const;

const participant = z
  .looseObject({
    approved: z.boolean().optional(),
    role: z.string().optional(),
    state: z.string().nullish(),
  })
  .readonly();
const pullRequestSchema = z.looseObject({
  author: z.looseObject({
    display_name: z.string(),
    nickname: z.string().optional(),
  }),
  closed_on: z.string().nullish(),
  destination: z
    .looseObject({
      branch: z.looseObject({ name: z.string().min(1) }).optional(),
    })
    .optional(),
  draft: z.boolean().optional(),
  id: z.int().positive(),
  links: z.looseObject({
    html: z.looseObject({ href: z.url({ protocol: /^https$/u }) }),
  }),
  participants: z.array(participant).readonly().optional(),
  source: z.looseObject({
    branch: z.looseObject({ name: z.string().min(1) }).optional(),
    commit: z.looseObject({ hash: z.string().regex(/^[0-9a-f]{7,40}$/u) }),
  }),
  state: z.enum(["OPEN", "MERGED", "DECLINED", "SUPERSEDED"]),
  title: z.string().min(1),
  updated_on: z.string(),
});
const pageSchema = z.union([
  z.object({ pull_requests: z.array(z.unknown()).readonly() }).readonly(),
  z.object({ pull_request: z.unknown() }).readonly(),
]);
const commitSchema = z.looseObject({ hash: z.string() });

type Participant = z.infer<typeof participant>;
type Located = Readonly<{
  io: Io;
  repo: Repo;
  source: string;
  path: string;
  scope: readonly string[];
}>;

function locate(repo: Repo, io: Io): Located {
  const [workspace = "", slug = ""] = repo.split("/");
  const path = `/repositories/${workspace}/${slug}`;
  return {
    io,
    path,
    repo,
    scope: ["--workspace", workspace, "--repo", slug],
    source: `forge:${repo}`,
  };
}

function reviewDecision(
  participants: readonly Participant[],
): PullRequestItem["review_decision"] {
  const reviewers = participants.filter((each) => each.role === "REVIEWER");
  if (reviewers.some((reviewer) => reviewer.state === "changes_requested")) {
    return "changes-needed";
  }
  if (reviewers.some((reviewer) => reviewer.approved === true)) {
    return "approved";
  }
  return reviewers.length > 0 ? "pending" : "none";
}

async function fullSha(at: Located, hash: string): Promise<string> {
  if (parseSha(hash) !== null) {
    return hash;
  }
  const fetched = await runJson(at.io, at.source, [
    "bkt",
    "api",
    `${at.path}/commit/${hash}`,
  ]);
  const parsed = commitSchema.safeParse(fetched.ok ? fetched.value : null);
  return parsed.data?.hash ?? "";
}

async function toItem(
  at: Located,
  raw: unknown,
): Promise<Fetched<PullRequestItem>> {
  const parsed = pullRequestSchema.safeParse(raw);
  const pr = parsed.data;
  const headSha = parseSha(
    pr === undefined ? "" : await fullSha(at, pr.source.commit.hash),
  );
  const updatedAt = parseTimestamp(pr?.updated_on ?? "");
  if (pr === undefined || headSha === null || updatedAt === null) {
    const detail =
      parsed.error === undefined
        ? "unresolved head commit or invalid updated_on"
        : z.prettifyError(parsed.error);
    return fail(at.source, "schema", `bkt pull request: ${detail}`);
  }
  const closedAt = parseTimestamp(pr.closed_on ?? "");
  return {
    ok: true,
    value: {
      author: pr.author.nickname ?? pr.author.display_name,
      ...(pr.destination?.branch?.name === undefined
        ? {}
        : { base_ref: pr.destination.branch.name }),
      ci: "unknown",
      ...(closedAt === null ? {} : { closed_at: closedAt }),
      codex_review: "unknown",
      codex_unresolved_threads: 0,
      forge: "bitbucket",
      ...(pr.source.branch?.name === undefined
        ? {}
        : { head_ref: pr.source.branch.name }),
      head_sha: headSha,
      is_draft: pr.draft ?? false,
      mergeable: "unknown",
      my_review: null,
      number: pr.id,
      repo: at.repo,
      review_decision: reviewDecision(pr.participants ?? []),
      state: STATES[pr.state],
      title: pr.title,
      unresolved_threads: 0,
      updated_at: updatedAt,
      url: pr.links.html.href,
      work_id: workId.bitbucketPullRequest(at.repo, pr.id),
    },
  };
}

async function fetchPullRequests(
  repo: Repo,
  io: Io,
  args: string,
): Promise<Envelope<PullRequestItem>> {
  const at = locate(repo, io);
  const argv = ["bkt", "pr", ...args.split(" "), ...at.scope, "--json"];
  const fetched = await runJson(io, at.source, argv);
  if (!fetched.ok) {
    return envelope<PullRequestItem>(io, at.source, [fetched]);
  }
  const page = pageSchema.safeParse(fetched.value);
  if (!page.success) {
    return envelope<PullRequestItem>(io, at.source, [
      fail(at.source, "schema", "bkt pr: unexpected JSON shape"),
    ]);
  }
  const { data } = page;
  const listed =
    "pull_requests" in data ? data.pull_requests : [data.pull_request];
  const raws = capped(at.source, listed);
  const items = raws.map((raw) =>
    raw.ok ? toItem(at, raw.value) : Promise.resolve(raw),
  );
  return envelope(io, at.source, await Promise.all(items));
}

function listBitbucket(repo: Repo, io: Io): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(repo, io, `list --reviewer --limit ${LIST_CAP + 1}`);
}

function listMineBitbucket(
  repo: Repo,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(repo, io, `list --mine --limit ${LIST_CAP + 1}`);
}

function getBitbucket(
  repo: Repo,
  number: number,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return fetchPullRequests(repo, io, `view ${number}`);
}

export { getBitbucket, listBitbucket, listMineBitbucket };

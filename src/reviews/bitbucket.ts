import type {
  Envelope,
  PullRequestItem,
  PullRequestState,
  Repo,
  ReviewDecision,
  SourceError,
} from "../contracts.ts";
import {
  LIST_CAP,
  capped,
  envelope,
  failure,
  partition,
  runJson,
  schemaError,
} from "./source.ts";
import { parseSha, parseTimestamp, workId } from "../contracts.ts";
import type { Fetched } from "./source.ts";
import type { Io } from "../tool.ts";
import { z } from "zod";

const STATES: Readonly<Record<string, PullRequestState>> = {
  DECLINED: "closed",
  MERGED: "merged",
  OPEN: "open",
  SUPERSEDED: "closed",
};

const participantSchema = z
  .looseObject({
    approved: z.boolean().optional(),
    role: z.string().optional(),
    state: z.string().nullish(),
  })
  .readonly();

const pullRequestSchema = z
  .looseObject({
    author: z
      .looseObject({
        display_name: z.string(),
        nickname: z.string().optional(),
      })
      .readonly(),
    draft: z.boolean().optional(),
    id: z.int().positive(),
    links: z
      .looseObject({
        html: z
          .looseObject({ href: z.url({ protocol: /^https$/u }) })
          .readonly(),
      })
      .readonly(),
    participants: z.array(participantSchema).readonly().optional(),
    source: z
      .looseObject({
        commit: z
          .looseObject({ hash: z.string().regex(/^[0-9a-f]{7,40}$/u) })
          .readonly(),
      })
      .readonly(),
    state: z.string(),
    title: z.string().min(1),
    updated_on: z.string(),
  })
  .readonly();

const listSchema = z.looseObject({ pull_requests: z.array(z.unknown()) });
const viewSchema = z.looseObject({ pull_request: z.looseObject({}) });
const commitSchema = z.looseObject({ hash: z.string() });

type BitbucketPullRequest = z.infer<typeof pullRequestSchema>;
type Participant = z.infer<typeof participantSchema>;
type Located = Readonly<{
  io: Io;
  repo: Repo;
  slug: string;
  source: string;
  workspace: string;
}>;

function locate(repo: Repo, io: Io): Located {
  const [workspace = "", slug = ""] = repo.split("/");
  return { io, repo, slug, source: `forge:${repo}`, workspace };
}

function reviewDecision(participants: readonly Participant[]): ReviewDecision {
  const reviewers = participants.filter(
    (participant) => participant.role === "REVIEWER",
  );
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
  const path = `/repositories/${at.workspace}/${at.slug}/commit/${hash}`;
  const fetched = await runJson(at.io, at.source, ["bkt", "api", path]);
  const parsed = fetched.ok ? commitSchema.safeParse(fetched.value) : null;
  return parsed?.success === true ? parsed.data.hash : "";
}

async function toItem(
  at: Located,
  pr: BitbucketPullRequest,
): Promise<Fetched<PullRequestItem>> {
  const headSha = parseSha(await fullSha(at, pr.source.commit.hash));
  const updatedAt = parseTimestamp(pr.updated_on);
  const state = STATES[pr.state];
  if (headSha === null || updatedAt === null || state === undefined) {
    const detail = `bkt pull request #${pr.id}: unresolved head commit, invalid updated_on or state`;
    return { error: schemaError(at.source, detail), ok: false };
  }
  return {
    ok: true,
    value: {
      author: pr.author.nickname ?? pr.author.display_name,
      ci: "unknown",
      forge: "bitbucket",
      head_sha: headSha,
      is_draft: pr.draft ?? false,
      my_review: null,
      number: pr.id,
      repo: at.repo,
      review_decision: reviewDecision(pr.participants ?? []),
      state,
      title: pr.title,
      updated_at: updatedAt,
      url: pr.links.html.href,
      work_id: workId.bitbucketPullRequest(at.repo, pr.id),
    },
  };
}

function parseItem(
  at: Located,
  raw: unknown,
): Promise<Fetched<PullRequestItem>> {
  const pr = pullRequestSchema.safeParse(raw);
  if (pr.success) {
    return toItem(at, pr.data);
  }
  const detail = `bkt pull request: ${z.prettifyError(pr.error)}`;
  return Promise.resolve({ error: schemaError(at.source, detail), ok: false });
}

async function collect(
  at: Located,
  raws: readonly unknown[],
  extraErrors: readonly SourceError[] = [],
): Promise<Envelope<PullRequestItem>> {
  const parsed = await Promise.all(raws.map((raw) => parseItem(at, raw)));
  return envelope(at.io, at.source, partition(parsed, extraErrors));
}

async function listBitbucket(
  repo: Repo,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const at = locate(repo, io);
  const argv = [
    "bkt",
    "pr",
    "list",
    "--reviewer",
    "--workspace",
    at.workspace,
    "--repo",
    at.slug,
    "--limit",
    String(LIST_CAP + 1),
    "--json",
  ];
  const listed = await runJson(io, at.source, argv);
  if (!listed.ok) {
    return failure(io, at.source, listed.error);
  }
  const page = listSchema.safeParse(listed.value);
  if (!page.success) {
    const detail = "bkt pr list: expected { pull_requests: [] }";
    return failure(io, at.source, schemaError(at.source, detail));
  }
  const kept = capped(at.source, "bkt pr list", page.data.pull_requests);
  return collect(at, kept.raws, kept.errors);
}

async function getBitbucket(
  repo: Repo,
  number: number,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  const at = locate(repo, io);
  const argv = [
    "bkt",
    "pr",
    "view",
    String(number),
    "--workspace",
    at.workspace,
    "--repo",
    at.slug,
    "--json",
  ];
  const viewed = await runJson(io, at.source, argv);
  if (!viewed.ok) {
    return failure(io, at.source, viewed.error);
  }
  const page = viewSchema.safeParse(viewed.value);
  return page.success
    ? collect(at, [page.data.pull_request])
    : failure(
        io,
        at.source,
        schemaError(at.source, "bkt pr view: expected { pull_request: {} }"),
      );
}

export { getBitbucket, listBitbucket };

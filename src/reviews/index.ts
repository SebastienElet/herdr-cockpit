import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import { getBitbucket, listBitbucket } from "./bitbucket.ts";
import { getGithub, listGithub } from "./github.ts";
import type { Io } from "../tool.ts";
import type { RepoConfig } from "../config.ts";

type PullRequestRef = Readonly<{ repo: Repo; number: number }>;

function listReviews(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return config.forge === "github"
    ? listGithub(repo, io)
    : listBitbucket(repo, io);
}

function getPullRequest(
  pr: PullRequestRef,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return config.forge === "github"
    ? getGithub(pr.repo, pr.number, io)
    : getBitbucket(pr.repo, pr.number, io);
}

export type { PullRequestRef };
export { getPullRequest, listReviews };

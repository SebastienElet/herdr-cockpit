import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import { getBitbucket, listBitbucket } from "./bitbucket.ts";
import { getGithub, listGithub } from "./github.ts";
import type { Io } from "../tool.ts";
import type { RepoConfig } from "../config.ts";

type PullRequestRef = Readonly<{
  repo: Repo;
  config: RepoConfig;
  number: number;
}>;

const ADAPTERS = {
  bitbucket: { get: getBitbucket, list: listBitbucket },
  github: { get: getGithub, list: listGithub },
} as const;

function listReviews(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return ADAPTERS[config.forge].list(repo, io);
}

function getPullRequest(
  pr: PullRequestRef,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return ADAPTERS[pr.config.forge].get(pr.repo, pr.number, io);
}

export type { PullRequestRef };
export { getPullRequest, listReviews };

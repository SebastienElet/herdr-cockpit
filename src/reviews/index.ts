import type { Envelope, PullRequestItem, Repo } from "../contracts.ts";
import { getBitbucket, listBitbucket, listMineBitbucket } from "./bitbucket.ts";
import { getGithub, listGithub, listMineGithub } from "./github.ts";
import type { Io } from "../tool.ts";
import type { RepoConfig } from "../config.ts";

type PullRequestRef = Readonly<{
  repo: Repo;
  config: RepoConfig;
  number: number;
}>;

const ADAPTERS = {
  bitbucket: {
    get: getBitbucket,
    list: listBitbucket,
    listMine: listMineBitbucket,
  },
  github: {
    get: getGithub,
    list: listGithub,
    listMine: listMineGithub,
  },
} as const;

function listReviews(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return ADAPTERS[config.forge].list(repo, io);
}

function listMyPullRequests(
  repo: Repo,
  config: RepoConfig,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return ADAPTERS[config.forge].listMine(repo, io);
}

function getPullRequest(
  pr: PullRequestRef,
  io: Io,
): Promise<Envelope<PullRequestItem>> {
  return ADAPTERS[pr.config.forge].get(pr.repo, pr.number, io);
}

export type { PullRequestRef };
export { getPullRequest, listMyPullRequests, listReviews };

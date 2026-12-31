import type { Envelope, Repo } from "./contracts.ts";
import type { Io } from "./tool.ts";
import type { Sources } from "./tick/types.ts";
import { timestamp } from "./contracts.ts";

function unavailable<Item>(source: string, io: Io): Promise<Envelope<Item>> {
  return Promise.resolve({
    complete: false,
    errors: [
      {
        code: "source",
        message: "collector not built in this version",
        source,
      },
    ],
    items: [],
    observed_at: timestamp(io.now()),
    source,
    v: 1,
  });
}

const liveSources: Sources = {
  getPullRequest: ({ repo }, io) => unavailable(`forge:${repo}`, io),
  listReviews: (repo: Repo, _config, io) => unavailable(`forge:${repo}`, io),
  listTickets: (repo: Repo, _config, io) => unavailable(`tracker:${repo}`, io),
};

export { liveSources };

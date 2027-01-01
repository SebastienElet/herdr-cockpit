import { getPullRequest, listReviews } from "./reviews/index.ts";
import type { Sources } from "./tick/types.ts";
import { listTickets } from "./issues/index.ts";
import { listTriage } from "./issues/triage.ts";

const liveSources: Sources = {
  getPullRequest,
  listReviews,
  listTickets,
  listTriage,
};

export { liveSources };

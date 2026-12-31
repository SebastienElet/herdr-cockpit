import { getPullRequest, listReviews } from "./reviews/index.ts";
import type { Sources } from "./tick/types.ts";
import { listTickets } from "./issues/index.ts";

const liveSources: Sources = { getPullRequest, listReviews, listTickets };

export { liveSources };

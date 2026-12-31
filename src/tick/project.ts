import type { Repo, SourceError } from "../contracts.ts";
import type { RepoCapacity, SourceStatus, State } from "./types.ts";
import { candidates, projectRepo } from "./repos.ts";
import type { RepoProjection } from "./repos.ts";
import type { Snapshot } from "./collect.ts";
import { buildInterventions } from "./interventions.ts";
import { latestRuns } from "./collect.ts";
import { plan } from "./plan.ts";
import { timestamp } from "../contracts.ts";

const MAX_TICKETS = 300;
const MAX_REVIEWS = 300;
const MAX_ERRORS = 50;
const MAX_ERROR_LENGTH = 500;

function capacities(snapshot: Snapshot): Map<Repo, RepoCapacity> {
  return new Map(
    [...snapshot.config.repos].map(([repo, config]) => [
      repo,
      {
        active: snapshot.agents.byRepo.get(repo) ?? 0,
        auto_review: config.auto_review,
        auto_tickets: config.auto_tickets,
        max_active: config.max_active,
        public: config.public,
      },
    ]),
  );
}

function collectErrors(snapshot: Snapshot): SourceError[] {
  const hcError: SourceError[] =
    snapshot.agents.status.error === null
      ? []
      : [
          {
            code: "source",
            message: snapshot.agents.status.error,
            source: "hc",
          },
        ];
  return [
    ...hcError,
    ...snapshot.repos.flatMap((entry) => [
      ...entry.reviews.errors,
      ...entry.tickets.errors,
    ]),
    ...snapshot.errors,
  ]
    .slice(0, MAX_ERRORS)
    .map((error) => ({
      code: error.code,
      message: error.message.slice(0, MAX_ERROR_LENGTH) || "unknown error",
      source: error.source,
    }));
}

function sourcesOf(
  projections: readonly RepoProjection[],
  hc: SourceStatus,
): State["sources"] {
  return {
    hc,
    inbox: {
      complete: false,
      error: "not collected by this version",
      observed_at: null,
      ok: false,
    },
    repos: Object.fromEntries(
      projections.map((projection) => [
        projection.repo,
        {
          forge: projection.reviews.status,
          tracker: projection.tickets.status,
        },
      ]),
    ),
  };
}

function project(
  snapshot: Snapshot,
  previous: State | null,
  now: Readonly<Date>,
): State {
  const runs = new Map(
    latestRuns(snapshot.runs).map((run) => [run.work_id, run]),
  );
  const projections = snapshot.repos.map((entry) =>
    projectRepo(entry, { previous, runs, snapshot }),
  );
  const repoCapacities = capacities(snapshot);
  const { config, agents } = snapshot;
  const generatedAt = timestamp(now);
  return {
    capacity: {
      active: agents.active,
      max_active: config.max_active,
      repos: Object.fromEntries(repoCapacities),
    },
    errors: collectErrors(snapshot),
    generated_at: generatedAt,
    interventions: buildInterventions({
      arbitrations: snapshot.arbitrations ?? [],
      deliveries: snapshot.deliveries ?? new Map(),
      now: generatedAt,
      snapshot,
      stateDirectory: snapshot.stateDirectory ?? "",
    }),
    paused: config.paused,
    queue: plan(candidates(projections, runs), {
      active: agents.active,
      max_active: config.max_active,
      paused: config.paused,
      pinned_ids: config.pinned_ids,
      repos: repoCapacities,
    }),
    reviews: projections
      .flatMap((projection) => projection.reviews.items)
      .slice(0, MAX_REVIEWS),
    runs: snapshot.runs,
    sources: sourcesOf(projections, agents.status),
    tickets: projections
      .flatMap((projection) => projection.tickets.items)
      .slice(0, MAX_TICKETS),
    v: 1,
  };
}

export { project };

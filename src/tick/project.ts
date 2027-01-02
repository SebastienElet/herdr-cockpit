import {
  FULL_AUTO_BLOCKERS,
  FULL_AUTO_BLOCKER_CODES,
} from "../arbitrate/store.ts";
import type { Repo, SourceError, TriageItem } from "../contracts.ts";
import type { RepoCapacity, SourceStatus, State } from "./types.ts";
import { candidates, projectRepo } from "./repos.ts";
import type { RepoProjection } from "./repos.ts";
import type { Snapshot } from "./collect.ts";
import { buildInterventions } from "./interventions.ts";
import { fixCandidates } from "./fix-candidates.ts";
import { latestRuns } from "./collect.ts";
import { plan } from "./plan.ts";
import { projectActivity } from "./activity.ts";
import { projectFeedback } from "./feedback.ts";
import { timestamp } from "../contracts.ts";

const MAX_TICKETS = 300;
const MAX_REVIEWS = 300;
const MAX_MY_PULL_REQUESTS = 100;
const MAX_AUTO_MERGES = 50;
const MAX_TRIAGE = 100;
const MAX_ERRORS = 50;
const MAX_ERROR_LENGTH = 500;

function capacities(snapshot: Snapshot): Map<Repo, RepoCapacity> {
  return new Map(
    [...snapshot.config.repos].map(([repo, config]) => [
      repo,
      {
        active: snapshot.agents.byRepo.get(repo) ?? 0,
        auto_merge: config.auto_merge,
        auto_rebase: config.auto_rebase,
        auto_review: config.auto_review,
        auto_tickets: config.auto_tickets,
        checkout: config.checkout,
        forge: config.forge,
        max_active: config.max_active,
        public: config.public,
        trusted: config.trusted,
      },
    ]),
  );
}

function collectErrors(
  snapshot: Snapshot,
  extra: readonly SourceError[],
): SourceError[] {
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
  const all = [
    ...hcError,
    ...snapshot.repos.flatMap((entry) => [
      ...entry.reviews.errors,
      ...(entry.myPullRequests?.errors ?? []),
      ...entry.tickets.errors,
      ...(entry.triage?.errors ?? []),
    ]),
    ...snapshot.errors,
    ...extra,
  ];
  const seen = new Set<string>();
  return all
    .filter((error) => {
      const key = `${error.source}\u0000${error.code}\u0000${error.message}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, MAX_ERRORS)
    .map((error) => ({
      code: error.code,
      message: error.message.slice(0, MAX_ERROR_LENGTH) || "unknown error",
      source: error.source,
    }));
}

const DEFAULT_INBOX: SourceStatus = {
  complete: false,
  error: "not collected by this version",
  observed_at: null,
  ok: false,
};

function sourcesOf(
  projections: readonly RepoProjection[],
  hc: SourceStatus,
  inbox: SourceStatus,
): State["sources"] {
  return {
    hc,
    inbox,
    repos: Object.fromEntries(
      projections.map((projection) => [
        projection.repo,
        {
          forge: projection.forgeStatus,
          tracker: projection.tickets.status,
          ...(projection.triage === undefined
            ? {}
            : { triage: projection.triage.status }),
        },
      ]),
    ),
  };
}

const ACTIVE_ARB_STATES = new Set(["active", "launching", "reserved"]);

function arbitratorOf(snapshot: Snapshot): NonNullable<State["arbitrator"]> {
  return {
    active_repos: [
      ...new Set(
        snapshot.runs
          .filter(
            (run) =>
              run.kind === "arbitrate" && ACTIVE_ARB_STATES.has(run.state),
          )
          .map((run) => run.repo),
      ),
    ],
    full_auto_available: false,
    full_auto_blocker_codes: FULL_AUTO_BLOCKER_CODES,
    full_auto_blockers: FULL_AUTO_BLOCKERS,
  };
}

function buildQueue(
  input: Readonly<{
    projections: readonly RepoProjection[];
    runs: ReadonlyMap<string, Snapshot["runs"][number]>;
    snapshot: Snapshot;
    repoCapacities: ReadonlyMap<Repo, RepoCapacity>;
  }>,
): State["queue"] {
  const { projections, repoCapacities, runs, snapshot } = input;
  const fixRuns = new Map(
    latestRuns(snapshot.runs.filter((run) => run.kind === "fix")).map((run) => [
      run.work_id,
      run,
    ]),
  );
  const repoForges = new Map(
    [...snapshot.config.repos].map(([repo, config]) => [repo, config.forge]),
  );
  const autoMergeRepos = new Set(
    [...snapshot.config.repos]
      .filter(([, config]) => config.auto_merge)
      .map(([repo]) => repo),
  );
  return plan(
    [
      ...candidates(projections, runs, {
        closedPullRequests: snapshot.closedTicketPullRequests,
        unverifiedPullRequests: snapshot.unverifiedTicketPullRequests,
      }),
      ...fixCandidates(projections, runs, {
        autoMergeRepos,
        closedPullRequests: snapshot.closedTicketPullRequests,
        fixRuns,
        openTicketPullRequests: snapshot.openTicketPullRequests,
        repoForges,
        ticketPullRequests: snapshot.ticketPullRequests,
      }),
    ],
    {
      active: snapshot.agents.active,
      max_active: snapshot.config.max_active,
      paused: snapshot.config.paused,
      pinned_ids: snapshot.config.pinned_ids,
      repos: repoCapacities,
    },
  );
}

function compareTriageNewestFirst(left: TriageItem, right: TriageItem): number {
  const diff = Date.parse(right.created_at) - Date.parse(left.created_at);
  return diff === 0 ? left.work_id.localeCompare(right.work_id) : diff;
}

function projectedLists(projections: readonly RepoProjection[]): Readonly<{
  myPullRequests: readonly NonNullable<State["my_pull_requests"]>[number][];
  reviews: readonly State["reviews"][number][];
  tickets: readonly State["tickets"][number][];
  triage: readonly TriageItem[];
}> {
  return {
    myPullRequests: projections
      .flatMap((item) => item.myPullRequests.items)
      .slice(0, MAX_MY_PULL_REQUESTS),
    reviews: projections
      .flatMap((item) => item.reviews.items)
      .slice(0, MAX_REVIEWS),
    tickets: projections
      .flatMap((item) => item.tickets.items)
      .slice(0, MAX_TICKETS),
    triage: projections
      .flatMap((item) => item.triage?.items ?? [])
      .toSorted(compareTriageNewestFirst)
      .slice(0, MAX_TRIAGE),
  };
}

function buildInterventionsFor(
  snapshot: Snapshot,
  lists: ReturnType<typeof projectedLists>,
  generatedAt: ReturnType<typeof timestamp>,
): ReturnType<typeof buildInterventions> {
  return buildInterventions({
    arbitrations: snapshot.arbitrations ?? [],
    deliveries: snapshot.deliveries ?? new Map(),
    myPullRequests: lists.myPullRequests,
    now: generatedAt,
    reviews: lists.reviews,
    snapshot,
    stateDirectory: snapshot.stateDirectory ?? "",
    tickets: lists.tickets,
  });
}

function capacityOf(
  snapshot: Snapshot,
  repoCapacities: ReadonlyMap<Repo, RepoCapacity>,
): State["capacity"] {
  return {
    active: snapshot.agents.active,
    max_active: snapshot.config.max_active,
    repos: Object.fromEntries(repoCapacities),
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
  const lists = projectedLists(projections);
  const repoCapacities = capacities(snapshot);
  const generatedAt = timestamp(now);
  const built = buildInterventionsFor(snapshot, lists, generatedAt);
  const errors = collectErrors(snapshot, built.errors);
  return {
    activity: projectActivity(snapshot),
    arbitrator: arbitratorOf(snapshot),
    auto_merged_pull_requests: (snapshot.autoMerges ?? []).slice(
      0,
      MAX_AUTO_MERGES,
    ),
    capacity: capacityOf(snapshot, repoCapacities),
    errors,
    feedback: projectFeedback({
      errors,
      generatedAt,
      interventions: built.items,
      now,
      previous,
      snapshot,
    }),
    generated_at: generatedAt,
    interventions: built.items,
    my_pull_requests: lists.myPullRequests,
    paused: snapshot.config.paused,
    queue: buildQueue({ projections, repoCapacities, runs, snapshot }),
    reviews: lists.reviews,
    runs: snapshot.runs,
    sources: sourcesOf(
      projections,
      snapshot.agents.status,
      snapshot.inbox?.status ?? DEFAULT_INBOX,
    ),
    tickets: lists.tickets,
    triage: lists.triage,
    v: 1,
  };
}

export { project };

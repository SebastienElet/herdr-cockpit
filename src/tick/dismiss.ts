import {
  EXIT,
  type Repo,
  type WorkId,
  parseRepo,
  workId,
} from "../contracts.ts";
import { publish, readPreviousState, withStateLock } from "./publish.ts";
import type { Io } from "../tool.ts";
import type { Paths } from "../paths.ts";
import { appendInterventionAudit } from "./intervention-audit.ts";
import { dismissPruneFailure } from "../wt/prune-dismiss.ts";
import { openRegistry } from "../registry.ts";
import { resolvePaths } from "../paths.ts";
import { withLock } from "../lock.ts";

const LOCK_TIMEOUT_SECONDS = 10;
const GITHUB_WORK_RE =
  /^github:(?<repo>[^/]+\/[^/]+)\/(?<kind>issues|pull)\/(?<num>[1-9][0-9]*)$/u;
const BITBUCKET_WORK_RE =
  /^bitbucket:(?<repo>[^/]+\/[^/]+)\/pull-requests\/(?<num>[1-9][0-9]*)$/u;

interface DismissCommand {
  readonly fingerprint: string;
}

function parseOptionalWorkId(raw: string): WorkId | null {
  if (raw.startsWith("linear:")) {
    return workId.linear(raw.slice("linear:".length));
  }
  const gh = GITHUB_WORK_RE.exec(raw)?.groups;
  if (gh !== undefined) {
    const repo = parseRepo(gh.repo ?? "");
    if (repo === null) {
      return null;
    }
    return gh.kind === "issues"
      ? workId.githubIssue(repo, Number(gh.num))
      : workId.githubPullRequest(repo, Number(gh.num));
  }
  const bb = BITBUCKET_WORK_RE.exec(raw)?.groups;
  if (bb !== undefined) {
    const repo = parseRepo(bb.repo ?? "");
    return repo === null
      ? null
      : workId.bitbucketPullRequest(repo, Number(bb.num));
  }
  return null;
}

async function removeDismissedFromState(
  paths: Paths,
  fingerprint: string,
  io: Io,
): Promise<number> {
  const locked = await withStateLock(paths.stateLock, () => {
    const previous = readPreviousState(paths.state);
    if (
      previous === null ||
      !previous.interventions.some((item) => item.fingerprint === fingerprint)
    ) {
      return EXIT.ok;
    }
    const publication = publish(paths.state, {
      ...previous,
      interventions: previous.interventions.filter(
        (item) => item.fingerprint !== fingerprint,
      ),
    });
    if (!publication.ok) {
      io.err(`cockpit-tick: ${publication.error}\n`);
      return EXIT.partial;
    }
    return EXIT.ok;
  });
  if (!locked.ok) {
    io.err(`cockpit-tick: ${locked.error}\n`);
    return EXIT.conflict;
  }
  return locked.value;
}

function recordDismissAudit(
  input: Readonly<{
    fingerprint: string;
    paths: Paths;
    repo: Repo;
    workKey: string;
  }>,
  io: Io,
): void {
  appendInterventionAudit(
    {
      environment: io.env,
      now: io.now(),
      stateDirectory: input.paths.stateDirectory,
    },
    {
      event: "intervention_dismissed",
      fingerprint: input.fingerprint,
      repo: input.repo,
      runId: null,
      state: "dismissed",
      terminalId: null,
      workId: parseOptionalWorkId(input.workKey),
    },
  );
}

async function runDismiss(command: DismissCommand, io: Io): Promise<number> {
  const paths = resolvePaths(io.env);
  const outcome = await withLock(paths.lock, LOCK_TIMEOUT_SECONDS, () => {
    const database = openRegistry(paths.registry);
    try {
      return dismissPruneFailure(database, command.fingerprint);
    } finally {
      database.close();
    }
  });
  if (outcome === null) {
    io.err(
      `cockpit-tick: no prune failure matches fingerprint ${command.fingerprint}\n`,
    );
    return EXIT.conflict;
  }
  if (!outcome.alreadyDismissed) {
    recordDismissAudit(
      {
        fingerprint: command.fingerprint,
        paths,
        repo: outcome.row.repo,
        workKey: outcome.row.work_key,
      },
      io,
    );
  }
  const stateCode = await removeDismissedFromState(
    paths,
    command.fingerprint,
    io,
  );
  if (stateCode !== EXIT.ok) {
    return stateCode;
  }
  io.out(
    `${JSON.stringify({
      already_dismissed: outcome.alreadyDismissed,
      dismissed: true,
      fingerprint: command.fingerprint,
      repo: outcome.row.repo,
      v: 1,
    })}\n`,
  );
  return EXIT.ok;
}

export type { DismissCommand };
export { runDismiss };

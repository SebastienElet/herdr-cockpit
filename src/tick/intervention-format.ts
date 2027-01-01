import type { LiveTerminal, TerminalDetails } from "./hc.ts";
import type { StateMyPullRequest, StateReview, StateTicket } from "./types.ts";
import type { Snapshot } from "./collect.ts";
import type { WorkId } from "../contracts.ts";

const MAX_HUMAN_TITLE_LEN = 180;
const MAX_HUMAN_BODY_LEN = 200;
const MAX_KEY_LEN = 48;
const MAX_SUFFIX_LEN = 80;
const MIN_TITLE_BUDGET = 12;
const MIN_DETAIL_BUDGET = 16;
const CONTEXT_WRAPPER_LEN = 4;
const TITLE_KEY_SEP = " · ";
const TITLE_REASON_SEP = " — ";

const GITHUB_ISSUE_RE = /^github:[^/]+\/[^/]+\/issues\/(?<num>[1-9][0-9]*)$/u;
const PULL_REQUEST_RE =
  /^(?:github|bitbucket):[^/]+\/[^/]+\/(?:pull|pull-requests)\/(?<num>[1-9][0-9]*)$/u;
const LINEAR_RE = /^linear:(?<key>[A-Z][A-Z0-9]*-[1-9][0-9]*)$/u;
const ARBITRATE_RE = /^arbitrate:(?<repo>[^/]+\/[^/]+)$/u;

const RUN_REASON_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "Bloqué (blocked)": "Résultat blocked déclaré par l'agent",
  "Fix sans push": "Correctif terminé sans nouveau commit poussé sur la PR",
  "Lancement incertain":
    "Lancement incertain : vérifier si le terminal tourne avant de relancer",
  "Review sans verdict": "Review terminée sans verdict sur le SHA courant",
  "Sans changement (no_change)": "Résultat no_change déclaré par l'agent",
  "Terminal introuvable":
    "Terminal introuvable dans hc ; vérifier l'avancement avant de relancer ou fermer",
  "Terminé sans PR": "Terminal terminé sans PR liée ni fichier résultat",
};

const TERMINAL_STATUS_COPY: Readonly<
  Record<string, Readonly<{ label: string; description: string }>>
> = {
  auth: {
    description: "Terminal en attente d'autorisation ou d'authentification",
    label: "Autorisation requise",
  },
  blocked: {
    description: "Terminal en attente d'une réponse humaine pour continuer",
    label: "Bloqué",
  },
  error: {
    description:
      "Terminal arrêté sur une erreur ; vérifier la sortie avant de reprendre",
    label: "En erreur",
  },
  trust: {
    description: "Terminal en attente de validation de confiance du dossier",
    label: "Confiance requise",
  },
};

interface WorkSummary {
  readonly key: string;
  readonly title: string | null;
}

interface FormattedIntervention {
  readonly title: string;
  readonly body: string;
}

function collapse(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return maxLength <= 1
    ? value.slice(0, maxLength)
    : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function shortKeyFromWorkId(workId: WorkId): string {
  const issueNum = GITHUB_ISSUE_RE.exec(workId)?.groups?.num;
  if (issueNum !== undefined) {
    return `#${issueNum}`;
  }
  const prNum = PULL_REQUEST_RE.exec(workId)?.groups?.num;
  if (prNum !== undefined) {
    return `PR #${prNum}`;
  }
  const linearKey = LINEAR_RE.exec(workId)?.groups?.key;
  if (linearKey !== undefined) {
    return linearKey;
  }
  const arbRepo = ARBITRATE_RE.exec(workId)?.groups?.repo;
  if (arbRepo !== undefined) {
    return `Arbitrage ${arbRepo}`;
  }
  const colon = workId.indexOf(":");
  return colon === -1 ? workId : workId.slice(colon + 1);
}

function buildWorkIndex(
  snapshot: Snapshot,
  projected?: Readonly<{
    tickets?: readonly StateTicket[] | undefined;
    reviews?: readonly StateReview[] | undefined;
    myPullRequests?: readonly StateMyPullRequest[] | undefined;
  }>,
): Map<WorkId, WorkSummary> {
  const index = new Map<WorkId, WorkSummary>();
  const add = (id: WorkId, key: string, title: string): void => {
    index.set(id, index.get(id) ?? { key, title });
  };
  for (const ticket of [
    ...(projected?.tickets ?? []),
    ...snapshot.repos.flatMap((repo) => repo.tickets.items),
  ]) {
    add(ticket.work_id, ticket.key, ticket.title);
  }
  for (const pr of [
    ...(projected?.reviews ?? []),
    ...(projected?.myPullRequests ?? []),
    ...snapshot.repos.flatMap((repo) => repo.reviews.items),
    ...snapshot.repos.flatMap((repo) => repo.myPullRequests?.items ?? []),
  ]) {
    add(pr.work_id, `PR #${pr.number}`, pr.title);
  }
  for (const [id, title] of snapshot.trackedPullRequestTitles ?? []) {
    add(id, shortKeyFromWorkId(id), title);
  }
  return index;
}

function resolveWork(
  workId: WorkId,
  index: ReadonlyMap<WorkId, WorkSummary>,
): WorkSummary {
  return index.get(workId) ?? { key: shortKeyFromWorkId(workId), title: null };
}

function liveTerminalToDetails(terminal: LiveTerminal): TerminalDetails {
  return {
    exitCode: terminal.exit_code ?? null,
    message: null,
    reason: terminal.reason ?? null,
    signal: terminal.signal ?? null,
    state: terminal.state,
    status: terminal.status ?? null,
    title: terminal.title ?? null,
  };
}

function terminationNote(terminal: TerminalDetails): string | null {
  const reason = collapse(terminal.reason ?? "");
  const { exitCode, signal } = terminal;
  if (reason === "killed" && signal !== null && signal !== undefined) {
    return `tué par signal ${signal}`;
  }
  if (exitCode !== null && exitCode !== undefined) {
    return `code de sortie ${exitCode}`;
  }
  if (signal !== null && signal !== undefined) {
    return `signal ${signal}`;
  }
  return reason === "" ? null : `motif ${reason}`;
}

function pickDetailText(
  terminal: TerminalDetails,
  skipTitle: string | null | undefined,
): string {
  const message = collapse(terminal.message ?? "");
  const title = collapse(terminal.title ?? "");
  return message || (title === collapse(skipTitle ?? "") ? "" : title);
}

function formatTerminalContext(
  terminal: TerminalDetails | undefined,
  options: Readonly<{
    includeStatus: boolean;
    skipTitle?: string | null | undefined;
  }>,
): string | null {
  if (terminal === undefined) {
    return null;
  }
  const parts: string[] = [];
  const termination = terminationNote(terminal);
  if (termination !== null) {
    parts.push(termination);
  }
  const status = collapse(terminal.status ?? "");
  if (options.includeStatus && status !== "") {
    parts.push(`statut ${status}`);
  }
  const detail = pickDetailText(terminal, options.skipTitle);
  const meta = parts.join(", ");
  if (meta !== "" && detail !== "") {
    return `${meta} : ${detail}`;
  }
  return detail || meta || null;
}

function formatTitle(
  key: string,
  itemTitle: string | null,
  suffix: string,
): string {
  const cleanKey = truncate(collapse(key), MAX_KEY_LEN);
  const cleanSuffix = truncate(collapse(suffix), MAX_SUFFIX_LEN);
  const cleanItem = itemTitle === null ? "" : collapse(itemTitle);
  const shortForm = `${cleanKey}${TITLE_REASON_SEP}${cleanSuffix}`;
  if (cleanItem === "") {
    return truncate(shortForm, MAX_HUMAN_TITLE_LEN);
  }
  const full = `${cleanKey}${TITLE_KEY_SEP}${cleanItem}${TITLE_REASON_SEP}${cleanSuffix}`;
  if (full.length <= MAX_HUMAN_TITLE_LEN) {
    return full;
  }
  const budget = MAX_HUMAN_TITLE_LEN - shortForm.length - TITLE_KEY_SEP.length;
  if (budget >= MIN_TITLE_BUDGET) {
    return `${cleanKey}${TITLE_KEY_SEP}${truncate(cleanItem, budget)}${TITLE_REASON_SEP}${cleanSuffix}`;
  }
  return truncate(shortForm, MAX_HUMAN_TITLE_LEN);
}

function appendContext(base: string, detail: string | null): string {
  const cleanBase = collapse(base).replace(/\.$/u, "");
  if (detail === null || detail === "") {
    return `${truncate(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
  }
  const full = `${cleanBase} (${detail}).`;
  if (full.length <= MAX_HUMAN_BODY_LEN) {
    return full;
  }
  const budget = MAX_HUMAN_BODY_LEN - cleanBase.length - CONTEXT_WRAPPER_LEN;
  if (budget >= MIN_DETAIL_BUDGET) {
    return `${cleanBase} (${truncate(detail, budget)}).`;
  }
  return `${truncate(cleanBase, MAX_HUMAN_BODY_LEN - 1)}.`;
}

function formatRunIntervention(
  input: Readonly<{
    reason: string;
    work: WorkSummary;
    summary?: string | undefined;
    terminal?: TerminalDetails | undefined;
  }>,
): FormattedIntervention {
  const base =
    RUN_REASON_DESCRIPTIONS[input.reason] ??
    `Action manuelle requise : ${collapse(input.reason)}`;
  const detail =
    collapse(input.summary ?? "") ||
    formatTerminalContext(input.terminal, {
      includeStatus: true,
      skipTitle: input.work.title,
    });
  return {
    body: appendContext(base, detail),
    title: formatTitle(input.work.key, input.work.title, input.reason),
  };
}

function formatTerminalIntervention(
  input: Readonly<{
    terminal: LiveTerminal;
    status: string;
    work: WorkSummary | null;
  }>,
): FormattedIntervention {
  const copy = TERMINAL_STATUS_COPY[input.status] ?? {
    description: `Terminal en état ${input.status} ; intervention humaine requise`,
    label: input.status,
  };
  const fallbackLabel =
    collapse(
      input.terminal.name ?? input.terminal.where ?? input.terminal.address,
    ) || input.terminal.address;
  const title =
    input.work === null
      ? formatTitle(fallbackLabel, null, copy.label)
      : formatTitle(input.work.key, input.work.title, copy.label);
  const detail = formatTerminalContext(liveTerminalToDetails(input.terminal), {
    includeStatus: false,
    skipTitle: input.work?.title ?? fallbackLabel,
  });
  return { body: appendContext(copy.description, detail), title };
}

export type { FormattedIntervention, WorkSummary };
export {
  buildWorkIndex,
  formatRunIntervention,
  formatTerminalIntervention,
  liveTerminalToDetails,
  resolveWork,
};

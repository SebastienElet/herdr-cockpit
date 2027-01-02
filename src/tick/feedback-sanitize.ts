import type { FeedbackMotif, FeedbackTarget } from "./types.ts";
import { MOTIF_LABELS, shortRepoName } from "./feedback-audit.ts";
import { type Repo, type Sha, type WorkId, parseRepo } from "../contracts.ts";

const MAX_TITLE_LENGTH = 300;
const WORK_REPO_RE =
  /^(?:github|bitbucket|arbitrate):(?<repo>[^/]+\/[^/]+)(?:\/(?:issues|pull|pull-requests)\/[1-9][0-9]*)?$/u;
const LOCAL_PATH_RE =
  /(?<![A-Za-z0-9_:/])(?:~\/[^\s"'`,;)\]}]*|\/[A-Za-z0-9._~-][^\s"'`,;)\]}]*)/gu;
const HTTPS_URL_RE = /https?:\/\/[^\s"'`,;)\]}]+/giu;
const TICKET_KEY_RE =
  /(?<![A-Za-z0-9])[A-Z][A-Z0-9]*-[1-9][0-9]*(?![A-Za-z0-9])/gu;
const ISSUE_NUMBER_RE = /(?<![A-Za-z0-9])(?:(?:PR|issue)\s+)?#[1-9][0-9]*\b/giu;
const EMPTY_QUOTES_RE = /''|""|\(\s*\)|\[\s*\]/gu;
const GENERATED_PRUNE_RE = /^prune_failed\b/iu;

interface PublishedFeedbackInput {
  readonly cockpitVersion: string;
  readonly count: number;
  readonly harnessFingerprint: string | null;
  readonly motif: FeedbackMotif | null;
  readonly note: string;
  readonly originPublic: boolean;
  readonly repo: Repo | null;
  readonly runId: string | null;
  readonly sha: Sha | null;
  readonly target: FeedbackTarget;
  readonly targetPublic: boolean;
  readonly targetRepo: Repo;
  readonly title: string;
  readonly url: string | null;
  readonly workId: WorkId | null;
}

interface FeedbackIssuePreview {
  readonly body: string;
  readonly originRedacted: boolean;
  readonly targetPublic: boolean;
  readonly targetRepo: Repo;
  readonly title: string;
}

function ownerOf(repo: string): string {
  const slash = repo.indexOf("/");
  return slash === -1 ? "" : repo.slice(0, slash).toLowerCase();
}

function repoFromWorkId(work: WorkId | null): Repo | null {
  const raw = work === null ? undefined : WORK_REPO_RE.exec(work)?.groups?.repo;
  return raw === undefined ? null : parseRepo(raw);
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

function normalizeLine(text: string): string {
  return text
    .replaceAll(EMPTY_QUOTES_RE, "")
    .replaceAll(/[ \t]+/gu, " ")
    .replaceAll(/\s+(?<punct>[,.;:!?])/gu, "$<punct>")
    .trim();
}

function hasLocalPath(text: string): boolean {
  LOCAL_PATH_RE.lastIndex = 0;
  const matched = LOCAL_PATH_RE.test(text);
  LOCAL_PATH_RE.lastIndex = 0;
  return matched;
}

function stripLocalPaths(text: string): string {
  return text
    .split("\n")
    .map((line) => normalizeLine(line.replaceAll(LOCAL_PATH_RE, "")))
    .join("\n")
    .trim();
}

function shouldRedactOrigin(
  input: PublishedFeedbackInput,
  effectiveOriginRepo: Repo | null,
): boolean {
  const hasOriginContext =
    effectiveOriginRepo !== null || input.workId !== null || input.url !== null;
  if (!input.targetPublic || !hasOriginContext) {
    return false;
  }
  return (
    effectiveOriginRepo === null ||
    !input.originPublic ||
    ownerOf(effectiveOriginRepo) !== ownerOf(input.targetRepo)
  );
}

function collectSensitiveTokens(
  input: PublishedFeedbackInput,
  effectiveOriginRepo: Repo | null,
): readonly string[] {
  const linearKey =
    input.workId !== null && input.workId.startsWith("linear:")
      ? input.workId.slice("linear:".length)
      : null;
  const candidates = [
    effectiveOriginRepo,
    effectiveOriginRepo === null ? null : ownerOf(effectiveOriginRepo),
    effectiveOriginRepo === null ? null : shortRepoName(effectiveOriginRepo),
    input.workId,
    linearKey,
    input.url,
    input.sha,
  ].filter((value): value is string => value !== null && value.length > 0);
  return [...new Set(candidates)].toSorted(
    (left, right) => right.length - left.length,
  );
}

function tokenPattern(token: string): RegExp {
  return new RegExp(
    `(?<![A-Za-z0-9])${escapeRegExp(token)}(?![A-Za-z0-9])`,
    "giu",
  );
}

function containsSensitiveOrigin(
  text: string,
  tokens: readonly string[],
): boolean {
  const matched =
    hasLocalPath(text) ||
    HTTPS_URL_RE.test(text) ||
    TICKET_KEY_RE.test(text) ||
    ISSUE_NUMBER_RE.test(text);
  HTTPS_URL_RE.lastIndex = 0;
  TICKET_KEY_RE.lastIndex = 0;
  ISSUE_NUMBER_RE.lastIndex = 0;
  return matched || tokens.some((token) => tokenPattern(token).test(text));
}

function scrubSensitiveText(text: string, tokens: readonly string[]): string {
  let scrubbed = text
    .replaceAll(LOCAL_PATH_RE, "")
    .replaceAll(HTTPS_URL_RE, "")
    .replaceAll(TICKET_KEY_RE, "")
    .replaceAll(ISSUE_NUMBER_RE, "");
  for (const token of tokens) {
    scrubbed = scrubbed.replaceAll(tokenPattern(token), "");
  }
  return scrubbed
    .split("\n")
    .map((line) => normalizeLine(line))
    .filter((line, _index, lines) => line.length > 0 || lines.length === 1)
    .join("\n")
    .trim();
}

function clampTitle(value: string): string {
  const collapsed = value.replaceAll(/\s+/gu, " ").trim();
  return collapsed.length <= MAX_TITLE_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

function isGeneratedMotifTitle(title: string, motif: FeedbackMotif): boolean {
  return (
    title.trim().toLowerCase().startsWith(MOTIF_LABELS[motif].toLowerCase()) ||
    GENERATED_PRUNE_RE.test(title)
  );
}

interface TitleSanitizeContext {
  readonly effectiveOriginRepo: Repo | null;
  readonly originRedacted: boolean;
  readonly tokens: readonly string[];
}

function sanitizeTitle(
  input: PublishedFeedbackInput,
  ctx: TitleSanitizeContext,
): string {
  const rawTitle = input.title.trim();
  const hadPath = hasLocalPath(rawTitle);
  const pathFree = clampTitle(stripLocalPaths(rawTitle));
  if (ctx.originRedacted) {
    if (input.motif !== null) {
      const needsGeneric =
        pathFree.length === 0 ||
        hadPath ||
        containsSensitiveOrigin(rawTitle, ctx.tokens) ||
        isGeneratedMotifTitle(rawTitle, input.motif);
      return needsGeneric
        ? clampTitle(`${MOTIF_LABELS[input.motif]} (private repository)`)
        : pathFree;
    }
    const scrubbed = clampTitle(scrubSensitiveText(rawTitle, ctx.tokens));
    return scrubbed.length > 0 ? scrubbed : "Feedback (private repository)";
  }
  if (input.motif !== null && (hadPath || pathFree.length === 0)) {
    const suffix =
      ctx.effectiveOriginRepo === null
        ? ""
        : ` (${shortRepoName(ctx.effectiveOriginRepo)})`;
    return clampTitle(`${MOTIF_LABELS[input.motif]}${suffix}`);
  }
  if (pathFree.length > 0) {
    return pathFree;
  }
  return input.motif === null ? "Feedback" : MOTIF_LABELS[input.motif];
}

function sanitizeNote(
  note: string,
  originRedacted: boolean,
  tokens: readonly string[],
): string {
  const trimmed = note.trim();
  if (trimmed.length === 0) {
    return "";
  }
  return originRedacted
    ? scrubSensitiveText(trimmed, tokens)
    : stripLocalPaths(trimmed);
}

function buildBody(
  input: PublishedFeedbackInput,
  originRedacted: boolean,
  sanitizedNote: string,
): string {
  const categoryLine =
    input.motif === null
      ? []
      : [`- **Category:** \`${input.motif}\` (${MOTIF_LABELS[input.motif]})`];
  const originLines = originRedacted
    ? ["- **Origin:** private repository"]
    : [
        ...(input.repo === null ? [] : [`- **Repo:** \`${input.repo}\``]),
        ...(input.workId === null
          ? []
          : [`- **Work ID:** \`${input.workId}\``]),
        ...(input.runId === null ? [] : [`- **Run ID:** \`${input.runId}\``]),
        ...(input.sha === null ? [] : [`- **Commit:** \`${input.sha}\``]),
        ...(input.url === null ? [] : [`- **Link:** ${input.url}`]),
      ];
  const lines = [
    "## Diagnostic context",
    "",
    `- **Cockpit version:** \`${input.cockpitVersion}\``,
    `- **Harness fingerprint:** \`${input.harnessFingerprint ?? "unavailable"}\``,
    `- **Target:** \`${input.target}\``,
    ...categoryLine,
    `- **Occurrences:** \`${String(input.count)}\``,
    ...originLines,
  ];
  return sanitizedNote.length > 0
    ? `${sanitizedNote}\n\n${lines.join("\n")}`
    : lines.join("\n");
}

function formatPublishedFeedback(
  input: PublishedFeedbackInput,
): FeedbackIssuePreview {
  const effectiveOriginRepo = input.repo ?? repoFromWorkId(input.workId);
  const originRedacted = shouldRedactOrigin(input, effectiveOriginRepo);
  const tokens = originRedacted
    ? collectSensitiveTokens(input, effectiveOriginRepo)
    : [];
  const title = sanitizeTitle(input, {
    effectiveOriginRepo,
    originRedacted,
    tokens,
  });
  const note = sanitizeNote(input.note, originRedacted, tokens);
  const body = buildBody(input, originRedacted, note);
  return {
    body,
    originRedacted,
    targetPublic: input.targetPublic,
    targetRepo: input.targetRepo,
    title,
  };
}

function formatFeedbackPreviewText(preview: FeedbackIssuePreview): string {
  const visibility = preview.targetPublic ? "Public" : "Private";
  return `Target: ${preview.targetRepo} (${visibility})\nTitle: ${preview.title}\n\n${preview.body}\n`;
}

export type { FeedbackIssuePreview, PublishedFeedbackInput };
export {
  formatFeedbackPreviewText,
  formatPublishedFeedback,
  ownerOf,
  repoFromWorkId,
  stripLocalPaths,
};

import type { Repo, TriageItem } from "../contracts.ts";
import { parseTimestamp, workId } from "../contracts.ts";
import { z } from "zod";

interface NormalizedTriage {
  readonly items: readonly TriageItem[];
  readonly rejected: number;
}

const MAX_TITLE = 300;
const MAX_AUTHOR = 100;
const MAX_LABELS = 20;
const MAX_LABEL_LENGTH = 100;
const MAX_BODY_EXCERPT = 280;
const GITHUB_ISSUE_URL =
  /^https:\/\/github\.com\/(?<repo>[^/]+\/[^/]+)\/issues\/(?<number>[1-9][0-9]*)$/u;
const BOT_SIGNATURE = /^Ouvert par\s*:\s*(?<bot>.+)$/u;

const actorSchema = z.looseObject({ login: z.string() }).readonly();
const labelSchema = z.looseObject({ name: z.string() }).readonly();

const githubTriageIssueSchema = z.looseObject({
  assignees: z.array(actorSchema).readonly(),
  author: actorSchema.nullish(),
  body: z.string().nullish(),
  createdAt: z.string(),
  labels: z.array(labelSchema).readonly(),
  number: z.int().min(1),
  state: z.string(),
  title: z.string().min(1),
  url: z.string().startsWith("https://"),
});

type RawTriageIssue = Readonly<z.infer<typeof githubTriageIssueSchema>>;

type EntryResult =
  | { readonly kind: "item"; readonly item: TriageItem }
  | { readonly kind: "excluded" }
  | { readonly kind: "rejected" };

function isGithubIssueUrl(href: string, repo: Repo, number: number): boolean {
  const groups = GITHUB_ISSUE_URL.exec(href)?.groups;
  return (
    groups?.repo?.toLowerCase() === repo.toLowerCase() &&
    Number(groups.number) === number
  );
}

function extractBodyAndAuthor(
  rawBody: string | null | undefined,
  fallbackLogin: string,
): Readonly<{ author: string; excerptSource: string }> {
  const lines = (rawBody ?? "").split(/\r?\n/u);
  let last = lines.length - 1;
  while (last >= 0 && (lines[last]?.trim() ?? "") === "") {
    last -= 1;
  }
  const trailingLine = last >= 0 ? (lines[last]?.trim() ?? "") : "";
  const bot = BOT_SIGNATURE.exec(trailingLine)?.groups?.bot?.trim() ?? "";
  if (bot.length > 0) {
    return {
      author: bot.slice(0, MAX_AUTHOR),
      excerptSource: lines.slice(0, last).join("\n"),
    };
  }
  return {
    author: (fallbackLogin.trim() || "ghost").slice(0, MAX_AUTHOR),
    excerptSource: rawBody ?? "",
  };
}

function truncateExcerpt(text: string): string {
  const collapsed = text.replaceAll(/\s+/gu, " ").trim();
  const kept: string[] = [];
  for (const point of collapsed) {
    if (kept.length >= MAX_BODY_EXCERPT) {
      return `${kept
        .slice(0, MAX_BODY_EXCERPT - 1)
        .join("")
        .trimEnd()}…`;
    }
    kept.push(point);
  }
  return collapsed;
}

function normalizeLabels(
  labels: readonly Readonly<{ name: string }>[],
): readonly string[] {
  return labels
    .map((label) => label.name.trim().slice(0, MAX_LABEL_LENGTH))
    .filter((name) => name.length > 0)
    .slice(0, MAX_LABELS);
}

function toTriageItem(issue: RawTriageIssue, repo: Repo): EntryResult {
  const createdAt = parseTimestamp(issue.createdAt);
  if (createdAt === null) {
    return { kind: "rejected" };
  }
  if (
    !isGithubIssueUrl(issue.url, repo, issue.number) ||
    issue.state !== "OPEN" ||
    issue.assignees.length > 0
  ) {
    return { kind: "excluded" };
  }
  const { author, excerptSource } = extractBodyAndAuthor(
    issue.body,
    issue.author?.login ?? "",
  );
  return {
    item: {
      author,
      body_excerpt: truncateExcerpt(excerptSource),
      created_at: createdAt,
      labels: normalizeLabels(issue.labels),
      number: issue.number,
      repo,
      title: issue.title.slice(0, MAX_TITLE),
      url: issue.url,
      work_id: workId.githubIssue(repo, issue.number),
    },
    kind: "item",
  };
}

function normalizeGithubTriage(
  raw: unknown,
  repo: Repo,
): NormalizedTriage | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const items: TriageItem[] = [];
  let rejected = 0;
  for (const entry of raw) {
    const parsed = githubTriageIssueSchema.safeParse(entry);
    if (parsed.success) {
      const mapped = toTriageItem(parsed.data, repo);
      if (mapped.kind === "item") {
        items.push(mapped.item);
      } else if (mapped.kind === "rejected") {
        rejected += 1;
      }
    } else {
      rejected += 1;
    }
  }
  return { items, rejected };
}

export type { NormalizedTriage };
export { isGithubIssueUrl, normalizeGithubTriage };

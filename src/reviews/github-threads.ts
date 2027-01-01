import type { Repo, SourceError } from "../contracts.ts";
import type { Io } from "../tool.ts";
import { runJson } from "./source.ts";
import { z } from "zod";

const THREAD_BATCH_SIZE = 50;
const THREAD_PAGE_SIZE = 100;
const MAX_EXTRA_PAGES = 4;

const threadNodeSchema = z
  .looseObject({ isResolved: z.boolean() })
  .readonly()
  .nullable();
const threadPageSchema = z
  .looseObject({
    nodes: z.array(threadNodeSchema).readonly().nullable(),
    pageInfo: z
      .looseObject({
        endCursor: z.string().nullable().optional(),
        hasNextPage: z.boolean(),
      })
      .readonly(),
  })
  .readonly();
const prThreadEntrySchema = z
  .looseObject({ reviewThreads: threadPageSchema })
  .readonly()
  .nullable();
const graphqlErrorSchema = z.looseObject({ message: z.string() }).readonly();
const batchResponseSchema = z
  .looseObject({
    data: z
      .looseObject({
        repository: z
          .record(z.string(), prThreadEntrySchema)
          .readonly()
          .nullable(),
      })
      .readonly()
      .nullable()
      .optional(),
    errors: z.array(graphqlErrorSchema).readonly().optional(),
  })
  .readonly();
const singlePageResponseSchema = z
  .looseObject({
    data: z
      .looseObject({
        repository: z
          .looseObject({ pullRequest: prThreadEntrySchema })
          .readonly()
          .nullable(),
      })
      .readonly()
      .nullable()
      .optional(),
    errors: z.array(graphqlErrorSchema).readonly().optional(),
  })
  .readonly();

type ThreadPage = z.infer<typeof threadPageSchema>;
type ThreadTarget = Readonly<{
  io: Io;
  owner: string;
  name: string;
  source: string;
}>;
type ThreadsResult = Readonly<{
  counts: ReadonlyMap<number, number>;
  errors: readonly SourceError[];
}>;
type BatchMap = Readonly<Record<string, z.infer<typeof prThreadEntrySchema>>>;

const NEXT_PAGE_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:${THREAD_PAGE_SIZE},after:$after){nodes{isResolved} pageInfo{hasNextPage endCursor}}}}}`;

function countUnresolved(page: ThreadPage): number {
  return (page.nodes ?? []).filter((node) => node !== null && !node.isResolved)
    .length;
}

function buildBatchQuery(numbers: readonly number[]): string {
  const selections = numbers
    .map(
      (number) =>
        `pr_${number}:pullRequest(number:${number}){reviewThreads(first:${THREAD_PAGE_SIZE}){nodes{isResolved} pageInfo{hasNextPage endCursor}}}`,
    )
    .join(" ");
  return `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${selections}}}`;
}

function graphqlError(
  source: string,
  errors: readonly Readonly<{ message: string }>[] | undefined,
  fallback: string,
): SourceError {
  const message = errors?.[0]?.message ?? fallback;
  return { code: "source", message: `gh api graphql: ${message}`, source };
}

async function fetchSingleThreadPage(
  target: ThreadTarget,
  number: number,
  cursor: string,
): Promise<
  | { readonly ok: true; readonly page: ThreadPage }
  | { readonly ok: false; readonly error: SourceError }
> {
  const fetched = await runJson(target.io, target.source, [
    "gh",
    "api",
    "graphql",
    "-f",
    `owner=${target.owner}`,
    "-f",
    `name=${target.name}`,
    "-F",
    `number=${number}`,
    "-f",
    `after=${cursor}`,
    "-f",
    `query=${NEXT_PAGE_QUERY}`,
  ]);
  if (!fetched.ok) {
    return { error: fetched.error, ok: false };
  }
  const parsed = singlePageResponseSchema.safeParse(fetched.value);
  const page = parsed.data?.data?.repository?.pullRequest?.reviewThreads;
  if (!parsed.success || page === undefined) {
    return {
      error: graphqlError(
        target.source,
        parsed.data?.errors,
        `unexpected reviewThreads page for PR #${number}`,
      ),
      ok: false,
    };
  }
  return { ok: true, page };
}

async function fetchRemainingPages(
  target: ThreadTarget,
  number: number,
  pageInfo: ThreadPage["pageInfo"],
): Promise<{ readonly added: number; readonly error: SourceError | null }> {
  let cursor = pageInfo.endCursor ?? null;
  let added = 0;
  for (let page = 0; page < MAX_EXTRA_PAGES; page += 1) {
    if (cursor === null || cursor === "") {
      return {
        added,
        error: {
          code: "partial",
          message: `PR #${number} reviewThreads missing pagination cursor`,
          source: target.source,
        },
      };
    }
    const next = await fetchSingleThreadPage(target, number, cursor);
    if (!next.ok) {
      return { added, error: next.error };
    }
    added += countUnresolved(next.page);
    if (!next.page.pageInfo.hasNextPage) {
      return { added, error: null };
    }
    cursor = next.page.pageInfo.endCursor ?? null;
  }
  return {
    added,
    error: {
      code: "partial",
      message: `PR #${number} reviewThreads truncated`,
      source: target.source,
    },
  };
}

async function processBatchEntries(
  target: ThreadTarget,
  numbers: readonly number[],
  repository: BatchMap,
): Promise<ThreadsResult> {
  const counts = new Map<number, number>();
  const errors: SourceError[] = [];
  for (const number of numbers) {
    const entry = repository[`pr_${number}`];
    if (entry === undefined || entry === null) {
      errors.push({
        code: "schema",
        message: `gh api graphql: missing reviewThreads for PR #${number}`,
        source: target.source,
      });
    } else {
      let total = countUnresolved(entry.reviewThreads);
      if (entry.reviewThreads.pageInfo.hasNextPage) {
        const extra = await fetchRemainingPages(
          target,
          number,
          entry.reviewThreads.pageInfo,
        );
        total += extra.added;
        if (extra.error !== null) {
          errors.push(extra.error);
        }
      }
      counts.set(number, total);
    }
  }
  return { counts, errors };
}

async function fetchBatch(
  target: ThreadTarget,
  numbers: readonly number[],
): Promise<ThreadsResult> {
  const fetched = await runJson(target.io, target.source, [
    "gh",
    "api",
    "graphql",
    "-f",
    `owner=${target.owner}`,
    "-f",
    `name=${target.name}`,
    "-f",
    `query=${buildBatchQuery(numbers)}`,
  ]);
  if (!fetched.ok) {
    return { counts: new Map(), errors: [fetched.error] };
  }
  const parsed = batchResponseSchema.safeParse(fetched.value);
  const repository = parsed.data?.data?.repository;
  if (!parsed.success || repository === undefined || repository === null) {
    return {
      counts: new Map(),
      errors: [
        graphqlError(
          target.source,
          parsed.data?.errors,
          "unexpected reviewThreads response",
        ),
      ],
    };
  }
  const result = await processBatchEntries(target, numbers, repository);
  const errors = [...result.errors];
  if (parsed.data?.errors !== undefined && parsed.data.errors.length > 0) {
    errors.push(
      graphqlError(target.source, parsed.data.errors, "partial GraphQL error"),
    );
  }
  return { counts: result.counts, errors };
}

async function fetchUnresolvedThreads(
  repo: Repo,
  numbers: readonly number[],
  io: Io,
): Promise<ThreadsResult> {
  const unique = [...new Set(numbers)];
  if (unique.length === 0) {
    return { counts: new Map(), errors: [] };
  }
  const [owner = "", name = ""] = repo.split("/");
  const target: ThreadTarget = { io, name, owner, source: `forge:${repo}` };
  const counts = new Map<number, number>();
  const errors: SourceError[] = [];
  for (let offset = 0; offset < unique.length; offset += THREAD_BATCH_SIZE) {
    const chunk = unique.slice(offset, offset + THREAD_BATCH_SIZE);
    const batch = await fetchBatch(target, chunk);
    for (const [number, count] of batch.counts) {
      counts.set(number, count);
    }
    errors.push(...batch.errors);
  }
  return { counts, errors };
}

export type { ThreadsResult };
export { fetchUnresolvedThreads };

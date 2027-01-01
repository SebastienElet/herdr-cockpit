import {
  EXIT,
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import type {
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  Timestamp,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import { captureIo, gitOnlyRunTool } from "../support.ts";
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import type { Sources } from "../../src/tick/types.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { runTool as realRunTool } from "../../src/process.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const REPO: Repo = parseRepo("acme/webapp") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("shaA");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T22:05:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:10:00.000Z") ?? fail("ts3");

interface Fixture {
  readonly base: string;
  readonly configPath: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly repoPath: string;
  readonly stateDir: string;
}

interface PreviewOutput {
  readonly branch: string;
  readonly entry_skill: string | null;
  readonly kind: string;
  readonly previous_merged_pr: {
    readonly number: number;
    readonly url: string;
  } | null;
  readonly prompt: string;
  readonly repo: string;
  readonly source_path: string;
  readonly v: number;
  readonly work_id: string;
}

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const res = await realRunTool(["git", ...args], {
    cwd,
    timeoutMs: 10_000,
  });
  if (res.kind !== "ok") {
    throw new Error(`git failed: ${JSON.stringify(res)}`);
  }
  return res.stdout.trim();
}

async function initGitRepo(base: string): Promise<string> {
  const originDir = join(base, "origin.git");
  const seedDir = join(base, "seed");
  const repoDir = join(base, "webapp");
  mkdirSync(originDir, { recursive: true });
  mkdirSync(seedDir, { recursive: true });
  await runGit(originDir, ["init", "--bare", "-b", "main"]);
  await runGit(seedDir, ["init", "-b", "main"]);
  await runGit(seedDir, ["config", "user.email", "probe@example.test"]);
  await runGit(seedDir, ["config", "user.name", "Probe"]);
  writeFileSync(join(seedDir, "README.md"), "hi\n");
  await runGit(seedDir, ["add", "README.md"]);
  await runGit(seedDir, ["commit", "-m", "init"]);
  await runGit(seedDir, ["remote", "add", "origin", originDir]);
  await runGit(seedDir, ["push", "-u", "origin", "main"]);
  await runGit(base, ["clone", originDir, repoDir]);
  await runGit(repoDir, ["config", "user.email", "probe@example.test"]);
  await runGit(repoDir, ["config", "user.name", "Probe"]);
  return realpathSync(repoDir);
}

async function setupFixture(promptsToml = ""): Promise<Fixture> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "preview-prompt-")));
  const repoPath = await initGitRepo(base);
  const configDir = join(base, "config", "herdr-cockpit");
  const stateDir = join(base, "state", "herdr-cockpit");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const configPath = join(configDir, "config.toml");
  const promptsSection =
    promptsToml.trim() === ""
      ? ""
      : `\n[repos."${REPO}".prompts]\n${promptsToml.trim()}\n`;
  writeFileSync(
    configPath,
    `paused = false
max_active = 3

[repos."${REPO}"]
checkout = "${repoPath}"
forge = "github"
tracker = "github"
public = false
trusted = true
max_active = 2
${promptsSection}`,
  );
  return {
    base,
    configPath,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "config"),
      XDG_STATE_HOME: join(base, "state"),
    },
    repoPath,
    stateDir,
  };
}

function makeTicket(): TicketItem {
  return {
    blocked_by: [],
    key: "#42",
    priority: "P1",
    repo: REPO,
    state: "ready",
    title: "Show final prompt in preview",
    tracker: "github",
    updated_at: TS_2,
    url: `https://github.com/${REPO}/issues/42`,
    work_id: workId.githubIssue(REPO, 42),
  };
}

function makePr(
  number: number,
  state: "open" | "merged" | "closed",
): PullRequestItem {
  return {
    author: "sebastien",
    base_ref: "main",
    ci: "fail",
    codex_review: "findings",
    codex_unresolved_threads: 1,
    forge: "github",
    head_ref: `feat-pr-${number}`,
    head_sha: SHA_A,
    is_draft: false,
    mergeable: "conflicting",
    my_review: null,
    number,
    repo: REPO,
    review_decision: "changes-needed",
    state,
    title: `PR #${number} title`,
    unresolved_threads: 2,
    updated_at: TS_2,
    url: `https://github.com/${REPO}/pull/${number}`,
    work_id: workId.githubPullRequest(REPO, number),
  };
}

function makeSources(ticket: TicketItem, pr: PullRequestItem): Sources {
  return {
    getPullRequest: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [pr],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listReviews: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [pr],
        observed_at: TS_2,
        source: `forge:${REPO}`,
        v: 1,
      }),
    listTickets: () =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [ticket],
        observed_at: TS_2,
        source: `tracker:${REPO}`,
        v: 1,
      }),
  };
}

function makeLaunchToolSpy(onPrompt: (prompt: string) => void): RunTool {
  return (argv, options): Promise<ToolResult> => {
    const [bin, sub] = argv;
    if (bin === "hc" && sub === "ls") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: '{"terminals":[]}',
      });
    }
    if (bin === "hc" && sub === "run") {
      onPrompt(argv.at(-1) ?? "");
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({
          address: "t42",
          first_message: { sent: true },
        }),
      });
    }
    if (bin === "herdr-app") {
      return Promise.resolve({
        kind: "missing",
        message: "herdr-app disabled in test",
      });
    }
    return gitOnlyRunTool(argv, options);
  };
}

function normalizeRunIds(text: string): string {
  return text.replaceAll(/20\d{6}T\d{6}Z-[0-9a-f]{6}/gu, "<run_id>");
}

function seedMergedPrHistory(
  fixture: Fixture,
  ticketWorkId: ReturnType<typeof workId.githubIssue>,
  pr: PullRequestItem,
): void {
  const priorRunId = "20261231T210000Z-aa0011";
  const db = openRegistry(fixture.dbPath);
  try {
    reserveRun(db, {
      kind: "ticket",
      now: TS_1,
      repo: REPO,
      runId: priorRunId,
      sha: null,
      workId: ticketWorkId,
    });
    updateRun(db, {
      now: TS_2,
      runId: priorRunId,
      state: "closed",
      terminalId: null,
    });
  } finally {
    db.close();
  }
  mkdirSync(join(fixture.stateDir, "runs"), { recursive: true });
  writeFileSync(
    join(fixture.stateDir, "runs", `${priorRunId}.json`),
    JSON.stringify({
      branch: "issue-42",
      finished_at: TS_2,
      head_sha: SHA_A,
      kind: "ticket",
      outcome: "pr_opened",
      pr: { number: pr.number, url: pr.url },
      repo: REPO,
      run_id: priorRunId,
      summary: "First pass merged",
      v: 1,
      work_id: ticketWorkId,
    }),
  );
}

async function captureLaunchedPrompt(
  fixture: Fixture,
  sources: Sources,
  args: readonly string[],
): Promise<string> {
  const sentPrompts: string[] = [];
  const launchIo = captureIo({
    env: fixture.env,
    now: () => new Date(TS_3),
    runTool: makeLaunchToolSpy((prompt) => {
      sentPrompts.push(prompt);
    }),
  });
  const code = await tick(sources)(args, launchIo);
  expect(code).toBe(EXIT.ok);
  expect(sentPrompts).toHaveLength(1);
  return normalizeRunIds(sentPrompts[0] ?? "");
}

describe("cockpit-tick preview-prompt", () => {
  test("renders repo-specific override and append identically to cockpit-tick launch without touching hc or worktrees", async () => {
    const tempPromptDir = mkdtempSync(join(tmpdir(), "custom-prompts-"));
    const overridePath = join(tempPromptDir, "repo-ticket.md");
    const appendPath = join(tempPromptDir, "repo-ticket-append.md");
    writeFileSync(
      overridePath,
      "Custom ticket {{ticket.key}} on {{branch}} for {{repo}} ({{ticket.title}}). Write to {{result_path}}.",
    );
    writeFileSync(appendPath, "Repo extra rule: always run bun run mod:check.");
    const fixture = await setupFixture(
      `entry_skill = "/implement"\nticket = "${overridePath}"\nticket_append = "${appendPath}"`,
    );
    const ticket = makeTicket();
    const sources = makeSources(ticket, makePr(10, "open"));
    const toolCalls: string[][] = [];
    const previewIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: (argv) => {
        toolCalls.push([...argv]);
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
      },
    });

    const previewCode = await tick(sources)(
      ["preview-prompt", "--kind", "ticket", "--id", ticket.work_id],
      previewIo,
    );
    expect(previewCode).toBe(EXIT.ok);
    expect(toolCalls).toEqual([]);
    expect(existsSync(fixture.dbPath)).toBe(false);

    const preview = JSON.parse(previewIo.stdout()) as PreviewOutput;
    expect(preview).toMatchObject({
      branch: "issue-42",
      entry_skill: "/implement",
      kind: "ticket",
      previous_merged_pr: null,
      repo: REPO,
      source_path: overridePath,
      v: 1,
      work_id: ticket.work_id,
    });
    expect(preview.prompt).toContain("Custom ticket #42 on issue-42");
    expect(preview.prompt).toContain(
      "Repo extra rule: always run bun run mod:check.",
    );

    const launched = await captureLaunchedPrompt(fixture, sources, [
      "launch",
      "--kind",
      "ticket",
      "--id",
      ticket.work_id,
    ]);
    expect(launched).toBe(preview.prompt);
  });

  test("includes previous merged PR context and attempt-2 branch for a reopened ticket", async () => {
    const fixture = await setupFixture(
      'ticket_append = "Keep commits atomic."',
    );
    const ticket = makeTicket();
    const mergedPr = makePr(102, "merged");
    const sources = makeSources(ticket, mergedPr);
    seedMergedPrHistory(fixture, ticket.work_id, mergedPr);

    const previewIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
    });
    const previewCode = await tick(sources)(
      ["preview-prompt", "--kind", "ticket", "--id", ticket.work_id],
      previewIo,
    );
    expect(previewCode).toBe(EXIT.ok);
    const preview = JSON.parse(previewIo.stdout()) as PreviewOutput;
    expect(preview.branch).toBe("issue-42-2");
    expect(preview.previous_merged_pr).toEqual({
      number: 102,
      url: mergedPr.url,
    });
    expect(preview.prompt).toContain("on branch issue-42-2");
    expect(preview.prompt).toContain("Keep commits atomic.");
    expect(preview.prompt).toContain(
      `Previous merged pull request: #102 (${mergedPr.url}).`,
    );

    const launched = await captureLaunchedPrompt(fixture, sources, [
      "launch",
      "--kind",
      "ticket",
      "--id",
      ticket.work_id,
    ]);
    expect(launched).toBe(preview.prompt);
  });

  test("renders review and fix prompts with all PR variables and repo appends", async () => {
    const fixture = await setupFixture(
      'review_append = "Check security invariants."\nfix_append = "Re-run bun run typecheck before pushing."',
    );
    const openPr = makePr(19, "open");
    const sources = makeSources(makeTicket(), openPr);

    const reviewIo = captureIo({ env: fixture.env, now: () => new Date(TS_3) });
    expect(
      await tick(sources)(
        ["preview-prompt", "--kind", "review", "--id", openPr.work_id],
        reviewIo,
      ),
    ).toBe(EXIT.ok);
    const reviewJson = JSON.parse(reviewIo.stdout()) as PreviewOutput;
    expect(reviewJson.prompt).toContain(`Review pull request #19 in ${REPO}`);
    expect(reviewJson.prompt).toContain("Check security invariants.");

    const fixIo = captureIo({ env: fixture.env, now: () => new Date(TS_3) });
    expect(
      await tick(sources)(
        ["preview-prompt", "--kind", "fix", "--id", openPr.work_id],
        fixIo,
      ),
    ).toBe(EXIT.ok);
    const fixJson = JSON.parse(fixIo.stdout()) as PreviewOutput;
    expect(fixJson.prompt).toContain("base `main`");
    expect(fixJson.prompt).toContain("merge conflict with main");
    expect(fixJson.prompt).toContain("1 unresolved Codex review finding");
    expect(fixJson.prompt).toContain("Unresolved threads: 2");
    expect(fixJson.prompt).toContain(
      "Re-run bun run typecheck before pushing.",
    );
  });

  test("returns explicit error codes for bad usage, unreadable prompt override, and forge failure", async () => {
    const fixture = await setupFixture('ticket = "/nonexistent/custom.md"');
    const ticket = makeTicket();
    const pr = makePr(5, "open");
    const sources = makeSources(ticket, pr);

    const badUsage = captureIo({ env: fixture.env });
    expect(
      await tick(sources)(["preview-prompt", "--kind", "nope"], badUsage),
    ).toBe(EXIT.usage);

    const missingOverride = captureIo({ env: fixture.env });
    expect(
      await tick(sources)(
        ["preview-prompt", "--kind", "ticket", "--id", ticket.work_id],
        missingOverride,
      ),
    ).toBe(EXIT.usage);
    expect(missingOverride.stderr()).toContain("prompt override unreadable");

    const brokenFixture = await setupFixture();
    const failingSources: Sources = {
      ...sources,
      getPullRequest: () =>
        Promise.resolve({
          complete: false,
          errors: [
            {
              code: "source",
              message: "gh unavailable",
              source: `forge:${REPO}`,
            },
          ],
          items: [],
          observed_at: TS_2,
          source: `forge:${REPO}`,
          v: 1,
        }),
    };
    const sourceErr = captureIo({ env: brokenFixture.env });
    expect(
      await tick(failingSources)(
        ["preview-prompt", "--kind", "fix", "--id", pr.work_id],
        sourceErr,
      ),
    ).toBe(EXIT.source);
    expect(sourceErr.stderr()).toContain("gh unavailable");
  });
});

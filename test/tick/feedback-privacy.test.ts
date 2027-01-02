import {
  EXIT,
  type Repo,
  type Sha,
  type Timestamp,
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { reserveRun, updateRun } from "../../src/tick/run-store.ts";
import type { Sources } from "../../src/tick/types.ts";
import { autoFeedback } from "../../src/tick/auto-feedback.ts";
import { captureIo } from "../support.ts";
import { main as configMain } from "../../src/overrides/main.ts";
import { join } from "node:path";
import { openRegistry } from "../../src/registry.ts";
import { recordPruneFailure } from "../../src/wt/prune-store.ts";
import { tick } from "../../src/tick/main.ts";
import { tmpdir } from "node:os";

const fail = (message: string): never => {
  throw new Error(message);
};

const PRIVATE_REPO: Repo = parseRepo("acme/private-app") ?? fail("repo");
const OWN_PRIVATE_REPO: Repo =
  parseRepo("SebastienElet/private-tool") ?? fail("repo");
const FOREIGN_PUBLIC_REPO: Repo =
  parseRepo("other-org/public-oss") ?? fail("repo");
const OWN_PUBLIC_REPO: Repo =
  parseRepo("SebastienElet/dotfiles") ?? fail("repo");
const COCKPIT_REPO: Repo =
  parseRepo("SebastienElet/herdr-cockpit") ?? fail("repo");
const PRIVATE_HARNESS: Repo = parseRepo("acme/private-harness") ?? fail("repo");
const SHA_A: Sha =
  parseSha("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") ?? fail("sha");
const TS_1: Timestamp =
  parseTimestamp("2026-12-31T20:00:00.000Z") ?? fail("ts1");
const TS_2: Timestamp =
  parseTimestamp("2026-12-31T21:00:00.000Z") ?? fail("ts2");
const TS_3: Timestamp =
  parseTimestamp("2026-12-31T22:00:00.000Z") ?? fail("ts3");

const LOCAL_PATH_RE = /(?<![A-Za-z0-9_:/])(?:~\/|\/[A-Za-z0-9._~-])/u;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

interface PrivacyFixture {
  readonly base: string;
  readonly dbPath: string;
  readonly env: Readonly<Record<string, string>>;
  readonly stateDir: string;
}

function makeFixture(
  options: Readonly<{
    cockpitRepo?: string | undefined;
    harnessRepo?: string | undefined;
    repos?: readonly Readonly<{
      forge?: "github" | "bitbucket" | undefined;
      public: boolean;
      repo: Repo;
    }>[];
  }> = {},
): PrivacyFixture {
  const base = mkdtempSync(join(tmpdir(), "herdr-fb-privacy-"));
  tempDirs.push(base);
  const cfgDir = join(base, "cfg", "herdr-cockpit");
  mkdirSync(cfgDir, { recursive: true });
  const feedbackLines: string[] = [];
  if (options.cockpitRepo !== undefined || options.harnessRepo !== undefined) {
    feedbackLines.push("[feedback]");
    if (options.cockpitRepo !== undefined) {
      feedbackLines.push(`cockpit_repo = "${options.cockpitRepo}"`);
    }
    if (options.harnessRepo !== undefined) {
      feedbackLines.push(`harness_repo = "${options.harnessRepo}"`);
    }
  }
  const repos = options.repos ?? [
    { public: false, repo: PRIVATE_REPO },
    { public: false, repo: OWN_PRIVATE_REPO },
    { public: true, repo: FOREIGN_PUBLIC_REPO },
    { public: true, repo: OWN_PUBLIC_REPO },
    { public: true, repo: COCKPIT_REPO },
    { public: false, repo: PRIVATE_HARNESS },
  ];
  const repoBlocks = repos
    .map(
      (entry) => `[repos."${entry.repo}"]
checkout = "${base}"
forge = "${entry.forge ?? "github"}"
tracker = "github"
public = ${String(entry.public)}
trusted = true`,
    )
    .join("\n\n");
  writeFileSync(
    join(cfgDir, "config.toml"),
    `${feedbackLines.join("\n")}\n\n${repoBlocks}\n`,
  );
  const stateDir = join(base, "state", "herdr-cockpit");
  return {
    base,
    dbPath: join(stateDir, "registry.sqlite"),
    env: {
      HOME: base,
      XDG_CONFIG_HOME: join(base, "cfg"),
      XDG_STATE_HOME: join(base, "state"),
    },
    stateDir,
  };
}

function emptySources(): Sources {
  return {
    getPullRequest: (target) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `forge:${target.repo}`,
        v: 1,
      }),
    listMyPullRequests: (repo) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `forge:${repo}`,
        v: 1,
      }),
    listReviews: (repo) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `forge:${repo}`,
        v: 1,
      }),
    listTickets: (repo) =>
      Promise.resolve({
        complete: true,
        errors: [],
        items: [],
        observed_at: TS_3,
        source: `tracker:${repo}`,
        v: 1,
      }),
  };
}

function ghCaptureTool(
  onGh?: (argv: readonly string[]) => void,
  issueUrl = "https://github.com/SebastienElet/dotfiles/issues/999",
): RunTool {
  return (argv): Promise<ToolResult> => {
    if (argv[0] === "hc") {
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: JSON.stringify({ terminals: [] }),
      });
    }
    if (argv[0] === "gh") {
      onGh?.([...argv]);
      return Promise.resolve({
        kind: "ok",
        stderr: "",
        stdout: `${issueUrl}\n`,
      });
    }
    return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
  };
}

function publishedTitleAndBody(args: readonly string[]): Readonly<{
  body: string;
  title: string;
}> {
  const titleIdx = args.indexOf("--title");
  const bodyIdx = args.indexOf("--body");
  return {
    body: bodyIdx === -1 ? "" : (args[bodyIdx + 1] ?? ""),
    title: titleIdx === -1 ? "" : (args[titleIdx + 1] ?? ""),
  };
}

describe("feedback confidentiality and CLI confirmation (#125)", () => {
  test("redacts private repo acme/private-app and ticket ABC-12 in both title and body toward a public target", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });
    const ghCalls: (readonly string[])[] = [];
    const io = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: ghCaptureTool((argv) => {
        ghCalls.push(argv);
      }),
    });

    const code = await tick(emptySources())(
      [
        "feedback",
        "create",
        "--target",
        "harness",
        "--yes",
        "--title",
        "Post-PR fix cycle on ABC-12 (private-app)",
        "--repo",
        PRIVATE_REPO,
        "--motif",
        "post_pr_fix_cycle",
        "--reason",
        "3 post-PR fix cycle(s) on ABC-12 in /Users/dev/acme/private-app",
        "--run-id",
        "fixrun1234",
        "--work-id",
        "linear:ABC-12",
        "--sha",
        SHA_A,
        "--url",
        "https://linear.app/acme/issue/ABC-12",
        "--count",
        "3",
      ],
      io,
    );
    expect(code).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(1);
    const { body, title } = publishedTitleAndBody(ghCalls[0] ?? []);
    const combined = `${title}\n${body}`.toLowerCase();
    expect([
      combined.includes("acme"),
      combined.includes("private-app"),
      combined.includes("abc-12"),
      combined.includes(SHA_A),
      combined.includes("linear.app"),
      LOCAL_PATH_RE.test(title),
      LOCAL_PATH_RE.test(body),
    ]).toEqual([false, false, false, false, false, false, false]);
    expect(body).toContain("post_pr_fix_cycle");
    expect(body).toContain("`3`");
    expect(body).toContain("private repository");
  });

  test("redacts same-owner private repo and foreign public repo on public target, while allowing same-owner public repo without raw reasons", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });

    const ownPrivateCalls: (readonly string[])[] = [];
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--title",
          "Lost terminal (private-tool)",
          "--repo",
          OWN_PRIVATE_REPO,
          "--motif",
          "terminal_not_found",
          "--work-id",
          workId.githubIssue(OWN_PRIVATE_REPO, 7),
          "--reason",
          "raw stderr from /Users/me/private-tool",
        ],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: ghCaptureTool((argv) => {
            ownPrivateCalls.push(argv);
          }, "https://github.com/SebastienElet/herdr-cockpit/issues/1"),
        }),
      ),
    ).toBe(EXIT.ok);
    const ownPrivate = publishedTitleAndBody(ownPrivateCalls[0] ?? []);
    expect(
      `${ownPrivate.title}\n${ownPrivate.body}`.toLowerCase(),
    ).not.toContain("private-tool");
    expect(ownPrivate.body).not.toContain("#7");
    expect(ownPrivate.body).not.toContain("raw stderr");

    const foreignCalls: (readonly string[])[] = [];
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--title",
          "Lost terminal (public-oss)",
          "--repo",
          FOREIGN_PUBLIC_REPO,
          "--motif",
          "terminal_not_found",
          "--work-id",
          workId.githubIssue(FOREIGN_PUBLIC_REPO, 19),
        ],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: ghCaptureTool((argv) => {
            foreignCalls.push(argv);
          }, "https://github.com/SebastienElet/herdr-cockpit/issues/2"),
        }),
      ),
    ).toBe(EXIT.ok);
    const foreign = publishedTitleAndBody(foreignCalls[0] ?? []);
    expect(`${foreign.title}\n${foreign.body}`.toLowerCase()).not.toContain(
      "other-org",
    );
    expect(`${foreign.title}\n${foreign.body}`.toLowerCase()).not.toContain(
      "public-oss",
    );

    const sameOwnerPublicCalls: (readonly string[])[] = [];
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--title",
          "Post-PR fix cycle on #1131 (dotfiles)",
          "--repo",
          OWN_PUBLIC_REPO,
          "--motif",
          "post_pr_fix_cycle",
          "--work-id",
          workId.githubPullRequest(OWN_PUBLIC_REPO, 1131),
          "--sha",
          SHA_A,
          "--url",
          "https://github.com/SebastienElet/dotfiles/pull/1131",
          "--reason",
          "fatal: raw error detail must remain local",
          "--count",
          "2",
        ],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: ghCaptureTool((argv) => {
            sameOwnerPublicCalls.push(argv);
          }, "https://github.com/SebastienElet/herdr-cockpit/issues/3"),
        }),
      ),
    ).toBe(EXIT.ok);
    const sameOwner = publishedTitleAndBody(sameOwnerPublicCalls[0] ?? []);
    expect(sameOwner.body).toContain(OWN_PUBLIC_REPO);
    expect(sameOwner.body).toContain("github:SebastienElet/dotfiles/pull/1131");
    expect(sameOwner.body).toContain(SHA_A);
    expect(sameOwner.body).not.toContain("raw error detail");
  });

  test("worktree prune failure issue never contains any path starting with / or ~ (even toward a private target)", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: PRIVATE_HARNESS,
    });
    const wtPath = join(fixture.base, "worktrees", "private-app", "ABC-12");
    mkdirSync(wtPath, { recursive: true });
    const db = openRegistry(fixture.dbPath);
    try {
      recordPruneFailure(db, {
        canonicalPath: wtPath,
        failedAt: TS_2,
        reason: `fatal: '${wtPath}' and '~/Code/private-app' contain untracked files`,
        repo: PRIVATE_REPO,
        workKey: workId.linear("ABC-12") ?? fail("work"),
      });
    } finally {
      db.close();
    }

    const tickIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: (argv) => {
        if (argv[0] === "git") {
          return Promise.resolve({
            kind: "ok",
            stderr: "",
            stdout: `worktree ${wtPath}\n`,
          });
        }
        return ghCaptureTool()(argv, { timeoutMs: 5000 });
      },
    });
    expect(await tick(emptySources())(["once", "--read-only"], tickIo)).toBe(
      EXIT.ok,
    );

    const ghCalls: (readonly string[])[] = [];
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "cockpit",
          "--yes",
          "--title",
          `prune_failed on ${wtPath} and ~/.herdr/wt (v0.4.0)`,
          "--note",
          `Check ${wtPath} or ~/.config/herdr-cockpit/config.toml`,
          "--repo",
          PRIVATE_REPO,
          "--motif",
          "prune_failed",
          "--reason",
          `fatal: '${wtPath}' contains modified or untracked files`,
          "--work-id",
          "linear:ABC-12",
        ],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: ghCaptureTool((argv) => {
            ghCalls.push(argv);
          }, "https://github.com/SebastienElet/herdr-cockpit/issues/10"),
        }),
      ),
    ).toBe(EXIT.ok);

    const published = publishedTitleAndBody(ghCalls[0] ?? []);
    expect(LOCAL_PATH_RE.test(published.title)).toBe(false);
    expect(LOCAL_PATH_RE.test(published.body)).toBe(false);
    expect(`${published.title}\n${published.body}`.toLowerCase()).not.toContain(
      "acme",
    );
    expect(`${published.title}\n${published.body}`.toLowerCase()).not.toContain(
      "abc-12",
    );
    expect(published.body).not.toContain("fatal:");
  });

  test("auto mode enforces the same confidentiality rules for private repo and ticket ABC-12", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });
    const linearWork = workId.linear("ABC-12") ?? fail("work");
    const db = openRegistry(fixture.dbPath);
    try {
      for (const [runId, now, term] of [
        ["privfix001", TS_1, "tp1"],
        ["privfix002", TS_2, "tp2"],
      ] as const) {
        reserveRun(db, {
          kind: "fix",
          now,
          repo: PRIVATE_REPO,
          runId,
          sha: SHA_A,
          workId: linearWork,
        });
        updateRun(db, { now, runId, state: "closed", terminalId: term });
      }
    } finally {
      db.close();
    }

    const ghCalls: (readonly string[])[] = [];
    const recordGh = ghCaptureTool((argv) => {
      ghCalls.push(argv);
    });
    expect(
      await tick(emptySources())(
        ["once", "--read-only"],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: recordGh,
        }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await configMain(
        ["set", "feedback.mode", '"auto"'],
        captureIo({ env: fixture.env, now: () => new Date(TS_3) }),
      ),
    ).toBe(EXIT.ok);
    expect(
      await configMain(
        ["set", "paused", "false"],
        captureIo({ env: fixture.env, now: () => new Date(TS_3) }),
      ),
    ).toBe(EXIT.ok);

    expect(
      await autoFeedback(
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: recordGh,
        }),
      ),
    ).toBe(1);
    expect(ghCalls).toHaveLength(1);
    const { body, title } = publishedTitleAndBody(ghCalls[0] ?? []);
    const combined = `${title}\n${body}`.toLowerCase();
    expect([
      combined.includes("acme"),
      combined.includes("private-app"),
      combined.includes("abc-12"),
    ]).toEqual([false, false, false]);
    expect(body).toContain("post_pr_fix_cycle");
    expect(body).toContain("`2`");
  });

  test("CLI rejects current_repo and refuses to publish without --yes in non-interactive mode while showing preview with Public", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });
    const ghCalls: (readonly string[])[] = [];
    const recordGh = ghCaptureTool((argv) => {
      ghCalls.push(argv);
    });

    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          "--target",
          "current_repo",
          "--yes",
          "--repo",
          PRIVATE_REPO,
          "--title",
          "Test",
        ],
        captureIo({
          env: fixture.env,
          now: () => new Date(TS_3),
          runTool: recordGh,
        }),
      ),
    ).toBe(EXIT.usage);

    const nonInteractiveIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: recordGh,
    });
    const nonInteractiveCode = await tick(emptySources())(
      [
        "feedback",
        "create",
        "--target",
        "harness",
        "--title",
        "Post-PR fix cycle on ABC-12 (private-app)",
        "--repo",
        PRIVATE_REPO,
        "--motif",
        "post_pr_fix_cycle",
        "--work-id",
        "linear:ABC-12",
        "--count",
        "3",
      ],
      nonInteractiveIo,
    );
    expect(nonInteractiveCode).toBe(EXIT.usage);
    expect(ghCalls).toHaveLength(0);
    const previewErr = nonInteractiveIo.stderr();
    expect(previewErr).toContain("Public");
    expect(previewErr).toContain("--yes");
    expect(previewErr.toLowerCase()).not.toContain("acme");
    expect(previewErr.toLowerCase()).not.toContain("abc-12");
  });

  test("CLI interactive confirmation cancels on decline and publishes exact preview on accept", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });
    const ghCalls: (readonly string[])[] = [];
    const recordGh = ghCaptureTool((argv) => {
      ghCalls.push(argv);
    });
    const args = [
      "feedback",
      "create",
      "--target",
      "harness",
      "--title",
      "Post-PR fix cycle on ABC-12 (private-app)",
      "--repo",
      PRIVATE_REPO,
      "--motif",
      "post_pr_fix_cycle",
      "--work-id",
      "linear:ABC-12",
      "--count",
      "3",
    ];

    const declinedIo = captureIo({
      confirm: () => Promise.resolve(false),
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: recordGh,
    });
    expect(await tick(emptySources())(args, declinedIo)).toBe(EXIT.usage);
    expect(ghCalls).toHaveLength(0);

    const acceptedIo = captureIo({
      confirm: () => Promise.resolve(true),
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: recordGh,
    });
    expect(await tick(emptySources())(args, acceptedIo)).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(1);
    const published = publishedTitleAndBody(ghCalls[0] ?? []);
    expect(acceptedIo.stderr()).toContain(`Title: ${published.title}`);
    expect(acceptedIo.stderr()).toContain(published.body);
  });
});

interface FeedbackPreviewJson {
  readonly body: string;
  readonly origin_redacted: boolean;
  readonly preview_hash: string;
  readonly target: string;
  readonly target_public: boolean;
  readonly target_repo: string;
  readonly title: string;
  readonly v: number;
}

async function fetchFeedbackPreview(
  env: Readonly<Record<string, string>>,
  flags: readonly string[],
  runTool: RunTool,
): Promise<FeedbackPreviewJson> {
  const io = captureIo({ env, now: () => new Date(TS_3), runTool });
  expect(
    await tick(emptySources())(["feedback", "preview", ...flags], io),
  ).toBe(EXIT.ok);
  return JSON.parse(io.stdout()) as FeedbackPreviewJson;
}

const PREVIEW_TEST_FLAGS: readonly string[] = [
  "--target",
  "harness",
  "--title",
  "Post-PR fix cycle on ABC-12 (private-app)",
  "--note",
  "Happened on /Users/dev/acme/private-app",
  "--repo",
  PRIVATE_REPO,
  "--motif",
  "post_pr_fix_cycle",
  "--work-id",
  "linear:ABC-12",
  "--count",
  "3",
];

describe("feedback preview CLI and stale-hash guard (#125)", () => {
  test("feedback preview generates exact payload with preview_hash and create rejects stale hash after harness file change", async () => {
    const fixture = makeFixture({
      cockpitRepo: COCKPIT_REPO,
      harnessRepo: OWN_PUBLIC_REPO,
    });
    const harnessFile = join(fixture.base, "AGENTS.md");
    writeFileSync(harnessFile, "harness v1\n");
    const env = { ...fixture.env, HERDR_HARNESS_PATH: harnessFile };
    const ghCalls: (readonly string[])[] = [];
    const recordGh = ghCaptureTool((argv) => {
      ghCalls.push(argv);
    });

    const preview = await fetchFeedbackPreview(
      env,
      PREVIEW_TEST_FLAGS,
      recordGh,
    );
    expect({
      hasAcme: `${preview.title}\n${preview.body}`
        .toLowerCase()
        .includes("acme"),
      hasPath: `${preview.title}\n${preview.body}`.includes("/Users/dev"),
      hashValid: /^sha256:[0-9a-f]{64}$/u.test(preview.preview_hash),
      origin_redacted: preview.origin_redacted,
      target: preview.target,
      target_public: preview.target_public,
      target_repo: preview.target_repo,
      v: preview.v,
    }).toEqual({
      hasAcme: false,
      hasPath: false,
      hashValid: true,
      origin_redacted: true,
      target: "harness",
      target_public: true,
      target_repo: OWN_PUBLIC_REPO,
      v: 1,
    });

    writeFileSync(harnessFile, "harness v2\n");
    const staleIo = captureIo({
      env,
      now: () => new Date(TS_3),
      runTool: recordGh,
    });
    const staleCode = await tick(emptySources())(
      [
        "feedback",
        "create",
        ...PREVIEW_TEST_FLAGS,
        "--yes",
        "--if-preview-hash",
        preview.preview_hash,
      ],
      staleIo,
    );
    expect({
      ghCount: ghCalls.length,
      hasPreviewErr: staleIo.stderr().includes("preview"),
      staleCode,
    }).toEqual({
      ghCount: 0,
      hasPreviewErr: true,
      staleCode: EXIT.conflict,
    });

    const freshPreview = await fetchFeedbackPreview(
      env,
      PREVIEW_TEST_FLAGS,
      recordGh,
    );
    expect(freshPreview.preview_hash).not.toBe(preview.preview_hash);
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "create",
          ...PREVIEW_TEST_FLAGS,
          "--yes",
          "--if-preview-hash",
          freshPreview.preview_hash,
        ],
        captureIo({ env, now: () => new Date(TS_3), runTool: recordGh }),
      ),
    ).toBe(EXIT.ok);
    expect(ghCalls).toHaveLength(1);
    expect(publishedTitleAndBody(ghCalls[0] ?? [])).toEqual({
      body: freshPreview.body,
      title: freshPreview.title,
    });
  });

  test("feedback preview fails with usage error when harness_repo is unconfigured", async () => {
    const fixture = makeFixture({ cockpitRepo: COCKPIT_REPO });
    const previewIo = captureIo({
      env: fixture.env,
      now: () => new Date(TS_3),
      runTool: ghCaptureTool(),
    });
    expect(
      await tick(emptySources())(
        [
          "feedback",
          "preview",
          "--target",
          "harness",
          "--title",
          "Blocked terminal",
        ],
        previewIo,
      ),
    ).toBe(EXIT.usage);
    expect(previewIo.stderr()).toContain("harness_repo");
  });
});

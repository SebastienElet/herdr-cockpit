import { GITHUB_CONFIG, LINEAR_CONFIG, WEBAPP, failed, ok } from "./support.ts";
import { describe, expect, test } from "bun:test";
import {
  inspectGithubIssue,
  listTriage,
  mutateGithubTriage,
  normalizeGithubTriage,
  triageCommandFor,
} from "../../src/issues/triage.ts";
import { captureIo } from "../support.ts";

const rawIssue = (
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> => ({
  assignees: [],
  author: { login: "fixture-me" },
  body: "Corriger l'alignement du panneau.\n\nOuvert par : UX perso\n",
  createdAt: "2026-12-31T21:15:00Z",
  labels: [{ name: "ux" }, { name: "enhancement" }],
  number: 51,
  state: "OPEN",
  title: "Améliorer la vue de triage",
  url: "https://github.com/acme/webapp/issues/51",
  ...overrides,
});

describe("triageCommandFor", () => {
  test("queries gh for open unassigned issues with triage fields and page cap + 1", () => {
    expect(triageCommandFor(WEBAPP)).toEqual([
      "gh",
      "issue",
      "list",
      "-R",
      "acme/webapp",
      "--state",
      "open",
      "--search",
      "no:assignee",
      "--limit",
      "501",
      "--json",
      "number,title,url,state,assignees,author,createdAt,labels,body",
    ]);
  });
});

describe("normalizeGithubTriage", () => {
  test("maps an open unassigned issue, extracts bot signature from last line and strips it from excerpt", () => {
    const normalized = normalizeGithubTriage([rawIssue()], WEBAPP);
    expect(normalized).toEqual({
      items: [
        {
          author: "UX perso",
          body_excerpt: "Corriger l'alignement du panneau.",
          created_at: "2026-12-31T21:15:00.000Z" as never,
          labels: ["ux", "enhancement"],
          number: 51,
          repo: WEBAPP,
          title: "Améliorer la vue de triage",
          url: "https://github.com/acme/webapp/issues/51",
          work_id: "github:acme/webapp/issues/51" as never,
        },
      ],
      rejected: 0,
    });
  });

  test("extracts bot signature from the last line even when the raw body is much longer than the excerpt cap", () => {
    const longParagraph = "Description détaillée de la détection. ".repeat(40);
    const body = `${longParagraph}\r\n\r\nOuvert par : Amélioration continue\r\n  \r\n`;
    const normalized = normalizeGithubTriage([rawIssue({ body })], WEBAPP);
    const item = normalized?.items[0];
    expect(item?.author).toBe("Amélioration continue");
    expect(item?.body_excerpt.length).toBeLessThanOrEqual(280);
    expect(item?.body_excerpt.endsWith("…")).toBe(true);
    expect(item?.body_excerpt).not.toContain("Ouvert par");
  });

  test("falls back to GitHub login when signature is absent, in the middle, or blank, and falls back to ghost when author is null", () => {
    const noSig = rawIssue({
      author: { login: "alice" },
      body: "Corps ordinaire",
      number: 1,
      url: "https://github.com/acme/webapp/issues/1",
    });
    const middleSig = rawIssue({
      author: { login: "bob" },
      body: "Ouvert par : Veille\nMais ceci est la dernière ligne.",
      number: 2,
      url: "https://github.com/acme/webapp/issues/2",
    });
    const emptyBot = rawIssue({
      author: { login: "carol" },
      body: "Texte\nOuvert par :   ",
      number: 3,
      url: "https://github.com/acme/webapp/issues/3",
    });
    const nullAuthor = rawIssue({
      author: null,
      body: "",
      number: 4,
      url: "https://github.com/acme/webapp/issues/4",
    });
    const signatureOnly = rawIssue({
      author: { login: "fixture-me" },
      body: "Ouvert par : Veille",
      number: 5,
      url: "https://github.com/acme/webapp/issues/5",
    });

    const normalized = normalizeGithubTriage(
      [noSig, middleSig, emptyBot, nullAuthor, signatureOnly],
      WEBAPP,
    );
    expect(normalized?.rejected).toBe(0);
    expect(
      normalized?.items.map((item) => ({
        author: item.author,
        body_excerpt: item.body_excerpt,
        number: item.number,
      })),
    ).toEqual([
      { author: "alice", body_excerpt: "Corps ordinaire", number: 1 },
      {
        author: "bob",
        body_excerpt: "Ouvert par : Veille Mais ceci est la dernière ligne.",
        number: 2,
      },
      { author: "carol", body_excerpt: "Texte Ouvert par :", number: 3 },
      { author: "ghost", body_excerpt: "", number: 4 },
      { author: "Veille", body_excerpt: "", number: 5 },
    ]);
  });

  test("excludes PRs, closed issues, and already-assigned issues without flagging them as malformed", () => {
    const pr = rawIssue({
      number: 10,
      url: "https://github.com/acme/webapp/pull/10",
    });
    const closed = rawIssue({
      number: 11,
      state: "CLOSED",
      url: "https://github.com/acme/webapp/issues/11",
    });
    const assigned = rawIssue({
      assignees: [{ login: "fixture-me" }],
      number: 12,
      url: "https://github.com/acme/webapp/issues/12",
    });
    const openUnassigned = rawIssue({
      number: 13,
      url: "https://github.com/acme/webapp/issues/13",
    });

    const normalized = normalizeGithubTriage(
      [pr, closed, assigned, openUnassigned],
      WEBAPP,
    );
    expect(normalized?.rejected).toBe(0);
    expect(normalized?.items.map((item) => item.number)).toEqual([13]);
  });

  test("truncates multibyte excerpts cleanly without splitting surrogate pairs and caps labels", () => {
    const emojiBody = "🚀".repeat(300);
    const manyLabels = Array.from({ length: 25 }, (_unused, index) => ({
      name: `label-${String(index)}`,
    }));
    const normalized = normalizeGithubTriage(
      [rawIssue({ body: emojiBody, labels: manyLabels })],
      WEBAPP,
    );
    const item = normalized?.items[0];
    const excerpt = item?.body_excerpt ?? "";
    expect(item?.labels).toHaveLength(20);
    const chars: string[] = [];
    for (const point of excerpt) {
      chars.push(point);
    }
    expect(chars).toHaveLength(280);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(Buffer.from(excerpt, "utf8").toString("utf8")).toBe(excerpt);
  });

  test("counts malformed items as rejected and refuses non-array payloads", () => {
    expect(normalizeGithubTriage({ items: [] }, WEBAPP)).toBeNull();
    const normalized = normalizeGithubTriage(
      [{ number: 0 }, rawIssue()],
      WEBAPP,
    );
    expect(normalized?.rejected).toBe(1);
    expect(normalized?.items).toHaveLength(1);
  });
});

describe("listTriage", () => {
  test("returns an empty complete envelope without invoking tools for Linear repositories", async () => {
    let called = false;
    const io = captureIo({
      runTool: () => {
        called = true;
        return Promise.resolve(ok([]));
      },
    });
    const result = await listTriage(WEBAPP, LINEAR_CONFIG, io);
    expect(called).toBe(false);
    expect(result).toMatchObject({
      complete: true,
      errors: [],
      items: [],
      source: "triage:acme/webapp",
      v: 1,
    });
  });

  test("maps auth, timeout, schema and truncation errors under triage:<repo>", async () => {
    const authResult = await listTriage(
      WEBAPP,
      GITHUB_CONFIG,
      captureIo({ runTool: () => Promise.resolve(failed(4, "gh auth login")) }),
    );
    expect(authResult.complete).toBe(false);
    expect(authResult.errors).toEqual([
      { code: "auth", message: "gh auth login", source: "triage:acme/webapp" },
    ]);

    const timeoutResult = await listTriage(
      WEBAPP,
      GITHUB_CONFIG,
      captureIo({ runTool: () => Promise.resolve({ kind: "timeout" }) }),
    );
    expect(timeoutResult.errors).toEqual([
      { code: "timeout", message: "timed out", source: "triage:acme/webapp" },
    ]);

    const schemaResult = await listTriage(
      WEBAPP,
      GITHUB_CONFIG,
      captureIo({
        runTool: () => Promise.resolve({ kind: "ok", stderr: "", stdout: "{" }),
      }),
    );
    expect(schemaResult.errors[0]?.code).toBe("schema");

    const cappedResult = await listTriage(
      WEBAPP,
      GITHUB_CONFIG,
      captureIo({
        runTool: () =>
          Promise.resolve(
            ok(
              Array.from({ length: 501 }, (_unused, index) =>
                rawIssue({
                  number: index + 1,
                  url: `https://github.com/acme/webapp/issues/${String(index + 1)}`,
                }),
              ),
            ),
          ),
      }),
    );
    expect(cappedResult.complete).toBe(false);
    expect(cappedResult.items).toHaveLength(500);
    expect(cappedResult.errors[0]?.code).toBe("partial");
  });
});

describe("inspectGithubIssue and mutateGithubTriage", () => {
  test("reads current state and assignees via gh issue view", async () => {
    const calls: (readonly string[])[] = [];
    const io = captureIo({
      runTool: (argv) => {
        calls.push(argv);
        return Promise.resolve(
          ok({
            assignees: [{ login: "alice" }],
            number: 51,
            state: "OPEN",
            url: "https://github.com/acme/webapp/issues/51",
          }),
        );
      },
    });
    const inspected = await inspectGithubIssue(WEBAPP, 51, io);
    expect(calls).toEqual([
      [
        "gh",
        "issue",
        "view",
        "51",
        "-R",
        "acme/webapp",
        "--json",
        "number,state,assignees,url",
      ],
    ]);
    expect(inspected).toEqual({
      issue: {
        assignees: ["alice"],
        isIssue: true,
        number: 51,
        state: "OPEN",
        url: "https://github.com/acme/webapp/issues/51",
      },
      ok: true,
    });
  });

  test("executes gh issue edit --add-assignee @me for assign and gh issue close --reason not planned for close", async () => {
    const calls: (readonly string[])[] = [];
    const io = captureIo({
      runTool: (argv) => {
        calls.push(argv);
        return Promise.resolve({ kind: "ok", stderr: "", stdout: "" });
      },
    });
    expect(
      await mutateGithubTriage(
        { action: "assign", number: 51, repo: WEBAPP },
        io,
      ),
    ).toEqual({ ok: true });
    expect(
      await mutateGithubTriage(
        { action: "close", number: 51, repo: WEBAPP },
        io,
      ),
    ).toEqual({ ok: true });
    expect(calls).toEqual([
      [
        "gh",
        "issue",
        "edit",
        "51",
        "-R",
        "acme/webapp",
        "--add-assignee",
        "@me",
      ],
      [
        "gh",
        "issue",
        "close",
        "51",
        "-R",
        "acme/webapp",
        "--reason",
        "not planned",
      ],
    ]);
  });

  test("marks mutation timeout as uncertain and command failure as non-uncertain", async () => {
    const timedOut = await mutateGithubTriage(
      { action: "assign", number: 51, repo: WEBAPP },
      captureIo({ runTool: () => Promise.resolve({ kind: "timeout" }) }),
    );
    expect(timedOut).toMatchObject({
      error: { code: "timeout" },
      ok: false,
      uncertain: true,
    });

    const failedRes = await mutateGithubTriage(
      { action: "close", number: 51, repo: WEBAPP },
      captureIo({ runTool: () => Promise.resolve(failed(1, "HTTP 500")) }),
    );
    expect(failedRes).toMatchObject({
      error: { code: "source", message: "HTTP 500" },
      ok: false,
      uncertain: false,
    });
  });
});

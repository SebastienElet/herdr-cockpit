import {
  DEFAULT_FOLDED_SECTIONS,
  TRIAGE_OPTIMISTIC_TTL_MS,
  TRIAGE_VISIBLE_LIMIT,
  applyResolvedTriage,
  buildTriageGithubUrl,
  buildViewModel,
  formatTriageError,
  parseState,
  pruneResolvedTriage,
  pruneTriageErrors,
  selectVisibleTriageItems,
  triageActionArgs,
  triageActionBlockReason,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { LAUNCH_TRIAGE_SECTION_ID } from "../../mods/cockpit/launch-model.js";
import { YOURS_TRIAGE_SECTION_ID } from "../../mods/cockpit/yours-model.js";
import { join } from "node:path";
import { msg } from "../../mods/cockpit/i18n.js";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

const SAMPLE_TRIAGE_ITEMS = [
  {
    author: "alice",
    body_excerpt: "Steps to reproduce the crash on startup.",
    created_at: "2026-12-31T21:00:00Z",
    labels: ["bug", "ux"],
    number: 49,
    repo: "acme/webapp",
    title: "Crash when opening settings",
    url: "https://github.com/acme/webapp/issues/49",
    work_id: "github:acme/webapp/issues/49",
  },
  {
    author: "bob",
    body_excerpt: "",
    created_at: "2026-12-31T20:00:00Z",
    labels: [],
    number: 50,
    repo: "acme/webapp",
    title: "Support keyboard navigation",
    url: "https://github.com/acme/webapp/issues/50",
    work_id: "github:acme/webapp/issues/50",
  },
] as const;

function buildSyntheticTriageBatch(
  count: number,
  baseIso: string,
): readonly Readonly<Record<string, unknown>>[] {
  const baseMs = Date.parse(baseIso);
  return Array.from({ length: count }, (_entry, index) => {
    const number = 1001 + index;
    const createdAt = new Date(
      baseMs - (count - 1 - index) * 60_000,
    ).toISOString();
    return {
      author: index % 2 === 0 ? "alice" : "bob",
      body_excerpt:
        number === 1005
          ? "Ancient legacy billing migration"
          : `Triage detail #${number}`,
      created_at: createdAt,
      labels: index % 5 === 0 ? ["bug"] : ["ux"],
      number,
      repo: "acme/monorepo",
      title:
        number === 1005
          ? "Ancien ticket facturation héritée"
          : `Unassigned request ${number}`,
      url: `https://github.com/acme/monorepo/issues/${number}`,
      work_id: `github:acme/monorepo/issues/${number}`,
    };
  });
}

describe("cockpit UI mod triage section (#49, #121)", () => {
  test("folds the triage section by default in both For you and To launch, and exposes localized EN/FR copy", () => {
    expect(YOURS_TRIAGE_SECTION_ID).toBe("yours-triage");
    expect(LAUNCH_TRIAGE_SECTION_ID).toBe("launch-triage");
    expect(DEFAULT_FOLDED_SECTIONS).toContain(YOURS_TRIAGE_SECTION_ID);
    expect(DEFAULT_FOLDED_SECTIONS).toContain(LAUNCH_TRIAGE_SECTION_ID);
    expect(TRIAGE_VISIBLE_LIMIT).toBe(5);

    expect(msg("en", "tickets.triage")).toBe("To triage");
    expect(msg("en", "tickets.triageAssign")).toBe("Assign to me");
    expect(msg("en", "tickets.triageClose")).toBe("Close");
    expect(msg("en", "tickets.triageAssigning")).toBe("Assigning…");
    expect(msg("en", "tickets.triageClosing")).toBe("Closing…");
    expect(msg("en", "tickets.triageSearchPlaceholder")).toBe("Search issues…");
    expect(msg("en", "tickets.triageViewAllOnGitHub", { count: 300 })).toBe(
      "View all 300 on GitHub ↗",
    );

    expect(msg("fr", "tickets.triage")).toBe("À trier");
    expect(msg("fr", "tickets.triageAssign")).toBe("M'assigner");
    expect(msg("fr", "tickets.triageClose")).toBe("Fermer");
    expect(msg("fr", "tickets.triageAssigning")).toBe("Assignation…");
    expect(msg("fr", "tickets.triageClosing")).toBe("Fermeture…");
    expect(msg("fr", "tickets.triageSearchPlaceholder")).toBe(
      "Rechercher un ticket…",
    );
    expect(msg("fr", "tickets.triageViewAllOnGitHub", { count: 300 })).toBe(
      "Voir les 300 sur GitHub ↗",
    );
  });

  test("caps visible triage items to the 5 most recent out of 300 (#121)", () => {
    const oldestFirst = buildSyntheticTriageBatch(300, "2026-12-31T22:00:00Z");

    const unfiltered = selectVisibleTriageItems(oldestFirst, "");
    expect(unfiltered.totalCount).toBe(300);
    expect(unfiltered.matchedCount).toBe(300);
    expect(unfiltered.items.map((item) => item.number)).toEqual([
      1300, 1299, 1298, 1297, 1296,
    ]);
  });

  test("searches across all 300 triage items, surfaces older matches, and caps results to 5 (#121)", () => {
    const oldestFirst = buildSyntheticTriageBatch(300, "2026-12-31T22:00:00Z");

    const oldMatch = selectVisibleTriageItems(oldestFirst, "heritee");
    expect(oldMatch.totalCount).toBe(300);
    expect(oldMatch.matchedCount).toBe(1);
    expect(oldMatch.items.map((item) => item.number)).toEqual([1005]);

    const numberMatch = selectVisibleTriageItems(oldestFirst, "#1005");
    expect(numberMatch.items.map((item) => item.number)).toEqual([1005]);

    const broadMatch = selectVisibleTriageItems(oldestFirst, "bug");
    expect(broadMatch.totalCount).toBe(300);
    expect(broadMatch.matchedCount).toBe(60);
    expect(broadMatch.items).toHaveLength(5);
    expect(broadMatch.items.map((item) => item.number)).toEqual([
      1296, 1291, 1286, 1281, 1276,
    ]);

    const noMatch = selectVisibleTriageItems(oldestFirst, "zzzz-nonexistent");
    expect(noMatch.totalCount).toBe(300);
    expect(noMatch.matchedCount).toBe(0);
    expect(noMatch.items).toEqual([]);
  });

  test("builds GitHub unassigned-issues URLs for single and multiple repositories (#121)", () => {
    expect(buildTriageGithubUrl([])).toBeNull();
    expect(
      buildTriageGithubUrl([
        { repo: "acme/monorepo", work_id: "github:acme/monorepo/issues/1" },
        { repo: "acme/monorepo", work_id: "github:acme/monorepo/issues/2" },
      ]),
    ).toBe(
      "https://github.com/acme/monorepo/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee",
    );
    expect(
      buildTriageGithubUrl([
        { repo: "acme/dotfiles", work_id: "github:acme/dotfiles/issues/91" },
        {
          repo: "acme/agent-skills",
          work_id: "github:acme/agent-skills/issues/92",
        },
      ]),
    ).toBe(
      "https://github.com/issues?q=is%3Aopen+is%3Aissue+no%3Aassignee+repo%3Aacme%2Fagent-skills+repo%3Aacme%2Fdotfiles",
    );
  });

  test("projects state.json:triage into the view model without altering launch/yours counts and surfaces triage source failures", () => {
    const baseState = parseState(STATE_FIXTURE_TEXT).state;
    const withoutTriageVm = buildViewModel(baseState, [], FIXTURE_NOW_MS);
    expect(withoutTriageVm?.triage).toEqual([]);
    const baseCounts = withoutTriageVm?.counts as
      | { readonly launch: number; readonly yours: number }
      | undefined;

    const withTriageState = {
      ...baseState,
      sources: {
        ...(baseState?.sources as Record<string, unknown>),
        repos: {
          ...(baseState?.sources as { repos?: Record<string, unknown> })?.repos,
          "acme/webapp": {
            forge: {
              complete: true,
              error: null,
              observed_at: "2026-12-31T22:29:57Z",
              ok: true,
            },
            tracker: {
              complete: true,
              error: null,
              observed_at: "2026-12-31T22:29:57Z",
              ok: true,
            },
            triage: {
              complete: false,
              error: "gh: HTTP 502",
              observed_at: "2026-12-31T22:29:57Z",
              ok: false,
            },
          },
        },
      },
      triage: SAMPLE_TRIAGE_ITEMS,
    };

    const vm = buildViewModel(withTriageState, [], FIXTURE_NOW_MS);
    expect(vm?.triage).toEqual(SAMPLE_TRIAGE_ITEMS);
    expect(vm?.counts).toEqual(baseCounts);

    const failedSources = (vm?.failedSources ?? []) as readonly {
      readonly id: string;
      readonly kind: string;
      readonly label: string;
    }[];
    expect(failedSources.some((src) => src.id === "triage:acme/webapp")).toBe(
      true,
    );
  });

  test("builds cockpit-tick triage arguments and validates targets and busy guards", () => {
    const [first] = SAMPLE_TRIAGE_ITEMS;
    expect(triageActionArgs("assign", first)).toEqual([
      "triage",
      "--action",
      "assign",
      "--id",
      "github:acme/webapp/issues/49",
    ]);
    expect(triageActionArgs("close", first)).toEqual([
      "triage",
      "--action",
      "close",
      "--id",
      "github:acme/webapp/issues/49",
    ]);
    expect(triageActionArgs("reopen", first)).toBeNull();
    expect(triageActionArgs("assign", { work_id: "linear:REP-10" })).toBeNull();
    expect(
      triageActionArgs("close", { work_id: "github:acme/webapp/pull/49" }),
    ).toBeNull();
    expect(triageActionArgs("assign", null)).toBeNull();

    expect(triageActionBlockReason(first, null, "en")).toBeNull();
    expect(triageActionBlockReason(first, "triage:assign:other", "en")).toBe(
      "Action in progress",
    );
    expect(triageActionBlockReason(first, "triage:assign:other", "fr")).toBe(
      "Action en cours",
    );
    expect(
      triageActionBlockReason({ work_id: "linear:REP-10" }, null, "en"),
    ).toBe("Invalid triage target");
    expect(
      triageActionBlockReason({ work_id: "linear:REP-10" }, null, "fr"),
    ).toBe("Cible de triage invalide");
  });

  test("hides triaged issues immediately after success and prunes optimistic entries once state refreshes or TTL expires", () => {
    const baseState = parseState(STATE_FIXTURE_TEXT).state;
    const stateWithTriage = {
      ...baseState,
      triage: SAMPLE_TRIAGE_ITEMS,
    };

    const resolved = {
      "github:acme/webapp/issues/49": FIXTURE_NOW_MS,
    };

    const hidden = applyResolvedTriage(
      stateWithTriage,
      resolved,
      FIXTURE_NOW_MS + 1000,
    );
    const vmHidden = buildViewModel(hidden, [], FIXTURE_NOW_MS + 1000);
    expect(vmHidden?.triage).toEqual([SAMPLE_TRIAGE_ITEMS[1]]);

    const expired = applyResolvedTriage(
      stateWithTriage,
      resolved,
      FIXTURE_NOW_MS + TRIAGE_OPTIMISTIC_TTL_MS + 1,
    );
    expect(expired).toBe(stateWithTriage);

    const refreshedState = {
      ...baseState,
      triage: [SAMPLE_TRIAGE_ITEMS[1]],
    };
    const stillPresent = pruneResolvedTriage(
      stateWithTriage,
      resolved,
      FIXTURE_NOW_MS + 2000,
    );
    expect(stillPresent).toEqual(resolved);

    const prunedAfterRefresh = pruneResolvedTriage(
      refreshedState,
      resolved,
      FIXTURE_NOW_MS + 2000,
    );
    expect(prunedAfterRefresh).toEqual({});

    const prunedAfterExpiry = pruneResolvedTriage(
      stateWithTriage,
      resolved,
      FIXTURE_NOW_MS + TRIAGE_OPTIMISTIC_TTL_MS + 1,
    );
    expect(prunedAfterExpiry).toEqual({});
  });

  test("formats triage action failures clearly and retains per-issue errors until the issue leaves state", () => {
    expect(
      formatTriageError(
        {
          code: 3,
          stderr: "cockpit-tick triage: gh: HTTP 403 Forbidden\n",
          stdout: "",
        },
        "en",
      ),
    ).toEqual({
      level: "error",
      message:
        "Could not update this issue on GitHub. Check your permissions or connection and try again.",
    });

    expect(
      formatTriageError(
        {
          code: 5,
          stderr:
            "cockpit-tick triage: github:acme/webapp/issues/49 is already assigned (alice)\n",
          stdout: "",
        },
        "fr",
      ),
    ).toEqual({
      level: "warn",
      message:
        "Cette issue a déjà changé sur GitHub. Actualisez pour voir son dernier état.",
    });

    expect(
      formatTriageError(
        {
          code: 6,
          stderr: "cockpit-tick triage: command timed out",
          stdout: "",
        },
        "en",
      ),
    ).toEqual({
      level: "warn",
      message:
        "Triage status is uncertain. Refresh to check whether the change applied.",
    });

    expect(
      formatTriageError({ code: 3, stderr: "", stdout: "" }, "en"),
    ).toEqual({
      level: "error",
      message:
        "Could not update this issue on GitHub. Check your permissions or connection and try again.",
    });

    expect(
      formatTriageError({ code: null, stderr: "", stdout: "" }, "fr"),
    ).toEqual({
      level: "error",
      message:
        "Impossible de mettre à jour cette issue sur GitHub. Vérifiez vos droits ou votre connexion et réessayez.",
    });

    const errors = {
      "github:acme/webapp/issues/49": {
        level: "error" as const,
        message: "gh: HTTP 403 Forbidden",
      },
      "github:acme/webapp/issues/50": {
        level: "warn" as const,
        message: "already closed",
      },
    };
    const nextState = {
      ...parseState(STATE_FIXTURE_TEXT).state,
      triage: [SAMPLE_TRIAGE_ITEMS[0]],
    };
    expect(pruneTriageErrors(nextState, errors)).toEqual({
      "github:acme/webapp/issues/49": {
        level: "error",
        message: "gh: HTTP 403 Forbidden",
      },
    });
  });
});

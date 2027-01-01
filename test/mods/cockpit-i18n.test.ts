import {
  DEFAULT_LOCALE,
  detectMacOsLocale,
  formatFullAutoBlockers,
  formatInterventionSummary,
  formatQueueWait,
  getCategoryMeta,
  getTabs,
  normalizeLocale,
  parseAppleLanguages,
} from "../../mods/cockpit/i18n.js";
import {
  STALE_MS,
  arbitrateBlockReason,
  buildViewModel,
  defaultProductConfirmNote,
  formatAge,
  parseState,
  prFixReasons,
} from "../../mods/cockpit/model.js";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const STATE_FIXTURE_TEXT = readFileSync(
  join(REPO_ROOT, "fixtures", "state", "state.json"),
  "utf8",
);
const FIXTURE_NOW_MS = Date.parse("2026-12-31T22:31:00Z");

describe("cockpit UI i18n and locale detection", () => {
  test("normalizes supported locales and defaults to English for en* or unsupported locales", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("en_FR")).toBe("en");
    expect(normalizeLocale("de-DE")).toBe("en");
    expect(normalizeLocale("ja_JP.UTF-8")).toBe("en");
    expect(normalizeLocale("")).toBe("en");
    expect(normalizeLocale(null)).toBe("en");
    expect(normalizeLocale()).toBe("en");

    expect(normalizeLocale("fr")).toBe("fr");
    expect(normalizeLocale("fr-FR")).toBe("fr");
    expect(normalizeLocale("fr_FR")).toBe("fr");
    expect(normalizeLocale("fr-CA")).toBe("fr");
    expect(normalizeLocale("FR_CH.UTF-8")).toBe("fr");
  });

  test("parses macOS AppleLanguages plist output and detects macOS locale with fallback", async () => {
    expect(parseAppleLanguages('(\n    "fr-FR",\n    "en-US"\n)\n')).toBe(
      "fr-FR",
    );
    expect(parseAppleLanguages('(\n    "en-FR",\n    "fr-FR"\n)\n')).toBe(
      "en-FR",
    );
    expect(parseAppleLanguages("(\n    fr,\n    en\n)\n")).toBe("fr");
    expect(parseAppleLanguages("")).toBeNull();

    const frFromLanguages = await detectMacOsLocale((cmd, args) => {
      if (cmd === "defaults" && args[2] === "AppleLanguages") {
        return Promise.resolve({
          code: 0,
          stderr: "",
          stdout: '(\n    "fr-FR",\n    "en-US"\n)\n',
        });
      }
      return Promise.resolve({ code: 1, stderr: "unused", stdout: "" });
    });
    expect(frFromLanguages).toBe("fr");

    const frFromAppleLocale = await detectMacOsLocale((cmd, args) => {
      if (cmd === "defaults" && args[2] === "AppleLanguages") {
        return Promise.resolve({ code: 1, stderr: "missing", stdout: "" });
      }
      if (cmd === "defaults" && args[2] === "AppleLocale") {
        return Promise.resolve({ code: 0, stderr: "", stdout: "fr_FR\n" });
      }
      return Promise.resolve({ code: 1, stderr: "", stdout: "" });
    });
    expect(frFromAppleLocale).toBe("fr");

    const fallbackOnError = await detectMacOsLocale(
      () => Promise.reject(new Error("defaults unavailable")),
      () => "en-US",
    );
    expect(fallbackOnError).toBe("en");
  });

  test("formats structured queue wait codes and intervention reasons in en and fr", () => {
    expect(
      formatQueueWait(
        { wait: { code: "paused" }, wait_reason: "Paused" },
        "en",
      ),
    ).toBe("Paused");
    expect(
      formatQueueWait(
        { wait: { code: "paused" }, wait_reason: "Paused" },
        "fr",
      ),
    ).toBe("Pause active");
    expect(
      formatQueueWait(
        {
          wait: { active: 3, code: "global_cap_reached", max_active: 3 },
          wait_reason: "Machine cap reached (3/3)",
        },
        "en",
      ),
    ).toBe("Machine cap reached (3/3)");
    expect(
      formatQueueWait(
        {
          wait: { active: 3, code: "global_cap_reached", max_active: 3 },
          wait_reason: "Machine cap reached (3/3)",
        },
        "fr",
      ),
    ).toBe("Plafond ce Mac atteint (3/3)");
    expect(
      formatQueueWait({ wait: null, wait_reason: "Legacy reason" }, "fr"),
    ).toBe("Legacy reason");

    const runItem = {
      body: "Terminal finished without a linked PR or result file (exit code 1).",
      reason: {
        code: "run_no_pr",
        exit_code: 1,
        work_key: "#10",
        work_title: "Add export",
      },
      title: "#10 · Finished without PR — Add export",
    };
    expect(formatInterventionSummary(runItem, "en")).toEqual({
      body: "Terminal finished without a linked PR or result file (exit code 1).",
      title: "#10 · Finished without PR — Add export",
    });
    expect(formatInterventionSummary(runItem, "fr")).toEqual({
      body: "Terminal terminé sans PR liée ni fichier résultat (code de sortie 1).",
      title: "#10 · Terminé sans PR — Add export",
    });

    const blockersEn = formatFullAutoBlockers(
      {
        full_auto_blocker_codes: [
          "p0_1_conditional_send_unproven",
          "p0_2_isolated_arbitrator_profile_unproven",
        ],
        full_auto_blockers: [],
      },
      "en",
    );
    const blockersFr = formatFullAutoBlockers(
      {
        full_auto_blocker_codes: [
          "p0_1_conditional_send_unproven",
          "p0_2_isolated_arbitrator_profile_unproven",
        ],
        full_auto_blockers: [],
      },
      "fr",
    );
    expect(blockersEn[0]).toContain("not proven");
    expect(blockersFr[0]).toContain("non prouvée");
  });

  test("localizes tabs, categories, ages, fix reasons, and model block reasons in en (default) and fr", () => {
    expect(getTabs("en").map((tab) => tab.label)).toEqual([
      "Arbitrate",
      "Queue",
      "Tickets",
      "PRs",
      "For you",
      "To launch",
    ]);
    expect(getTabs("fr").map((tab) => tab.label)).toEqual([
      "Arbitrer",
      "File",
      "Tickets",
      "PRs",
      "À toi",
      "À lancer",
    ]);
    expect(getCategoryMeta("en").decision?.label).toBe("Ready decisions");
    expect(getCategoryMeta("fr").decision?.label).toBe("Décisions prêtes");

    expect(formatAge(null, FIXTURE_NOW_MS, "en")).toBe("never");
    expect(formatAge(null, FIXTURE_NOW_MS, "fr")).toBe("jamais");
    expect(formatAge("2026-12-29T22:31:00Z", FIXTURE_NOW_MS, "en")).toBe("2 d");
    expect(formatAge("2026-12-29T22:31:00Z", FIXTURE_NOW_MS, "fr")).toBe("2 j");

    const pr = {
      ci: "fail",
      mergeable: "conflicting",
      review_decision: "changes-needed",
      unresolved_threads: 2,
    };
    expect(prFixReasons(pr, "en")).toEqual([
      "Conflict",
      "2 comments",
      "CI ✕",
      "Changes requested",
    ]);
    expect(prFixReasons(pr, "fr")).toEqual([
      "Conflit",
      "2 comm.",
      "CI ✕",
      "Corrections demandées",
    ]);

    expect(parseState(JSON.stringify({ v: 99 }), "en").error).toContain(
      "Unsupported",
    );
    expect(parseState(JSON.stringify({ v: 99 }), "fr").error).toContain(
      "non prise en charge",
    );

    const parsed = parseState(STATE_FIXTURE_TEXT);
    const staleEn = buildViewModel(
      parsed.state,
      [],
      FIXTURE_NOW_MS + STALE_MS + 60_000,
      {},
      "en",
    );
    const staleFr = buildViewModel(
      parsed.state,
      [],
      FIXTURE_NOW_MS + STALE_MS + 60_000,
      {},
      "fr",
    );
    expect(arbitrateBlockReason(staleEn, "acme/webapp")).toContain("Stale");
    expect(arbitrateBlockReason(staleFr, "acme/webapp")).toContain("obsolète");

    expect(defaultProductConfirmNote({}, "decide", "A", "en")).toBe(
      "Option A selected.",
    );
    expect(defaultProductConfirmNote({}, "decide", "A", "fr")).toBe(
      "Option A retenue.",
    );
  });

  test("mod.json uses English palette titles by default", () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, "mods", "cockpit", "mod.json"), "utf8"),
    ) as { readonly palette: readonly { readonly title: string }[] };
    for (const entry of manifest.palette) {
      expect(entry.title).not.toMatch(
        /Ouvrir|Afficher|Actualiser|Rejoindre|fenêtre|onglet|état/u,
      );
    }
  });
});

import {
  actionFromCommand,
  formatActionError,
  formatDeliveryStatus,
  formatEmptyState,
  msg,
} from "../../mods/cockpit/i18n.js";
import {
  agentInterventionMeta,
  arbitrateBlockReason,
  buildViewModel,
  formatTriageError,
  parseState,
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

describe("cockpit labels, delivery statuses, and user-facing errors (#50)", () => {
  test("localizes delivery statuses in French and English", () => {
    expect(formatDeliveryStatus("applied", "fr")).toBe(
      "Réponse prise en compte",
    );
    expect(formatDeliveryStatus("uncertain", "fr")).toBe("Envoi incertain");
    expect(formatDeliveryStatus("stale", "fr")).toBe("Demande obsolète");
    expect(formatDeliveryStatus("sending", "fr")).toBe("Envoi en cours…");
    expect(formatDeliveryStatus("sent", "fr")).toBe("Réponse envoyée");
    expect(formatDeliveryStatus("pending", "fr")).toBe("Envoi en attente");

    expect(formatDeliveryStatus("applied", "en")).toBe("Reply applied");
    expect(formatDeliveryStatus("uncertain", "en")).toBe("Uncertain delivery");
    expect(formatDeliveryStatus("stale", "en")).toBe("Request stale");
    expect(formatDeliveryStatus("sending", "en")).toBe("Sending reply…");
    expect(formatDeliveryStatus("sent", "en")).toBe("Reply sent");
    expect(formatDeliveryStatus("pending", "en")).toBe("Reply pending");
  });

  test("omits empty delivery statuses and shields unknown raw values", () => {
    expect(formatDeliveryStatus("none", "fr")).toBeNull();
    expect(formatDeliveryStatus("none", "en")).toBeNull();
    expect(formatDeliveryStatus(null, "fr")).toBeNull();
    expect(formatDeliveryStatus(undefined, "en")).toBeNull();
    expect(formatDeliveryStatus("", "fr")).toBeNull();

    const unknownFr = formatDeliveryStatus("unexpected_internal_code", "fr");
    const unknownEn = formatDeliveryStatus("unexpected_internal_code", "en");
    expect(unknownFr).not.toBeNull();
    expect(unknownEn).not.toBeNull();
    expect(unknownFr).not.toContain("unexpected_internal_code");
    expect(unknownEn).not.toContain("unexpected_internal_code");
  });

  test("formats agent intervention metadata using Terminal and localized delivery statuses", () => {
    const blockedUncertain = {
      blockedTerminal: true,
      delivery: "uncertain",
      repo: "acme/webapp",
      terminalMissing: false,
    };
    expect(agentInterventionMeta(blockedUncertain, "fr")).toEqual([
      "webapp",
      "Terminal bloqué",
      "Envoi incertain",
    ]);
    expect(agentInterventionMeta(blockedUncertain, "en")).toEqual([
      "webapp",
      "Terminal blocked",
      "Uncertain delivery",
    ]);

    expect(
      agentInterventionMeta(
        {
          blockedTerminal: false,
          delivery: "applied",
          repo: "acme/webapp",
          terminalMissing: false,
        },
        "fr",
      ),
    ).toEqual(["webapp", "Réponse prise en compte"]);

    expect(
      agentInterventionMeta(
        {
          blockedTerminal: false,
          delivery: "stale",
          repo: "acme/webapp",
          terminalMissing: true,
        },
        "fr",
      ),
    ).toEqual(["webapp", "Terminal disparu", "Demande obsolète"]);

    expect(
      agentInterventionMeta(
        {
          blockedTerminal: false,
          delivery: "none",
          repo: "acme/webapp",
          terminalMissing: false,
        },
        "en",
      ),
    ).toEqual(["webapp"]);
  });

  test("uses Prepare proposals in Arbitrator and Terminal instead of CLI in i18n labels", () => {
    expect(msg("fr", "arbitrator.prepareProposals")).toBe(
      "Préparer des propositions",
    );
    expect(msg("en", "arbitrator.prepareProposals")).toBe("Prepare proposals");
    expect(
      msg("fr", "arbitrator.disabledReason", { reason: "Pause active" }),
    ).toContain("Préparer des propositions");
    expect(
      msg("en", "arbitrator.disabledReason", { reason: "Paused" }),
    ).toContain("Prepare proposals");

    expect(msg("en", "intervention.terminal")).toBe("Terminal");
    expect(msg("fr", "intervention.terminal")).toBe("Terminal");
    expect(msg("en", "intervention.terminalBlocked")).toBe("Terminal blocked");
    expect(msg("fr", "intervention.terminalBlocked")).toBe("Terminal bloqué");

    for (const locale of ["en", "fr"] as const) {
      for (const key of [
        "intervention.terminal",
        "intervention.terminalBlocked",
        "block.onlyNonArbitrableOpen",
        "notice.checkTerminal",
        "notice.uncertainDelivery",
        "notice.firstMessageUnconfirmed",
      ]) {
        const text = msg(locale, key, {
          reason: msg(locale, "notice.checkTerminal"),
          repo: "webapp",
          terminalId: "t1m",
        });
        expect(text).not.toMatch(/\bCLI\b/iu);
        expect(text).toMatch(/terminal/iu);
      }
    }
  });

  test("uses terminal wording in Arbitrator non-arbitrable block reasons", () => {
    const parsed = parseState(STATE_FIXTURE_TEXT);
    const state = parsed.state as Record<string, unknown>;
    const onlyNonArbitrableState = {
      ...state,
      interventions: [
        {
          body: "Terminal stopped",
          category: "human_action",
          delivery: "none",
          fingerprint: "1111222233334444",
          observed_at: "2026-12-31T22:30:00Z",
          origin: "agent",
          repo: "acme/webapp",
          terminal_id: "t1m",
          title: "Terminal error",
        },
      ],
    };
    const vmFr = buildViewModel(
      onlyNonArbitrableState,
      [{ address: "t1m", state: "running" }],
      FIXTURE_NOW_MS,
      {},
      "fr",
    );
    const vmEn = buildViewModel(
      onlyNonArbitrableState,
      [{ address: "t1m", state: "running" }],
      FIXTURE_NOW_MS,
      {},
      "en",
    );
    const blockFr = arbitrateBlockReason(vmFr, "acme/webapp", "fr");
    const blockEn = arbitrateBlockReason(vmEn, "acme/webapp", "en");
    expect(blockFr).not.toBeNull();
    expect(blockEn).not.toBeNull();
    expect(blockFr).not.toMatch(/\bCLI\b/iu);
    expect(blockEn).not.toMatch(/\bCLI\b/iu);
    expect(blockFr).toMatch(/terminal/iu);
    expect(blockEn).toMatch(/terminal/iu);
  });

  test("formats missing and unreadable states without NO STATE or raw parse errors", () => {
    for (const locale of ["en", "fr"] as const) {
      const missing = formatEmptyState(
        { error: null, kind: "missing", state: null },
        locale,
      );
      expect(missing.title).not.toContain("NO STATE");
      expect(missing.title).not.toContain("state.json");
      expect(missing.body).not.toContain("cockpit-tick");
      expect(missing.actionLabel.length).toBeGreaterThan(0);

      const loading = formatEmptyState(
        { error: null, kind: "loading", state: null },
        locale,
      );
      expect(loading.title).toBe(missing.title);

      const broken = parseState("{not-valid-json", locale);
      const invalid = formatEmptyState(broken, locale);
      expect(invalid.title).not.toContain("NO STATE");
      expect(invalid.title).not.toContain("state.json");
      expect(invalid.body).not.toContain("Unexpected");
      expect(invalid.body).not.toContain("JSON Parse");

      const badVersion = parseState(JSON.stringify({ v: 99 }), locale);
      const unsupported = formatEmptyState(badVersion, locale);
      expect(unsupported.title).not.toContain("NO STATE");
      expect(unsupported.body).not.toBe(invalid.body);
    }
  });

  test("formats refresh and launch failures without exposing raw stderr", () => {
    const refreshErr = formatActionError(
      "refresh",
      {
        code: 3,
        stderr: "cockpit-tick once: ECONNREFUSED 127.0.0.1:443\n",
        stdout: "",
      },
      "fr",
    );
    expect(refreshErr.level).toBe("error");
    expect(refreshErr.message).not.toContain("ECONNREFUSED");
    expect(refreshErr.message).not.toContain("cockpit-tick");
    expect(refreshErr.detail).toContain("ECONNREFUSED");

    const launchConflict = formatActionError(
      "launch",
      { code: 5, stderr: "if-updated-at mismatch", stdout: "" },
      "en",
    );
    expect(launchConflict.level).toBe("warn");
    expect(launchConflict.message).not.toContain("if-updated-at");
    expect(launchConflict.message).toMatch(/refresh/iu);

    const launchUncertain = formatActionError(
      "launch",
      { code: 6, stderr: "hc run timed out", stdout: "" },
      "fr",
    );
    expect(launchUncertain.level).toBe("warn");
    expect(launchUncertain.message).not.toContain("hc run");
    expect(launchUncertain.message).toMatch(/actualisez|terminaux/iu);
  });

  test("formats reply, timeout, spawn, and triage failures into clear messages", () => {
    const replyUncertainFr = formatActionError(
      "reply",
      { code: 6, stderr: "hc send timed out", stdout: "" },
      "fr",
    );
    expect(replyUncertainFr.level).toBe("warn");
    expect(replyUncertainFr.message).toContain("Envoi incertain");
    expect(replyUncertainFr.message).toContain("Terminal");
    expect(replyUncertainFr.message).not.toMatch(/\bCLI\b/iu);
    expect(replyUncertainFr.message).not.toContain("hc send");

    const replyStaleFr = formatActionError(
      "reply",
      { code: 5, stderr: "fingerprint mismatch", stdout: "" },
      "fr",
    );
    expect(replyStaleFr.level).toBe("warn");
    expect(replyStaleFr.message).not.toContain("fingerprint");

    const thrownTimeout = formatActionError(
      "arbitrate",
      { error: new Error("Command timed out after 30000ms") },
      "en",
    );
    expect(thrownTimeout.level).toBe("warn");
    expect(thrownTimeout.message).not.toContain("30000ms");
    expect(thrownTimeout.detail).toContain("30000ms");

    const thrownSpawn = formatActionError(
      "config",
      { error: new Error("ENOENT: cockpit-config not found") },
      "fr",
    );
    expect(thrownSpawn.level).toBe("error");
    expect(thrownSpawn.message).not.toContain("ENOENT");
    expect(thrownSpawn.message).not.toContain("cockpit-config");
  });

  test("formats triage failures via user-facing copy rather than raw gh stderr", () => {
    const triageForbidden = formatTriageError(
      {
        code: 3,
        stderr: "cockpit-tick triage: gh: HTTP 403 Forbidden\n",
        stdout: "",
      },
      "en",
    );
    expect(triageForbidden.level).toBe("error");
    expect(triageForbidden.message).not.toContain("HTTP 403");
    expect(triageForbidden.message).not.toContain("cockpit-tick");

    const triageConflict = formatTriageError(
      {
        code: 5,
        stderr: "cockpit-tick triage: already assigned",
        stdout: "",
      },
      "fr",
    );
    expect(triageConflict.level).toBe("warn");
    expect(triageConflict.message).not.toContain("cockpit-tick");
    expect(triageConflict.message).not.toContain("already assigned");
  });

  test("maps cockpit commands to their user-facing error action category", () => {
    expect(actionFromCommand("cockpit-tick", ["once", "--read-only"])).toBe(
      "refresh",
    );
    expect(
      actionFromCommand("cockpit-tick", ["launch", "--kind", "ticket"]),
    ).toBe("launch");
    expect(actionFromCommand("cockpit-tick", ["fix", "--id", "pr:1"])).toBe(
      "fix",
    );
    expect(
      actionFromCommand("cockpit-tick", ["arbitrate", "--repo", "a/b"]),
    ).toBe("arbitrate");
    expect(actionFromCommand("cockpit-tick", ["decide", "--id", "D001"])).toBe(
      "product",
    );
    expect(actionFromCommand("cockpit-tick", ["defer", "--id", "D001"])).toBe(
      "product",
    );
    expect(
      actionFromCommand("cockpit-tick", [
        "close",
        "--terminal",
        "t1",
        "--state",
        "to_resume",
      ]),
    ).toBe("resume");
    expect(
      actionFromCommand("cockpit-tick", [
        "close",
        "--terminal",
        "t1",
        "--state",
        "abandoned",
      ]),
    ).toBe("close");
    expect(actionFromCommand("cockpit-config", ["set", "paused", "true"])).toBe(
      "config",
    );
    expect(actionFromCommand("open", ["/tmp/worktree"])).toBe("open_folder");
  });
});

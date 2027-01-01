import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { RunTool } from "../src/process.ts";
import { captureIo } from "./support.ts";
import { join } from "node:path";
import { resolveAssets } from "../src/install/assets.ts";
import { run } from "../src/cli.ts";
import { tmpdir } from "node:os";

const REPO_ROOT = join(import.meta.dir, "..");

function makeIsolatedHome(): {
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
} {
  const home = mkdtempSync(join(tmpdir(), "cockpit-install-"));
  return {
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
    },
    home,
  };
}

function seedPersonalFiles(home: string): {
  readonly configPath: string;
  readonly promptPath: string;
} {
  const configDir = join(home, ".config", "herdr-cockpit");
  const promptsDir = join(configDir, "prompts", "default");
  mkdirSync(promptsDir, { recursive: true });
  const configPath = join(configDir, "config.toml");
  const promptPath = join(promptsDir, "ticket.md");
  writeFileSync(configPath, "paused = true\nmax_active = 2\n");
  writeFileSync(promptPath, "Custom French prompt {{ticket.key}}");
  return { configPath, promptPath };
}

describe("herdr-cockpit install", () => {
  test("prints help for both top-level CLI and install subcommand", async () => {
    const top = captureIo();
    expect(await run("herdr-cockpit", ["--help"], top)).toBe(0);
    expect(top.stdout()).toContain("install");

    const sub = captureIo();
    expect(await run("herdr-cockpit", ["install", "--help"], sub)).toBe(0);
    expect(sub.stdout()).toContain("--source");
    expect(sub.stdout()).toContain("--mod-only");
    expect(sub.stdout()).toContain("--launchagent-only");
    expect(sub.stdout()).toContain("--reload");
  });

  test("installs mod as real files and LaunchAgent while preserving config.toml and personal prompts", async () => {
    const { env, home } = makeIsolatedHome();
    const { configPath, promptPath } = seedPersonalFiles(home);

    const io = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", REPO_ROOT, "--json"],
        io,
      ),
    ).toBe(0);

    const payload = JSON.parse(io.stdout()) as {
      readonly dry_run: boolean;
      readonly mod: { readonly created: readonly string[] };
      readonly launchagent: { readonly status: string };
    };
    expect(payload.dry_run).toBe(false);
    for (const file of [
      "main.js",
      "model.js",
      "views.js",
      "mod.json",
      "icons/github.svg",
    ]) {
      expect(payload.mod.created).toContain(file);
    }
    expect(payload.launchagent.status).toBe("created");

    const modDest = join(home, ".config", "herdr-app", "mods", "cockpit");
    const plistDest = join(
      home,
      "Library",
      "LaunchAgents",
      "com.sebastienelet.herdr-cockpit.plist",
    );
    expect(lstatSync(modDest).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(modDest, "main.js")).isSymbolicLink()).toBe(false);
    expect(lstatSync(plistDest).isSymbolicLink()).toBe(false);
    expect(existsSync(join(home, "Library", "Logs"))).toBe(true);
    expect(readFileSync(configPath, "utf8")).toBe(
      "paused = true\nmax_active = 2\n",
    );
    expect(readFileSync(promptPath, "utf8")).toBe(
      "Custom French prompt {{ticket.key}}",
    );
  });

  test("is idempotent on repeated installs and prunes stale files from mod directory", async () => {
    const { env, home } = makeIsolatedHome();
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", REPO_ROOT, "--json"],
        captureIo({ env }),
      ),
    ).toBe(0);

    const second = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", REPO_ROOT, "--json"],
        second,
      ),
    ).toBe(0);
    const secondPayload = JSON.parse(second.stdout()) as {
      readonly mod: {
        readonly created: readonly string[];
        readonly updated: readonly string[];
        readonly removed: readonly string[];
      };
      readonly launchagent: { readonly status: string };
    };
    expect(secondPayload.mod.created).toEqual([]);
    expect(secondPayload.mod.updated).toEqual([]);
    expect(secondPayload.mod.removed).toEqual([]);
    expect(secondPayload.launchagent.status).toBe("unchanged");

    const modDest = join(home, ".config", "herdr-app", "mods", "cockpit");
    writeFileSync(join(modDest, "stale-old-file.js"), "// stale\n");
    const pruneIo = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--source", REPO_ROOT, "--json"],
        pruneIo,
      ),
    ).toBe(0);
    const prunePayload = JSON.parse(pruneIo.stdout()) as {
      readonly mod: { readonly removed: readonly string[] };
    };
    expect(prunePayload.mod.removed).toContain("stale-old-file.js");
    expect(existsSync(join(modDest, "stale-old-file.js"))).toBe(false);
  });

  test("replaces directory and LaunchAgent symlinks without mutating symlink targets", async () => {
    const { env, home } = makeIsolatedHome();
    const fakeDotfiles = mkdtempSync(join(tmpdir(), "fake-dotfiles-"));
    const dotMod = join(fakeDotfiles, "mod");
    mkdirSync(dotMod, { recursive: true });
    writeFileSync(join(dotMod, "main.js"), "// old dotfiles mod\n");
    const dotPlist = join(fakeDotfiles, "agent.plist");
    writeFileSync(dotPlist, "<plist>old-dotfiles</plist>\n");

    const modDest = join(home, ".config", "herdr-app", "mods", "cockpit");
    mkdirSync(join(home, ".config", "herdr-app", "mods"), { recursive: true });
    symlinkSync(dotMod, modDest);
    const plistDest = join(
      home,
      "Library",
      "LaunchAgents",
      "com.sebastienelet.herdr-cockpit.plist",
    );
    mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
    symlinkSync(dotPlist, plistDest);

    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", REPO_ROOT, "--json"],
        captureIo({ env }),
      ),
    ).toBe(0);

    expect(lstatSync(modDest).isSymbolicLink()).toBe(false);
    expect(lstatSync(plistDest).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(dotMod, "main.js"), "utf8")).toBe(
      "// old dotfiles mod\n",
    );
    expect(readFileSync(dotPlist, "utf8")).toBe(
      "<plist>old-dotfiles</plist>\n",
    );
  });

  test("supports HERDR_APP_HOME isolation, direct mod directory with --mod-only, and --dry-run", async () => {
    const { env, home } = makeIsolatedHome();
    const previewHome = mkdtempSync(join(tmpdir(), "herdr-app-preview-"));
    const previewEnv = { ...env, HERDR_APP_HOME: previewHome };
    const modDir = join(REPO_ROOT, "mods", "cockpit");

    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--source", modDir, "--dry-run", "--json"],
        captureIo({ env: previewEnv }),
      ),
    ).toBe(0);
    expect(existsSync(join(previewHome, "mods", "cockpit"))).toBe(false);

    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--source", modDir, "--json"],
        captureIo({ env: previewEnv }),
      ),
    ).toBe(0);
    expect(existsSync(join(previewHome, "mods", "cockpit", "mod.json"))).toBe(
      true,
    );
    expect(
      existsSync(join(home, ".config", "herdr-app", "mods", "cockpit")),
    ).toBe(false);
    expect(
      existsSync(
        join(
          home,
          "Library",
          "LaunchAgents",
          "com.sebastienelet.herdr-cockpit.plist",
        ),
      ),
    ).toBe(false);
  });

  test("reloads LaunchAgent via launchctl when --reload is requested and fails closed on bootstrap error", async () => {
    const { env } = makeIsolatedHome();
    const calls: (readonly string[])[] = [];
    const okTool: RunTool = (argv) => {
      calls.push(argv);
      return Promise.resolve(
        argv[1] === "bootout"
          ? { code: 3, kind: "failed", stderr: "not loaded", stdout: "" }
          : { kind: "ok", stderr: "", stdout: "" },
      );
    };

    expect(
      await run(
        "herdr-cockpit",
        [
          "install",
          "--launchagent-only",
          "--source",
          REPO_ROOT,
          "--reload",
          "--json",
        ],
        captureIo({ env, runTool: okTool }),
      ),
    ).toBe(0);
    expect(calls.map((argv) => argv.slice(0, 2))).toEqual([
      ["launchctl", "bootout"],
      ["launchctl", "bootstrap"],
    ]);

    const failTool: RunTool = (argv) =>
      Promise.resolve({
        code: 5,
        kind: "failed",
        stderr: `failed ${argv.join(" ")}`,
        stdout: "",
      });
    const failIo = captureIo({ env, runTool: failTool });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--launchagent-only", "--source", REPO_ROOT, "--reload"],
        failIo,
      ),
    ).toBe(3);
    expect(failIo.stderr()).toContain("launchctl bootstrap");
  });

  test("fails closed on conflicting flags, missing source, or self-overwrite", async () => {
    const { env } = makeIsolatedHome();
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--launchagent-only"],
        captureIo({ env }),
      ),
    ).toBe(2);
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--reload"],
        captureIo({ env }),
      ),
    ).toBe(2);
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", join(tmpdir(), "definitely-missing-cockpit")],
        captureIo({ env }),
      ),
    ).toBe(2);
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--mod-only", "--source", REPO_ROOT],
        captureIo({ env: { ...env, HERDR_APP_HOME: REPO_ROOT } }),
      ),
    ).toBe(2);
  });

  test("replaces individual file symlinks via HERDR_COCKPIT_ASSETS_DIR and resolves packaged candidates", async () => {
    const { env, home } = makeIsolatedHome();
    const fakeDotfiles = mkdtempSync(join(tmpdir(), "fake-stow-files-"));
    const dotMain = join(fakeDotfiles, "main.js");
    writeFileSync(dotMain, "// stow target\n");

    const modDest = join(home, ".config", "herdr-app", "mods", "cockpit");
    mkdirSync(modDest, { recursive: true });
    symlinkSync(dotMain, join(modDest, "main.js"));

    const io = captureIo({
      env: { ...env, HERDR_COCKPIT_ASSETS_DIR: REPO_ROOT },
    });
    expect(await run("herdr-cockpit", ["install", "--mod-only"], io)).toBe(0);
    expect(lstatSync(join(modDest, "main.js")).isSymbolicLink()).toBe(false);
    expect(readFileSync(dotMain, "utf8")).toBe("// stow target\n");
    expect(io.stdout()).toContain("mod:");

    const missingPackaged = resolveAssets({
      candidates: [join(tmpdir(), "no-assets-here")],
      environment: {},
      includeLaunchAgent: false,
      includeMod: true,
      source: undefined,
    });
    expect(missingPackaged.ok).toBe(false);
  });
});

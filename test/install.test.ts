import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { RunTool } from "../src/process.ts";
import type { Sources } from "../src/tick/types.ts";
import { captureIo } from "./support.ts";
import { join } from "node:path";
import { resolveAssets } from "../src/install/assets.ts";
import { run } from "../src/cli.ts";
import { runWatch } from "../src/tick/watch.ts";
import { tmpdir } from "node:os";

const REPO_ROOT = join(import.meta.dir, "..");

const STUB_SOURCES: Sources = {
  getPullRequest: () => Promise.reject(new Error("unused")),
  listReviews: () => Promise.reject(new Error("unused")),
  listTickets: () => Promise.reject(new Error("unused")),
};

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
  readonly settingsPath: string;
  readonly keysPath: string;
  readonly otherLayoutPath: string;
  readonly stateFilePath: string;
} {
  const configDir = join(home, ".config", "herdr-cockpit");
  const promptsDir = join(configDir, "prompts", "default");
  const appHome = join(home, ".config", "herdr-app");
  const stateDir = join(appHome, "layouts", ".state");
  mkdirSync(promptsDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const configPath = join(configDir, "config.toml");
  const promptPath = join(promptsDir, "ticket.md");
  const settingsPath = join(appHome, "settings.json");
  const keysPath = join(appHome, "keys.json");
  const otherLayoutPath = join(appHome, "layouts", "main.json");
  const stateFilePath = join(stateDir, "cockpit-usage.json");
  writeFileSync(configPath, "paused = true\nmax_active = 2\n");
  writeFileSync(promptPath, "Custom French prompt {{ticket.key}}");
  writeFileSync(
    settingsPath,
    '{"theme":{"light":"stark-light","dark":"stark-dark"},"zoom":0.9}\n',
  );
  writeFileSync(keysPath, '{"global":{"cmd-k":"palette"}}\n');
  writeFileSync(otherLayoutPath, '{"id":"root","type":"row","title":"Main"}\n');
  writeFileSync(stateFilePath, '{"sidebar":{"px":280}}\n');
  return {
    configPath,
    keysPath,
    otherLayoutPath,
    promptPath,
    settingsPath,
    stateFilePath,
  };
}

function assertPersonalFilesPreserved(
  files: ReturnType<typeof seedPersonalFiles>,
): void {
  expect(readFileSync(files.configPath, "utf8")).toBe(
    "paused = true\nmax_active = 2\n",
  );
  expect(readFileSync(files.promptPath, "utf8")).toBe(
    "Custom French prompt {{ticket.key}}",
  );
  expect(readFileSync(files.settingsPath, "utf8")).toBe(
    '{"theme":{"light":"stark-light","dark":"stark-dark"},"zoom":0.9}\n',
  );
  expect(readFileSync(files.keysPath, "utf8")).toBe(
    '{"global":{"cmd-k":"palette"}}\n',
  );
  expect(readFileSync(files.otherLayoutPath, "utf8")).toBe(
    '{"id":"root","type":"row","title":"Main"}\n',
  );
  expect(readFileSync(files.stateFilePath, "utf8")).toBe(
    '{"sidebar":{"px":280}}\n',
  );
}

function seedDotfilesSymlinks(home: string): {
  readonly dotMod: string;
  readonly dotLayout: string;
  readonly dotPlist: string;
  readonly customLayout: string;
  readonly modDest: string;
  readonly layoutDest: string;
  readonly plistDest: string;
} {
  const fakeDotfiles = mkdtempSync(join(tmpdir(), "fake-dotfiles-"));
  const dotMod = join(fakeDotfiles, "mod");
  const dotLayout = join(fakeDotfiles, "cockpit-usage.json");
  const dotPlist = join(fakeDotfiles, "agent.plist");
  mkdirSync(dotMod, { recursive: true });
  writeFileSync(join(dotMod, "main.js"), "// old dotfiles mod\n");
  writeFileSync(
    dotLayout,
    '{"id":"root","type":"row","title":"Old Dotfiles Layout"}\n',
  );
  writeFileSync(dotPlist, "<plist>old-dotfiles</plist>\n");

  const appHome = join(home, ".config", "herdr-app");
  const modDest = join(appHome, "mods", "cockpit");
  const layoutDest = join(appHome, "layouts", "cockpit-usage.json");
  const customLayout = join(appHome, "layouts", "personal.json");
  const plistDest = join(
    home,
    "Library",
    "LaunchAgents",
    "com.sebastienelet.herdr-cockpit.plist",
  );
  for (const dir of [
    join(appHome, "mods"),
    join(appHome, "layouts"),
    join(home, "Library", "LaunchAgents"),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  symlinkSync(dotMod, modDest);
  symlinkSync(dotLayout, layoutDest);
  writeFileSync(customLayout, '{"id":"root","type":"row","title":"Mine"}\n');
  symlinkSync(dotPlist, plistDest);
  return {
    customLayout,
    dotLayout,
    dotMod,
    dotPlist,
    layoutDest,
    modDest,
    plistDest,
  };
}

function assertCanonicalLayoutFile(layoutDest: string): void {
  expect(lstatSync(layoutDest).isSymbolicLink()).toBe(false);
  expect(readFileSync(layoutDest, "utf8")).toBe(
    readFileSync(join(REPO_ROOT, "layouts", "cockpit-usage.json"), "utf8"),
  );
  const parsed = JSON.parse(readFileSync(layoutDest, "utf8")) as Record<
    string,
    unknown
  >;
  expect(parsed.title).toBe("Cockpit + Usage");
  expect(parsed.theme).toBeUndefined();
  expect(parsed.zoom).toBeUndefined();
}

function setupBrewUpgradeFixture(): {
  readonly oldExec: string;
  readonly upgrade: () => void;
  readonly v4Layout: string;
  readonly v5Layout: string;
} {
  const brewRoot = mkdtempSync(join(tmpdir(), "fake-homebrew-"));
  const v4Cellar = join(brewRoot, "Cellar", "herdr-cockpit", "0.4.0");
  const v5Cellar = join(brewRoot, "Cellar", "herdr-cockpit", "0.5.0");
  const oldExec = join(v4Cellar, "bin", "herdr-cockpit");
  const v4Layout = '{"id":"root","type":"row","title":"Cockpit + Usage"}\n';
  const v5Layout =
    '{"id":"root","type":"row","title":"Cockpit + Usage","version":5}\n';
  mkdirSync(join(v4Cellar, "bin"), { recursive: true });
  mkdirSync(join(v4Cellar, "share", "herdr-cockpit", "layouts"), {
    recursive: true,
  });
  mkdirSync(join(v5Cellar, "share", "herdr-cockpit", "layouts"), {
    recursive: true,
  });
  mkdirSync(join(brewRoot, "opt"), { recursive: true });
  writeFileSync(oldExec, "");
  writeFileSync(
    join(v4Cellar, "share", "herdr-cockpit", "layouts", "cockpit-usage.json"),
    v4Layout,
  );
  writeFileSync(
    join(v5Cellar, "share", "herdr-cockpit", "layouts", "cockpit-usage.json"),
    v5Layout,
  );
  const optLink = join(brewRoot, "opt", "herdr-cockpit");
  symlinkSync(v4Cellar, optLink);
  return {
    oldExec,
    upgrade: (): void => {
      unlinkSync(optLink);
      symlinkSync(v5Cellar, optLink);
    },
    v4Layout,
    v5Layout,
  };
}

function runSingleWatchCycle(
  io: ReturnType<typeof captureIo>,
  execPath?: string,
): Promise<number> {
  return runWatch(
    {
      checkCore: () => false,
      execPath,
      intervalMs: 1000,
      maxCycles: 1,
      sleep: () => Promise.resolve(),
    },
    STUB_SOURCES,
    io,
  );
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
    expect(sub.stdout()).toContain("--layout-only");
    expect(sub.stdout()).toContain("--launchagent-only");
    expect(sub.stdout()).toContain("--reload");
  });

  test("installs mod, layout, and LaunchAgent as real files while preserving personal settings and other layouts", async () => {
    const { env, home } = makeIsolatedHome();
    const personal = seedPersonalFiles(home);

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
      readonly layout: { readonly status: string };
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
    expect(payload.layout.status).toBe("created");
    expect(payload.launchagent.status).toBe("created");

    const appHome = join(home, ".config", "herdr-app");
    const plistDest = join(
      home,
      "Library",
      "LaunchAgents",
      "com.sebastienelet.herdr-cockpit.plist",
    );
    expect(lstatSync(join(appHome, "mods", "cockpit")).isSymbolicLink()).toBe(
      false,
    );
    assertCanonicalLayoutFile(join(appHome, "layouts", "cockpit-usage.json"));
    expect(lstatSync(plistDest).isSymbolicLink()).toBe(false);
    expect(existsSync(join(home, "Library", "Logs"))).toBe(true);
    assertPersonalFilesPreserved(personal);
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
      readonly layout: { readonly status: string };
      readonly launchagent: { readonly status: string };
    };
    expect(secondPayload.mod.created).toEqual([]);
    expect(secondPayload.mod.updated).toEqual([]);
    expect(secondPayload.mod.removed).toEqual([]);
    expect(secondPayload.layout.status).toBe("unchanged");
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

  test("replaces mod, layout, and LaunchAgent symlinks without mutating symlink targets or sibling layouts", async () => {
    const { env, home } = makeIsolatedHome();
    const seeded = seedDotfilesSymlinks(home);

    const io = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--source", REPO_ROOT, "--json"],
        io,
      ),
    ).toBe(0);
    const payload = JSON.parse(io.stdout()) as {
      readonly layout: { readonly status: string };
      readonly launchagent: { readonly status: string };
    };
    expect(payload.layout.status).toBe("replaced_symlink");
    expect(payload.launchagent.status).toBe("replaced_symlink");
    expect(lstatSync(seeded.modDest).isSymbolicLink()).toBe(false);
    expect(lstatSync(seeded.layoutDest).isSymbolicLink()).toBe(false);
    expect(lstatSync(seeded.plistDest).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(seeded.dotMod, "main.js"), "utf8")).toBe(
      "// old dotfiles mod\n",
    );
    expect(readFileSync(seeded.dotLayout, "utf8")).toBe(
      '{"id":"root","type":"row","title":"Old Dotfiles Layout"}\n',
    );
    expect(readFileSync(seeded.customLayout, "utf8")).toBe(
      '{"id":"root","type":"row","title":"Mine"}\n',
    );
    expect(readFileSync(seeded.dotPlist, "utf8")).toBe(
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
      includeLayout: false,
      includeMod: true,
      source: undefined,
    });
    expect(missingPackaged.ok).toBe(false);

    const builtinPackaged = resolveAssets({
      candidates: [join(tmpdir(), "no-assets-here")],
      environment: {},
      includeLaunchAgent: false,
      includeLayout: true,
      includeMod: false,
      source: undefined,
    });
    expect(builtinPackaged.ok).toBe(true);
    if (builtinPackaged.ok) {
      expect(builtinPackaged.assets.layoutSource).toBe("builtin");
      expect(builtinPackaged.assets.layoutContent).toContain("Cockpit + Usage");
    }
  });

  test("supports --layout-only with direct file, layouts dir, broken symlinks, and --dry-run", async () => {
    const { env, home } = makeIsolatedHome();
    const previewHome = mkdtempSync(join(tmpdir(), "herdr-layout-preview-"));
    const previewEnv = { ...env, HERDR_APP_HOME: previewHome };
    const layoutFile = join(REPO_ROOT, "layouts", "cockpit-usage.json");
    const destFile = join(previewHome, "layouts", "cockpit-usage.json");

    expect(
      await run(
        "herdr-cockpit",
        [
          "install",
          "--layout-only",
          "--source",
          layoutFile,
          "--dry-run",
          "--json",
        ],
        captureIo({ env: previewEnv }),
      ),
    ).toBe(0);
    expect(existsSync(destFile)).toBe(false);

    const danglingTarget = join(tmpdir(), `missing-dotfile-${Date.now()}.json`);
    mkdirSync(join(previewHome, "layouts"), { recursive: true });
    symlinkSync(danglingTarget, destFile);

    const fromFileIo = captureIo({ env: previewEnv });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", layoutFile, "--json"],
        fromFileIo,
      ),
    ).toBe(0);
    const fromFileReport = JSON.parse(fromFileIo.stdout()) as {
      readonly mod: unknown;
      readonly layout: { readonly status: string };
      readonly launchagent: unknown;
    };
    expect([
      fromFileReport.mod,
      fromFileReport.launchagent,
      fromFileReport.layout.status,
    ]).toEqual([null, null, "replaced_symlink"]);
    expect(lstatSync(destFile).isSymbolicLink()).toBe(false);
    expect(existsSync(danglingTarget)).toBe(false);
    expect(existsSync(join(home, ".config", "herdr-app", "layouts"))).toBe(
      false,
    );

    const fromDirIo = captureIo({ env: previewEnv });
    expect(
      await run(
        "herdr-cockpit",
        [
          "install",
          "--layout-only",
          "--source",
          join(REPO_ROOT, "layouts"),
          "--json",
        ],
        fromDirIo,
      ),
    ).toBe(0);
    expect(
      (
        JSON.parse(fromDirIo.stdout()) as {
          readonly layout: { readonly status: string };
        }
      ).layout.status,
    ).toBe("unchanged");
  });

  test("fails closed on --layout-only flag conflicts and invalid JSON", async () => {
    const { env } = makeIsolatedHome();
    for (const argv of [
      ["install", "--layout-only", "--mod-only"],
      ["install", "--layout-only", "--launchagent-only"],
      ["install", "--layout-only", "--reload"],
    ]) {
      expect(await run("herdr-cockpit", argv, captureIo({ env }))).toBe(2);
    }

    const badSource = mkdtempSync(join(tmpdir(), "bad-layout-src-"));
    mkdirSync(join(badSource, "layouts"), { recursive: true });
    writeFileSync(
      join(badSource, "layouts", "cockpit-usage.json"),
      "{not valid json",
    );
    const badJsonIo = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", badSource],
        badJsonIo,
      ),
    ).toBe(2);
    expect(badJsonIo.stderr()).toContain("layout");
  });

  test("fails closed on non-file layout destination and self-overwrite while allowing symlink migration", async () => {
    const { env, home } = makeIsolatedHome();
    mkdirSync(
      join(home, ".config", "herdr-app", "layouts", "cockpit-usage.json"),
      { recursive: true },
    );
    const dirIo = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        dirIo,
      ),
    ).toBe(2);
    expect(dirIo.stderr()).toContain("not a file");

    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        captureIo({ env: { ...env, HERDR_APP_HOME: REPO_ROOT } }),
      ),
    ).toBe(2);

    const selfLinkHome = mkdtempSync(join(tmpdir(), "self-link-layout-"));
    const selfLinkDest = join(selfLinkHome, "layouts", "cockpit-usage.json");
    mkdirSync(join(selfLinkHome, "layouts"), { recursive: true });
    symlinkSync(join(REPO_ROOT, "layouts", "cockpit-usage.json"), selfLinkDest);
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT, "--json"],
        captureIo({ env: { ...env, HERDR_APP_HOME: selfLinkHome } }),
      ),
    ).toBe(0);
    expect(lstatSync(selfLinkDest).isSymbolicLink()).toBe(false);
  });

  test("cockpit-tick watch auto-syncs layout after simulated brew upgrade and migrates dotfiles symlink safely", async () => {
    const { env, home } = makeIsolatedHome();
    const brew = setupBrewUpgradeFixture();
    const personal = seedPersonalFiles(home);
    const dotLayout = join(
      mkdtempSync(join(tmpdir(), "watch-dotfiles-")),
      "cockpit-usage.json",
    );
    writeFileSync(dotLayout, '{"id":"root","type":"row","title":"Dotfiles"}\n');
    const layoutDest = join(
      home,
      ".config",
      "herdr-app",
      "layouts",
      "cockpit-usage.json",
    );
    symlinkSync(dotLayout, layoutDest);

    const firstIo = captureIo({ env });
    await runSingleWatchCycle(firstIo, brew.oldExec);
    expect([
      lstatSync(layoutDest).isSymbolicLink(),
      readFileSync(layoutDest, "utf8"),
      readFileSync(dotLayout, "utf8"),
    ]).toEqual([
      false,
      brew.v4Layout,
      '{"id":"root","type":"row","title":"Dotfiles"}\n',
    ]);
    expect(firstIo.stdout()).toContain("replaced_symlink");

    const unchangedIo = captureIo({ env });
    await runSingleWatchCycle(unchangedIo, brew.oldExec);
    expect(unchangedIo.stdout()).toBe("");

    brew.upgrade();

    const upgradedIo = captureIo({ env });
    await runSingleWatchCycle(upgradedIo, brew.oldExec);
    expect(readFileSync(layoutDest, "utf8")).toBe(brew.v5Layout);
    expect(upgradedIo.stdout()).toContain("updated");
    assertPersonalFilesPreserved(personal);
  });

  test("cockpit-tick watch skips layout sync without explicit home or cockpit install and creates layout when mod exists", async () => {
    const emptyEnvIo = captureIo();
    expect(await runSingleWatchCycle(emptyEnvIo)).toBe(0);
    expect(emptyEnvIo.stdout()).toBe("");
    expect(emptyEnvIo.stderr()).toBe("");

    const { env, home } = makeIsolatedHome();
    expect(await runSingleWatchCycle(captureIo({ env }))).toBe(0);
    expect(existsSync(join(home, ".config", "herdr-app"))).toBe(false);

    mkdirSync(join(home, ".config", "herdr-app", "mods", "cockpit"), {
      recursive: true,
    });
    const modInstalledIo = captureIo({
      env: { ...env, HERDR_COCKPIT_ASSETS_DIR: REPO_ROOT },
    });
    expect(await runSingleWatchCycle(modInstalledIo)).toBe(0);
    expect(
      existsSync(
        join(home, ".config", "herdr-app", "layouts", "cockpit-usage.json"),
      ),
    ).toBe(true);
    expect(modInstalledIo.stdout()).toContain("created");
  });

  test("cockpit-tick watch logs layout sync errors without throwing and text install prints layout line", async () => {
    const brokenHome = makeIsolatedHome();
    mkdirSync(
      join(
        brokenHome.home,
        ".config",
        "herdr-app",
        "layouts",
        "cockpit-usage.json",
      ),
      { recursive: true },
    );
    const brokenIo = captureIo({
      env: { ...brokenHome.env, HERDR_COCKPIT_ASSETS_DIR: REPO_ROOT },
    });
    expect(await runSingleWatchCycle(brokenIo)).toBe(0);
    expect(brokenIo.stderr()).toContain("not a file");

    const textIo = captureIo({ env: makeIsolatedHome().env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        textIo,
      ),
    ).toBe(0);
    expect(textIo.stdout()).toContain("layout:");
  });

  test("refuses to write through symlinked layouts directory in install and watch", async () => {
    const { env, home } = makeIsolatedHome();
    const dotLayoutsDir = mkdtempSync(join(tmpdir(), "dotfiles-layouts-dir-"));
    const dotLayout = join(dotLayoutsDir, "cockpit-usage.json");
    const originalDotContent =
      '{"id":"root","type":"row","title":"Tracked Dotfile"}\n';
    writeFileSync(dotLayout, originalDotContent);

    const appHome = join(home, ".config", "herdr-app");
    mkdirSync(appHome, { recursive: true });
    const layoutsLink = join(appHome, "layouts");
    symlinkSync(dotLayoutsDir, layoutsLink);

    const dryRunIo = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT, "--dry-run"],
        dryRunIo,
      ),
    ).toBe(2);
    expect(dryRunIo.stderr()).toContain("symlink");

    const installIo = captureIo({ env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        installIo,
      ),
    ).toBe(2);
    expect(installIo.stderr()).toContain("symlink");

    const watchIo = captureIo({
      env: { ...env, HERDR_COCKPIT_ASSETS_DIR: REPO_ROOT },
    });
    expect(await runSingleWatchCycle(watchIo)).toBe(0);
    expect(watchIo.stderr()).toContain("symlink");
    expect([
      lstatSync(layoutsLink).isSymbolicLink(),
      readFileSync(dotLayout, "utf8"),
    ]).toEqual([true, originalDotContent]);
  });

  test("refuses to write through symlinked app home or non-directory layouts parent", async () => {
    const { env } = makeIsolatedHome();
    const dotAppDir = mkdtempSync(join(tmpdir(), "dotfiles-app-dir-"));
    const dotAppLayout = join(dotAppDir, "layouts", "cockpit-usage.json");
    const originalDotContent =
      '{"id":"root","type":"row","title":"Tracked Dotfile"}\n';
    mkdirSync(join(dotAppDir, "layouts"), { recursive: true });
    writeFileSync(dotAppLayout, originalDotContent);

    const symlinkedAppHome = join(
      mkdtempSync(join(tmpdir(), "symlinked-app-parent-")),
      "herdr-app",
    );
    symlinkSync(dotAppDir, symlinkedAppHome);
    const symlinkedAppIo = captureIo({
      env: { ...env, HERDR_APP_HOME: `${symlinkedAppHome}/` },
    });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        symlinkedAppIo,
      ),
    ).toBe(2);
    expect(symlinkedAppIo.stderr()).toContain("symlink");
    expect(readFileSync(dotAppLayout, "utf8")).toBe(originalDotContent);

    const fileParentHome = makeIsolatedHome();
    mkdirSync(join(fileParentHome.home, ".config", "herdr-app"), {
      recursive: true,
    });
    writeFileSync(
      join(fileParentHome.home, ".config", "herdr-app", "layouts"),
      "not a directory\n",
    );
    const fileParentIo = captureIo({ env: fileParentHome.env });
    expect(
      await run(
        "herdr-cockpit",
        ["install", "--layout-only", "--source", REPO_ROOT],
        fileParentIo,
      ),
    ).toBe(2);
    expect(fileParentIo.stderr()).toContain("not a directory");
  });
});

import { EXIT, parseRepo } from "../contracts.ts";
import {
  type QuickLaunchAgent,
  canonicalPath,
  launchAgentInApp,
  resolveQuickLaunchArgv,
} from "./herdr-app-launch.ts";
import { expandHome, resolvePaths } from "../paths.ts";
import type { Io } from "../tool.ts";
import type { Repo } from "../contracts.ts";
import { ensureWorktree } from "../wt/ensure.ts";
import { loadConfig } from "../config.ts";
import { parseCliFlags } from "./activity-cli.ts";
import { resolveRepo } from "../wt/git.ts";
import { statSync } from "node:fs";

const HEX_BYTES = 2;
const BYTE_HEX_LEN = 2;
const RADIX_HEX = 16;

type QuickLaunchMode = "main" | "worktree";

interface QuickLaunchCommand {
  readonly agent: QuickLaunchAgent;
  readonly branch?: string | undefined;
  readonly folder?: string | undefined;
  readonly label?: string | undefined;
  readonly mode: QuickLaunchMode;
  readonly prompt?: string | undefined;
  readonly repo?: Repo | undefined;
  readonly space?: string | undefined;
}

const QUICK_LAUNCH_VALUE_FLAGS = new Set([
  "--agent",
  "--branch",
  "--folder",
  "--label",
  "--mode",
  "--prompt",
  "--repo",
  "--space",
]);

function parseAgent(raw: string | undefined): QuickLaunchAgent | null {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (normalized === "codex") {
    return "codex";
  }
  return normalized === "agy" || normalized === "antigravity" ? "agy" : null;
}

function parseMode(raw: string | undefined): QuickLaunchMode | null {
  if (raw === undefined) {
    return "main";
  }
  const normalized = raw.trim().toLowerCase();
  return normalized === "main" || normalized === "worktree" ? normalized : null;
}

function nonEmptyTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function parseQuickLaunchFlags(
  flags: readonly string[],
): QuickLaunchCommand | null {
  const parsed = parseCliFlags(flags, QUICK_LAUNCH_VALUE_FLAGS);
  if (parsed === null) {
    return null;
  }
  const agent = parseAgent(parsed.get("--agent"));
  const mode = parseMode(parsed.get("--mode"));
  const rawRepo = parsed.get("--repo");
  const folder = nonEmptyTrimmed(parsed.get("--folder"));
  const repo = rawRepo === undefined ? undefined : (parseRepo(rawRepo) ?? null);
  if (
    agent === null ||
    mode === null ||
    repo === null ||
    (repo === undefined && folder === undefined)
  ) {
    return null;
  }
  return {
    agent,
    branch: nonEmptyTrimmed(parsed.get("--branch")),
    folder,
    label: nonEmptyTrimmed(parsed.get("--label")),
    mode,
    prompt: nonEmptyTrimmed(parsed.get("--prompt")),
    repo,
    space: nonEmptyTrimmed(parsed.get("--space")),
  };
}

function isExistingDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function makeQuickBranch(now: Readonly<Date>): string {
  const compact = now
    .toISOString()
    .replaceAll(/[-:]/gu, "")
    .replace("T", "-")
    .replace(/\.\d+Z$/u, "");
  const bytes = new Uint8Array(HEX_BYTES);
  crypto.getRandomValues(bytes);
  const hex = [...bytes]
    .map((byte) => byte.toString(RADIX_HEX).padStart(BYTE_HEX_LEN, "0"))
    .join("");
  return `quick-${compact}-${hex}`;
}

function resolveProjectFolder(
  command: QuickLaunchCommand,
  io: Io,
):
  | { readonly ok: true; readonly folder: string }
  | { readonly ok: false; readonly code: number; readonly error: string } {
  if (command.folder !== undefined) {
    const expanded = expandHome(command.folder, io.env);
    return isExistingDirectory(expanded)
      ? { folder: canonicalPath(expanded), ok: true }
      : {
          code: EXIT.usage,
          error: `folder does not exist: ${expanded}`,
          ok: false,
        };
  }
  const loaded = loadConfig(resolvePaths(io.env).config);
  if (!loaded.ok) {
    return { code: EXIT.usage, error: loaded.error, ok: false };
  }
  const repoConfig =
    command.repo === undefined
      ? undefined
      : loaded.config.repos.get(command.repo);
  if (repoConfig === undefined) {
    return {
      code: EXIT.usage,
      error: `${command.repo ?? "repo"} is not configured`,
      ok: false,
    };
  }
  const expanded = expandHome(repoConfig.checkout, io.env);
  return isExistingDirectory(expanded)
    ? { folder: canonicalPath(expanded), ok: true }
    : {
        code: EXIT.usage,
        error: `checkout does not exist: ${expanded}`,
        ok: false,
      };
}

async function resolveTargetDirectory(
  command: QuickLaunchCommand,
  projectFolder: string,
  io: Io,
): Promise<
  | {
      readonly ok: true;
      readonly cwd: string;
      readonly branch: string | null;
      readonly createdWorktree: boolean;
    }
  | { readonly ok: false; readonly code: number; readonly error: string }
> {
  if (command.mode === "main") {
    const repoInfo = await resolveRepo(projectFolder, io);
    return {
      branch: null,
      createdWorktree: false,
      cwd:
        typeof repoInfo === "string"
          ? projectFolder
          : canonicalPath(repoInfo.main),
      ok: true,
    };
  }
  const branch = command.branch ?? makeQuickBranch(io.now());
  const ensured = await ensureWorktree(
    { branch, checkout: projectFolder, kind: "branch", repo: command.repo },
    io,
  );
  if (!ensured.ok) {
    return {
      code: ensured.code === "conflict" ? EXIT.conflict : EXIT.source,
      error: ensured.message,
      ok: false,
    };
  }
  return {
    branch,
    createdWorktree: ensured.created,
    cwd: ensured.path,
    ok: true,
  };
}

async function runQuickLaunch(
  command: QuickLaunchCommand,
  io: Io,
): Promise<number> {
  const folderResult = resolveProjectFolder(command, io);
  if (!folderResult.ok) {
    io.err(`cockpit-tick: ${folderResult.error}\n`);
    return folderResult.code;
  }
  const target = await resolveTargetDirectory(command, folderResult.folder, io);
  if (!target.ok) {
    io.err(`cockpit-tick: ${target.error}\n`);
    return target.code;
  }
  const argv = await resolveQuickLaunchArgv(command.agent, io);
  const launched = await launchAgentInApp(
    {
      argv,
      cwd: target.cwd,
      label: command.mode === "worktree" ? undefined : command.label,
      spaceId: command.mode === "worktree" ? undefined : command.space,
      task: command.prompt,
    },
    io,
  );
  if (!launched.ok) {
    io.err(`cockpit-tick: ${launched.error}\n`);
    return EXIT.source;
  }
  io.out(
    `${JSON.stringify({
      agent: command.agent,
      argv,
      branch: target.branch,
      created_space: launched.createdSpace,
      created_worktree: target.createdWorktree,
      cwd: target.cwd,
      mode: command.mode,
      prompt_provided: command.prompt !== undefined,
      space_id: launched.spaceId,
      tab_id: launched.tabId,
      terminal_id: launched.terminalId,
      v: 1,
    })}\n`,
  );
  return EXIT.ok;
}

export type { QuickLaunchAgent } from "./herdr-app-launch.ts";
export type { QuickLaunchCommand, QuickLaunchMode };
export { parseQuickLaunchFlags, runQuickLaunch };

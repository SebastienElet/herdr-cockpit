import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { dirname } from "node:path";

const FILE_MODE = 0o644;
const RANDOM_HEX_BYTES = 4;
const HEX_RADIX = 16;
const BYTE_PAD = 2;

type LaunchAgentStatus =
  | "created"
  | "updated"
  | "replaced_symlink"
  | "unchanged";

interface LaunchAgentReport {
  readonly destination: string;
  readonly source: string;
  readonly status: LaunchAgentStatus;
  readonly reloaded: boolean;
}

type LaunchAgentResult =
  | { readonly ok: true; readonly report: LaunchAgentReport }
  | { readonly ok: false; readonly error: string };

function safeLstat(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function tempSiblingPath(destination: string): string {
  const bytes = new Uint8Array(RANDOM_HEX_BYTES);
  crypto.getRandomValues(bytes);
  const suffix = [...bytes]
    .map((byte) => byte.toString(HEX_RADIX).padStart(BYTE_PAD, "0"))
    .join("");
  return `${destination}.tmp-${process.pid}-${suffix}`;
}

function copyFileAtomic(sourceFile: string, destinationFile: string): void {
  const temp = tempSiblingPath(destinationFile);
  try {
    copyFileSync(sourceFile, temp);
    chmodSync(temp, FILE_MODE);
    renameSync(temp, destinationFile);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function writeTextAtomic(destinationFile: string, content: string): void {
  const temp = tempSiblingPath(destinationFile);
  try {
    writeFileSync(temp, content, "utf8");
    chmodSync(temp, FILE_MODE);
    renameSync(temp, destinationFile);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function classifyLaunchAgent(
  destinationPath: string,
  plistContent: string,
): LaunchAgentStatus | "not_file" {
  const stat = safeLstat(destinationPath);
  if (stat === null) {
    return "created";
  }
  if (stat.isSymbolicLink()) {
    return "replaced_symlink";
  }
  if (!stat.isFile()) {
    return "not_file";
  }
  return readFileSync(destinationPath, "utf8") === plistContent
    ? "unchanged"
    : "updated";
}

function syncLaunchAgent(
  input: Readonly<{
    plistContent: string;
    source: string;
    destinationPath: string;
    logsDirectory: string;
    dryRun: boolean;
  }>,
): LaunchAgentResult {
  const status = classifyLaunchAgent(input.destinationPath, input.plistContent);
  if (status === "not_file") {
    return {
      error: `LaunchAgent destination is not a file: ${input.destinationPath}`,
      ok: false,
    };
  }
  if (!input.dryRun) {
    mkdirSync(dirname(input.destinationPath), { recursive: true });
    mkdirSync(input.logsDirectory, { recursive: true });
    if (status !== "unchanged") {
      writeTextAtomic(input.destinationPath, input.plistContent);
    }
  }
  return {
    ok: true,
    report: {
      destination: input.destinationPath,
      reloaded: false,
      source: input.source,
      status,
    },
  };
}

export type { LaunchAgentReport, LaunchAgentResult, LaunchAgentStatus };
export { copyFileAtomic, safeLstat, syncLaunchAgent, writeTextAtomic };

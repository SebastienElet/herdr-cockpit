import {
  chmodSync,
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  writeSync,
} from "node:fs";
import type { Repo } from "../contracts.ts";
import { join } from "node:path";

const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;
const HEX_BYTES = 3;
const RADIX_HEX = 16;
const BYTE_HEX_LEN = 2;
const JSON_INDENT = 2;

function makeBatchId(now: Readonly<Date>): string {
  const iso = now
    .toISOString()
    .replaceAll(/[-:]/gu, "")
    .replace(/\.\d+Z$/u, "Z");
  const bytes = new Uint8Array(HEX_BYTES);
  crypto.getRandomValues(bytes);
  const hex = [...bytes]
    .map((byte) => byte.toString(RADIX_HEX).padStart(BYTE_HEX_LEN, "0"))
    .join("");
  return `arb-${iso}-${hex}`;
}

function writePrivateJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { mode: PRIVATE_DIRECTORY, recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  const fd = openSync(temp, "w", PRIVATE_FILE);
  try {
    writeSync(fd, `${JSON.stringify(value, null, JSON_INDENT)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
  chmodSync(path, PRIVATE_FILE);
}

function buildArbitratorPrompt(
  batchId: string,
  repo: Repo,
  files: Readonly<{ requestPath: string; proposalPath: string }>,
): string {
  return [
    `Read-only arbitrator mode (With confirmation) for repository ${repo} (batch ${batchId}).`,
    `Read only ${files.requestPath}.`,
    `Write your sourced proposals (date YYYY-MM-DD) to ${files.proposalPath} using schema v1.`,
    "Constraints: do not reply to any hc terminal, do not modify Git or inbox.md, do not approve any CLI permission or trust dialog, and do not mix any other repository.",
  ].join("\n");
}

export { buildArbitratorPrompt, makeBatchId, writePrivateJson };

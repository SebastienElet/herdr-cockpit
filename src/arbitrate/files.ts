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
    `Mode arbitre en lecture seule (Avec validation) pour le dépôt ${repo} (batch ${batchId}).`,
    `Lis uniquement ${files.requestPath}.`,
    `Écris tes propositions sourcées (date YYYY-MM-DD) dans ${files.proposalPath} au schéma v1.`,
    "Contraintes : ne réponds à aucun terminal hc, ne modifie ni Git ni inbox.md, n'approuve aucune permission CLI ni trust dialog, ne mélange aucun autre dépôt.",
  ].join("\n");
}

export { buildArbitratorPrompt, makeBatchId, writePrivateJson };

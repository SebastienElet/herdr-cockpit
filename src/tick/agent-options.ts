import type { StateAgentOption } from "./types.ts";
import { z } from "zod";

const MAX_FULL_BODY_LEN = 4000;
const MAX_AGENT_OPTIONS = 20;
const MIN_AGENT_OPTIONS = 2;
const MAX_OPTION_KEY_LEN = 8;
const MAX_OPTION_LABEL_LEN = 1000;
const MAX_OPTION_VALUE_LEN = 500;
const FIRST_NUMBER_KEY = 1;
const LETTER_A_CODE = 65;

const NUMBERED_LINE_RE =
  /^\s*(?:[-*•]\s+)?(?:\*\*)?(?:\[(?<bracket>[1-9][0-9]*)\]|(?<num>[1-9][0-9]*)[.)])(?:\*\*)?\s+(?<label>\S.*)$/u;
const LETTERED_LINE_RE =
  /^\s*(?:[-*•]\s+)?(?:\*\*)?(?:Option\s+(?<optLetter>[A-Za-z])(?:\s*\([^)]*\))?\s*[:\-–—]|\s*\[(?<bracketLetter>[A-Z])\]|(?<letter>[A-Z])[.):\-–—])(?:\*\*)?\s+(?<label>\S.*)$/iu;
const INLINE_OPTION_RE =
  /\bOption\s+(?<key>[A-Za-z]|[1-9][0-9]*)(?:\s*\([^)]*\))?(?<sep>\s*[:\-–—]\s*|\s+)(?<text>[^;.\n]+?)(?=(?:\s*[;.\n]\s*|\s*$))/giu;

const rawAgentOptionSchema = z.union([
  z.string().min(1),
  z
    .object({
      key: z.string().nullable().optional(),
      label: z.string().min(1),
      value: z.string().nullable().optional(),
    })
    .readonly(),
]);

type RawAgentOption = z.infer<typeof rawAgentOptionSchema>;

function collapseSpaces(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}

function capText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return maxLength <= 1
    ? value.slice(0, maxLength)
    : `${value.slice(0, maxLength - 1).trimEnd()}…`;
}

function preserveMultilineText(
  value: string,
  maxLength = MAX_FULL_BODY_LEN,
): string {
  const normalized = value
    .replaceAll(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replaceAll(/[ \t]+$/gu, ""))
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
  return capText(normalized, maxLength);
}

function buildOption(
  key: string,
  label: string,
  value: string,
): StateAgentOption | null {
  const cleanLabel = capText(collapseSpaces(label), MAX_OPTION_LABEL_LEN);
  const cleanValue = capText(collapseSpaces(value), MAX_OPTION_VALUE_LEN);
  if (cleanLabel === "" || cleanValue === "") {
    return null;
  }
  const cleanKey = capText(collapseSpaces(key), MAX_OPTION_KEY_LEN);
  return {
    ...(cleanKey === "" ? {} : { key: cleanKey }),
    label: cleanLabel,
    value: cleanValue,
  };
}

function normalizeRawAgentOptions(
  raw: readonly RawAgentOption[] | undefined,
): readonly StateAgentOption[] | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  const normalized: StateAgentOption[] = [];
  for (const entry of raw) {
    if (normalized.length >= MAX_AGENT_OPTIONS) {
      break;
    }
    const rawLabel = typeof entry === "string" ? entry : entry.label;
    const rawKey = typeof entry === "string" ? "" : (entry.key ?? "");
    const rawValue =
      typeof entry === "string" ? rawLabel : (entry.value ?? rawLabel);
    const option = buildOption(rawKey, rawLabel, rawValue);
    if (option !== null) {
      normalized.push(option);
    }
  }
  return normalized.length > 0 ? normalized : undefined;
}

function isSequentialKeys(
  keys: readonly string[],
  kind: "letter" | "number",
): boolean {
  if (keys.length < MIN_AGENT_OPTIONS) {
    return false;
  }
  return keys.every((entry, index) => {
    const expected =
      kind === "number"
        ? String(FIRST_NUMBER_KEY + index)
        : String.fromCodePoint(LETTER_A_CODE + index);
    return entry === expected;
  });
}

function parseLineOptions(
  lines: readonly string[],
  kind: "letter" | "number",
): StateAgentOption[] {
  const found: StateAgentOption[] = [];
  const keys: string[] = [];
  const pattern = kind === "number" ? NUMBERED_LINE_RE : LETTERED_LINE_RE;
  for (const line of lines) {
    const groups = pattern.exec(line)?.groups;
    if (groups !== undefined && found.length < MAX_AGENT_OPTIONS) {
      const rawKey =
        kind === "number"
          ? (groups.bracket ?? groups.num ?? "")
          : (groups.optLetter ?? groups.bracketLetter ?? groups.letter ?? "");
      const rawLabel = groups.label ?? "";
      const key = kind === "letter" ? rawKey.toUpperCase() : rawKey;
      const value =
        kind === "number"
          ? `${key}. ${rawLabel}`
          : `Option ${key}: ${rawLabel}`;
      const option = buildOption(key, rawLabel, value);
      if (option !== null) {
        found.push(option);
        keys.push(key);
      }
    }
  }
  return isSequentialKeys(keys, kind) ? found : [];
}

function parseInlineOptions(text: string): StateAgentOption[] {
  const found: StateAgentOption[] = [];
  const keys: string[] = [];
  for (const match of text.matchAll(INLINE_OPTION_RE)) {
    const rawKey = match.groups?.key ?? "";
    const sep = match.groups?.sep ?? "";
    const rawText = (match.groups?.text ?? "").trim();
    if (rawKey !== "" && rawText !== "" && found.length < MAX_AGENT_OPTIONS) {
      const key = /^[0-9]+$/u.test(rawKey) ? rawKey : rawKey.toUpperCase();
      const hasDelim = /[:\-–—]/u.test(sep);
      const label = hasDelim ? rawText : `Option ${key} ${rawText}`;
      const value = hasDelim
        ? `Option ${key}: ${rawText}`
        : `Option ${key} ${rawText}`;
      const option = buildOption(key, label, value);
      if (option !== null) {
        found.push(option);
        keys.push(key);
      }
    }
  }
  return isSequentialKeys(keys, "letter") || isSequentialKeys(keys, "number")
    ? found
    : [];
}

function extractAgentOptions(text: string): readonly StateAgentOption[] {
  const trimmed = text.trim();
  if (trimmed === "") {
    return [];
  }
  const lines = trimmed.replaceAll(/\r\n?/gu, "\n").split("\n");
  const numbered = parseLineOptions(lines, "number");
  if (numbered.length >= MIN_AGENT_OPTIONS) {
    return numbered;
  }
  const lettered = parseLineOptions(lines, "letter");
  if (lettered.length >= MIN_AGENT_OPTIONS) {
    return lettered;
  }
  return parseInlineOptions(trimmed);
}

export {
  MAX_FULL_BODY_LEN,
  extractAgentOptions,
  normalizeRawAgentOptions,
  preserveMultilineText,
  rawAgentOptionSchema,
};

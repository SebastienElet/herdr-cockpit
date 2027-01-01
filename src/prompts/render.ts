import type { Environment } from "../paths.ts";
import { expandHome } from "../paths.ts";
import fixDefault from "../../prompts/default/fix.md" with { type: "text" };
import { join } from "node:path";
import { readFileSync } from "node:fs";
import reviewDefault from "../../prompts/default/review.md" with { type: "text" };
import ticketDefault from "../../prompts/default/ticket.md" with { type: "text" };

type PromptKind = "ticket" | "review" | "fix";

interface RepoPrompts {
  readonly entry_skill?: string | undefined;
  readonly ticket?: string | undefined;
  readonly ticket_append?: string | undefined;
  readonly review?: string | undefined;
  readonly review_append?: string | undefined;
  readonly fix?: string | undefined;
  readonly fix_append?: string | undefined;
}

type PromptResolution =
  | {
      readonly ok: true;
      readonly prompt: string;
      readonly sourcePath: string;
      readonly entrySkill: string | null;
    }
  | { readonly ok: false; readonly error: string };

const PLACEHOLDER = /\{\{\s*(?<name>[a-zA-Z0-9_.-]+)\s*\}\}/gu;
const PREVIOUS_PR_PLACEHOLDER = /\{\{\s*previous_pr\.(?:number|url)\s*\}\}/u;
const UNRESOLVED_BRACES = /\{\{|\}\}/u;

const BUILTIN_DEFAULTS: Readonly<Record<PromptKind, string>> = {
  fix: fixDefault.trimEnd(),
  review: reviewDefault.trimEnd(),
  ticket: ticketDefault.trimEnd(),
};

function promptsDirectory(environment: Environment): string {
  const configHome =
    environment.XDG_CONFIG_HOME ?? expandHome("~/.config", environment);
  return join(configHome, "herdr-cockpit", "prompts");
}

function readOptional(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function resolveBase(
  kind: PromptKind,
  prompts: RepoPrompts | undefined,
  environment: Environment,
):
  | {
      readonly ok: true;
      readonly template: string;
      readonly sourcePath: string;
    }
  | { readonly ok: false; readonly error: string } {
  const custom = prompts?.[kind];
  if (custom !== undefined) {
    const resolved = expandHome(custom, environment);
    const body = readOptional(resolved);
    if (body === null) {
      return { error: `prompt override unreadable: ${resolved}`, ok: false };
    }
    return { ok: true, sourcePath: resolved, template: body };
  }
  const defaultPath = join(
    promptsDirectory(environment),
    "default",
    `${kind}.md`,
  );
  const onDisk = readOptional(defaultPath);
  return {
    ok: true,
    sourcePath: defaultPath,
    template: onDisk ?? BUILTIN_DEFAULTS[kind],
  };
}

function readAppend(
  kind: PromptKind,
  prompts: RepoPrompts | undefined,
  environment: Environment,
):
  | { readonly ok: true; readonly extra: string }
  | { readonly ok: false; readonly error: string } {
  const key = `${kind}_append` as const;
  const spec = prompts?.[key];
  if (spec === undefined) {
    return { extra: "", ok: true };
  }
  const maybePath = expandHome(spec, environment);
  const fromFile = readOptional(maybePath);
  if (fromFile !== null) {
    return { extra: fromFile, ok: true };
  }
  if (spec.startsWith("/") || spec.startsWith("~/") || spec.endsWith(".md")) {
    return { error: `prompt append file unreadable: ${maybePath}`, ok: false };
  }
  return { extra: spec, ok: true };
}

function substitute(
  template: string,
  variables: Readonly<Record<string, string | undefined>>,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string } {
  const withoutValid = template.replaceAll(PLACEHOLDER, "");
  if (UNRESOLVED_BRACES.test(withoutValid)) {
    return { error: "malformed template braces remain in prompt", ok: false };
  }
  const missing: string[] = [];
  const rendered = template.replaceAll(
    PLACEHOLDER,
    (_match, rawName: string) => {
      const value = variables[rawName];
      if (value === undefined) {
        missing.push(rawName);
        return `{{${rawName}}}`;
      }
      return value;
    },
  );
  if (missing.length > 0) {
    const unique = [...new Set(missing)].toSorted().join(", ");
    return { error: `unresolved prompt variables: ${unique}`, ok: false };
  }
  return { ok: true, text: rendered };
}

function withPreviousPrContext(
  text: string,
  template: string,
  previousMergedPr:
    | Readonly<{ number: number; url: string }>
    | null
    | undefined,
): string {
  if (
    previousMergedPr === undefined ||
    previousMergedPr === null ||
    PREVIOUS_PR_PLACEHOLDER.test(template)
  ) {
    return text;
  }
  const note = [
    `Previous merged pull request: #${previousMergedPr.number} (${previousMergedPr.url}).`,
    "Start from the updated default branch and implement only the remaining scope of this ticket.",
  ].join("\n");
  return `${text.trimEnd()}\n\n${note}`;
}

function renderPrompt(
  options: Readonly<{
    kind: PromptKind;
    prompts?: RepoPrompts | undefined;
    variables: Readonly<Record<string, string | undefined>>;
    previousMergedPr?:
      | Readonly<{ number: number; url: string }>
      | null
      | undefined;
    environment: Environment;
  }>,
): PromptResolution {
  const base = resolveBase(options.kind, options.prompts, options.environment);
  if (!base.ok) {
    return base;
  }
  const appended = readAppend(
    options.kind,
    options.prompts,
    options.environment,
  );
  if (!appended.ok) {
    return appended;
  }
  const combined =
    appended.extra === ""
      ? base.template
      : `${base.template.trimEnd()}\n\n${appended.extra.trimStart()}`;
  const rendered = substitute(combined, options.variables);
  if (!rendered.ok) {
    return rendered;
  }
  const prompt =
    options.kind === "ticket"
      ? withPreviousPrContext(rendered.text, combined, options.previousMergedPr)
      : rendered.text;
  return {
    entrySkill: options.prompts?.entry_skill ?? null,
    ok: true,
    prompt,
    sourcePath: base.sourcePath,
  };
}

export type { PromptKind, PromptResolution, RepoPrompts };
export { BUILTIN_DEFAULTS, promptsDirectory, renderPrompt, substitute };

import type { Repo, TicketItem } from "../../src/contracts.ts";
import type { RunTool, ToolResult } from "../../src/process.ts";
import type { RepoConfig } from "../../src/config.ts";
import { parseRepo } from "../../src/contracts.ts";

const repo = (name: string): Repo => {
  const parsed = parseRepo(name);
  if (parsed === null) {
    throw new Error(`invalid repo ${name}`);
  }
  return parsed;
};

const WEBAPP = repo("acme/webapp");

const BASE = {
  auto_merge: false,
  auto_rebase: false,
  auto_review: false,
  auto_tickets: false,
  checkout: "~/Code/webapp",
  forge: "github",
  max_active: 1,
  preserve_ignored: [],
  public: false,
  trusted: true,
} as const;

const GITHUB_CONFIG: RepoConfig = { ...BASE, tracker: "github" };
const LINEAR_CONFIG: RepoConfig = {
  ...BASE,
  linear: { team: "REP", workspace: "acme" },
  tracker: "linear",
};

const ok = (payload: unknown): ToolResult => ({
  kind: "ok",
  stderr: "",
  stdout: JSON.stringify(payload),
});

const failed = (code: number, stderr: string): ToolResult => ({
  code,
  kind: "failed",
  stderr,
  stdout: "",
});

const answering =
  (answers: Readonly<Record<string, ToolResult>>): RunTool =>
  (argv) => {
    const key =
      argv[0] === "gh" ? `gh:${String(argv[4])}` : `linear:${String(argv[2])}`;
    return Promise.resolve(
      answers[key] ?? failed(1, `unexpected ${argv.join(" ")}`),
    );
  };

const workIds = (items: readonly TicketItem[]): string[] =>
  items.map((item) => String(item.work_id));

const numbered = (
  template: Readonly<Record<string, unknown>>,
  number: number,
): Record<string, unknown> => ({ ...template, number });

const manyIssues = (
  template: Readonly<Record<string, unknown>>,
  count: number,
): Record<string, unknown>[] =>
  Array.from({ length: count }, (_unused, index) =>
    numbered(template, index + 1),
  );

const noTeam = await Bun.file(
  "fixtures/linear/issue-mine-no-team.stderr",
).text();

export {
  answering,
  failed,
  GITHUB_CONFIG,
  LINEAR_CONFIG,
  manyIssues,
  noTeam,
  ok,
  repo,
  WEBAPP,
  workIds,
};

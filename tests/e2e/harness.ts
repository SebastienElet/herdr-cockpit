import type {
  Envelope,
  PullRequestItem,
  Repo,
  Sha,
  TicketItem,
  TicketState,
  Timestamp,
  WorkId,
} from "../../src/contracts.ts";
import type { RunRow, State } from "../../src/tick/types.ts";
import { join, resolve } from "node:path";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  parseRepo,
  parseSha,
  parseTimestamp,
  workId,
} from "../../src/contracts.ts";
import type { EffectiveConfig } from "../../src/overrides/store.ts";
import type { Snapshot } from "../../src/tick/collect.ts";
import { mock } from "bun:test";
import { project } from "../../src/tick/project.ts";
import { stateSchema } from "../../src/tick/schemas.ts";
import { tmpdir } from "node:os";

type ReadonlyDict = Readonly<Record<string, unknown>>;

interface FakeNode {
  kind: string;
  id: string | null;
  role: string | null;
  bg: string | null;
  textColor: string | null;
  spin: number | null;
  tooltip: string | null;
  children: unknown[];
  onClick: ((event: unknown, cx: unknown) => unknown) | null;
  onHover: ((on: boolean, cx: unknown) => unknown) | null;
}

type ReadonlyFakeNode = Readonly<
  Omit<FakeNode, "children"> & { readonly children: readonly unknown[] }
>;

interface RecordedHostCommand {
  readonly command: string;
  readonly args: unknown;
}

interface VisibleSidebarRow {
  readonly id: string;
  readonly rowKey: string;
  readonly text: string;
  readonly tooltip: string | null;
  readonly isWorktree: boolean;
  readonly indicator: "waiting" | "working" | "none";
  readonly indicatorColor: string | null;
  readonly clickable: boolean;
  readonly node: ReadonlyFakeNode;
}

interface SidebarHostInput {
  readonly agents: readonly ReadonlyDict[];
  readonly focused?: ReadonlyDict | null;
  readonly locale?: "en" | "fr";
  readonly nowMs?: number;
  readonly panes?: readonly ReadonlyDict[];
  readonly spaces: readonly ReadonlyDict[];
  readonly state: Readonly<Record<string, unknown>>;
  readonly terminals: readonly ReadonlyDict[];
}

interface MountedSidebar {
  readonly stateDir: string;
  readonly render: () => unknown;
  readonly visibleRows: () => readonly VisibleSidebarRow[];
  readonly visibleWorktreeRows: () => readonly VisibleSidebarRow[];
  readonly visibleText: () => string;
  readonly hoverRow: (row: VisibleSidebarRow, on: boolean) => void;
  readonly findNode: (id: string) => ReadonlyFakeNode | null;
  readonly clickNode: (id: string) => readonly RecordedHostCommand[];
  readonly clickRow: (row: VisibleSidebarRow) => readonly RecordedHostCommand[];
  readonly runCalls: () => readonly RecordedHostCommand[];
  readonly overlayCalls: () => readonly ReadonlyDict[];
  readonly cleanup: () => Promise<void>;
}

const NODE_SYM = Symbol.for("herdr-cockpit.e2e.fake-node");
const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const FIXTURE_STATE = JSON.parse(
  readFileSync(join(REPO_ROOT, "fixtures", "state", "state.json"), "utf8"),
) as State;
const FIXTURE_HC = JSON.parse(
  readFileSync(join(REPO_ROOT, "fixtures", "hc", "ls-all.json"), "utf8"),
) as Readonly<{ readonly terminals: readonly ReadonlyDict[] }>;

const TEST_THEME: Readonly<Record<string, string>> = {
  accent: "#3b82f6",
  accent_foreground: "#ffffff",
  background: "#f8f8f8",
  blocked: "#dc2626",
  border: "#d4d4d4",
  canvas: "#f4f4f4",
  chrome: "#ececec",
  dim: "#737373",
  done: "#22c55e",
  foreground: "#171717",
  hover: "#e5e5e5",
  idle: "#a3a3a3",
  input: "#a3a3a3",
  muted: "#525252",
  popover: "#fafafa",
  raised: "#e8e8e8",
  selected: "#dcdcdc",
  solid: "#171717",
  solid_foreground: "#fafafa",
  surface: "#ffffff",
  unknown: "#a3a3a3",
  working: "#ff8800",
};

const SIDEBAR_LAYOUT: ReadonlyDict = {
  children: [
    {
      children: [{ id: "spaces", type: "block" }],
      id: "sidebar",
      size: { px: 268 },
      type: "column",
    },
  ],
  id: "root",
  type: "row",
};

function fail(message: string): never {
  throw new Error(message);
}

const INCIDENT_REPO: Repo = parseRepo("SebastienElet/dotfiles") ?? fail("repo");
const INCIDENT_TICKET_WORK_ID: WorkId = workId.githubIssue(INCIDENT_REPO, 1138);
const INCIDENT_PR_WORK_ID: WorkId = workId.githubPullRequest(
  INCIDENT_REPO,
  1139,
);
const INCIDENT_RUN_ID = "20270102T082947Z-0f2021";
const INCIDENT_TERMINAL_ID = "t9s";
const INCIDENT_BRANCH = "issue-1138";
const INCIDENT_SPACE_ID = "sp-dotfiles-1138";
const INCIDENT_PROJECT_SPACE_ID = "sp-dotfiles";
const INCIDENT_PR_SHA: Sha =
  parseSha("187c1358ef86c653e1b9428f5ade80e6a3b6d712") ?? fail("sha");
const INCIDENT_STARTED_AT: Timestamp =
  parseTimestamp("2027-01-02T08:29:47Z") ?? fail("started_at");
const INCIDENT_TICKET_UPDATED_AT: Timestamp =
  parseTimestamp("2027-01-02T08:29:00Z") ?? fail("updated_at");
const INCIDENT_PR_UPDATED_AT: Timestamp =
  parseTimestamp("2027-01-02T08:33:00Z") ?? fail("pr_updated_at");
const INCIDENT_NOW = new Date("2027-01-02T08:33:30Z");

const hostState: {
  agents: readonly ReadonlyDict[];
  allowedStateDir: string | null;
  focused: ReadonlyDict | null;
  homeDir: string;
  overlayCalls: ReadonlyDict[];
  panes: readonly ReadonlyDict[];
  props: ReadonlyDict;
  runCalls: RecordedHostCommand[];
  spaces: readonly ReadonlyDict[];
  terminals: readonly ReadonlyDict[];
} = {
  agents: [],
  allowedStateDir: null,
  focused: null,
  homeDir: "/nonexistent/herdr-e2e-isolated-home",
  overlayCalls: [],
  panes: [],
  props: {},
  runCalls: [],
  spaces: [],
  terminals: [],
};

function isFakeElement(
  value: unknown,
): value is Readonly<Record<typeof NODE_SYM, FakeNode>> {
  return typeof value === "object" && value !== null && NODE_SYM in value;
}

function isFakeNode(value: unknown): value is ReadonlyFakeNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "children" in value &&
    Array.isArray((value as FakeNode).children)
  );
}

function unwrapNode(value: unknown): ReadonlyFakeNode | null {
  if (isFakeElement(value)) {
    return value[NODE_SYM];
  }
  if (isFakeNode(value)) {
    return value;
  }
  return null;
}

function isTruthy(value: unknown): boolean {
  return (
    value !== false &&
    value !== null &&
    value !== undefined &&
    value !== 0 &&
    value !== ""
  );
}

function makeElement(kind: string, initialText?: string): unknown {
  const node: FakeNode = {
    bg: null,
    children: initialText === undefined ? [] : [initialText],
    id: null,
    kind,
    onClick: null,
    onHover: null,
    role: null,
    spin: null,
    textColor: null,
    tooltip: null,
  };
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  const handlers: Readonly<
    Record<string, (...args: readonly unknown[]) => unknown>
  > = {
    bg: (value: unknown): unknown => {
      node.bg = String(value);
      return proxyRef;
    },
    child: (value: unknown): unknown => {
      if (value !== null && value !== undefined) {
        node.children.push(value);
      }
      return proxyRef;
    },
    children: (values: unknown): unknown => {
      for (const value of values as Iterable<unknown>) {
        if (value !== null && value !== undefined) {
          node.children.push(value);
        }
      }
      return proxyRef;
    },
    id: (value: unknown): unknown => {
      node.id = String(value);
      return proxyRef;
    },
    map: (transform: unknown): unknown =>
      (transform as (element: unknown) => unknown)(proxyRef),
    on_click: (handler: unknown): unknown => {
      node.onClick = handler as (event: unknown, cx: unknown) => unknown;
      return proxyRef;
    },
    on_hover: (handler: unknown): unknown => {
      node.onHover = handler as (on: boolean, cx: unknown) => unknown;
      return proxyRef;
    },
    role: (value: unknown): unknown => {
      node.role = String(value);
      return proxyRef;
    },
    spin: (value: unknown): unknown => {
      node.spin = Number(value);
      return proxyRef;
    },
    text_color: (value: unknown): unknown => {
      node.textColor = String(value);
      return proxyRef;
    },
    tooltip: (value: unknown): unknown => {
      node.tooltip = String(value);
      return proxyRef;
    },
    when: (condition: unknown, branch: unknown): unknown =>
      isTruthy(condition)
        ? (branch as (element: unknown) => unknown)(proxyRef)
        : proxyRef,
  };
  proxyRef = new Proxy(
    { [NODE_SYM]: node },
    {
      get(target, prop): unknown {
        if (prop === NODE_SYM) {
          return target[NODE_SYM];
        }
        if (typeof prop === "string" && prop in handlers) {
          return handlers[prop];
        }
        return self;
      },
    },
  );
  return proxyRef;
}

class FakeView {
  public readonly isFakeView = true;
}

function noop(): null {
  return null;
}

function makeFakeInputState(initial?: Readonly<{ value?: string }>): {
  readonly blur: () => null;
  readonly focus: () => null;
  readonly on: () => null;
  readonly release: () => null;
  readonly set_value: (next: string) => void;
  readonly value: () => string;
} {
  const box = {
    value: typeof initial?.value === "string" ? initial.value : "",
  };
  return {
    blur: noop,
    focus: noop,
    on: noop,
    release: noop,
    set_value: (next: string): void => {
      box.value = next;
    },
    value: (): string => box.value,
  };
}

function readIsolatedStateFile(path: string): Promise<string | null> {
  const allowed = hostState.allowedStateDir;
  if (allowed === null) {
    return Promise.reject(
      new Error("readTextFile called without isolated dir"),
    );
  }
  const resolvedPath = resolve(path);
  const resolvedRoot = resolve(allowed);
  if (
    resolvedPath !== resolvedRoot &&
    !resolvedPath.startsWith(`${resolvedRoot}/`)
  ) {
    return Promise.reject(
      new Error(`Refusing readTextFile outside isolated temp dir: ${path}`),
    );
  }
  try {
    return Promise.resolve(readFileSync(resolvedPath, "utf8"));
  } catch {
    return Promise.resolve(null);
  }
}

await mock.module("gpui-kit", () => ({
  View: FakeView,
  div: (): unknown => makeElement("div"),
  svg: (path: string): unknown => makeElement("svg", path),
}));

await mock.module("gpui-base", () => ({
  Button: {
    new: (id: string | number): unknown =>
      (makeElement("button") as { id: (name: string) => unknown }).id(
        String(id),
      ),
  },
  Collapsible: { new: (): unknown => makeElement("collapsible") },
  Input: { new: (): unknown => makeElement("input") },
  InputState: { new: makeFakeInputState },
  Link: {
    new: (id: string | number): unknown =>
      (makeElement("link") as { id: (name: string) => unknown }).id(String(id)),
  },
  Popover: {
    new: (id: string | number): unknown =>
      (makeElement("popover") as { id: (name: string) => unknown }).id(
        String(id),
      ),
  },
  ScrollHandle: { new: (): ReadonlyDict => ({ scroll_to_item: noop }) },
  Textarea: { new: (): unknown => makeElement("textarea") },
  TextareaState: { new: makeFakeInputState },
  h_flex: (): unknown => makeElement("h_flex"),
  v_flex: (): unknown => makeElement("v_flex"),
}));

function pendingPromise<Value>(): Promise<Value> {
  return new Promise<Value>(() => {
    noop();
  });
}

await mock.module("herdr", () => ({
  agents: (): readonly ReadonlyDict[] => hostState.agents,
  checking: (): boolean => false,
  closeOverlay: noop,
  exec: (command: string): Promise<never> =>
    Promise.reject(
      new Error(`Live subprocess execution blocked in E2E tests: ${command}`),
    ),
  focused: (): ReadonlyDict | null => hostState.focused,
  hc: (): Promise<never> =>
    Promise.reject(new Error("Live hc execution blocked in E2E tests")),
  home: (): string => hostState.homeDir,
  layout: (): ReadonlyDict => SIDEBAR_LAYOUT,
  layoutOptions: (): ReadonlyDict => ({ space_marks: "neutral" }),
  machines: (): readonly ReadonlyDict[] => [],
  nextCommand: (): Promise<string> => pendingPromise<string>(),
  openOverlay: (spec: ReadonlyDict): null => {
    hostState.overlayCalls.push(spec);
    return null;
  },
  panes: (): readonly ReadonlyDict[] => hostState.panes,
  props: (): ReadonlyDict => hostState.props,
  readTextFile: readIsolatedStateFile,
  run: (command: string, args?: unknown): null => {
    hostState.runCalls.push({ args, command });
    return null;
  },
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (): undefined => undefined,
  spaces: (): readonly ReadonlyDict[] => hostState.spaces,
  terminals: (): readonly ReadonlyDict[] => hostState.terminals,
  theme: (): Readonly<Record<string, string>> => TEST_THEME,
  watchFolder: (): Promise<readonly string[]> & { cancel: () => null } => {
    const pending = pendingPromise<readonly string[]>();
    return Object.assign(pending, { cancel: noop });
  },
  window: (): ReadonlyDict => ({ visible: true }),
}));

interface CockpitViewInstance {
  init: (initialProps: ReadonlyDict, cx: ReadonlyDict) => void;
  readStateOnce: () => Promise<void>;
  render: (cx: ReadonlyDict) => unknown;
  renderSidebar: (
    theme: Readonly<Record<string, string>>,
    nowMs: number,
  ) => unknown;
  close: () => Promise<void>;
}

const { default: Cockpit } =
  (await import("../../mods/cockpit/main.js")) as unknown as {
    readonly default: new () => CockpitViewInstance;
  };

function makeEmptyEnvelope<Item>(source: string): Envelope<Item> {
  return {
    complete: true,
    errors: [],
    items: [],
    observed_at: INCIDENT_PR_UPDATED_AT,
    source,
    v: 1,
  };
}

function makeIncidentConfig(worktreeBase: string): EffectiveConfig {
  return {
    max_active: FIXTURE_STATE.capacity.max_active,
    paused: false,
    pinned_ids: [],
    repos: new Map([
      [
        INCIDENT_REPO,
        {
          auto_merge: false,
          auto_rebase: false,
          auto_review: false,
          auto_tickets: true,
          checkout: join(worktreeBase, "Code", "dotfiles"),
          forge: "github",
          max_active: 2,
          overridden: [],
          preserve_ignored: [],
          public: false,
          tracker: "github",
          trusted: true,
        },
      ],
    ]),
  };
}

interface IncidentStateOptions {
  readonly includeActiveRun?: boolean;
  readonly includeTicket?: boolean;
  readonly extraRuns?: readonly RunRow[];
  readonly myPullRequests?: readonly PullRequestItem[];
  readonly now?: Readonly<Date>;
  readonly ticketState?: TicketState;
  readonly worktreeBase: string;
}

function buildIncidentPullRequest(
  overrides: Partial<PullRequestItem> = {},
): PullRequestItem {
  return {
    author: "SebastienElet",
    base_ref: "main",
    ci: "pending",
    forge: "github",
    head_ref: INCIDENT_BRANCH,
    head_sha: INCIDENT_PR_SHA,
    is_draft: false,
    mergeable: "mergeable",
    my_review: null,
    number: 1139,
    repo: INCIDENT_REPO,
    review_decision: "pending",
    state: "open",
    title: "Restore Spaces and Agents sidebar",
    unresolved_threads: 0,
    updated_at: INCIDENT_PR_UPDATED_AT,
    url: "https://github.com/SebastienElet/dotfiles/pull/1139",
    work_id: INCIDENT_PR_WORK_ID,
    ...overrides,
  };
}

function buildIncidentTicket(state: TicketState): TicketItem {
  return {
    blocked_by: [],
    key: "#1138",
    priority: null,
    repo: INCIDENT_REPO,
    state,
    title: "Restore Spaces and Agents sidebar temporarily",
    tracker: "github",
    updated_at: INCIDENT_TICKET_UPDATED_AT,
    url: "https://github.com/SebastienElet/dotfiles/issues/1138",
    work_id: INCIDENT_TICKET_WORK_ID,
  };
}

function buildIncidentRun(overrides: Partial<RunRow> = {}): RunRow {
  return {
    attempt: 1,
    kind: "ticket",
    repo: INCIDENT_REPO,
    run_id: INCIDENT_RUN_ID,
    sha: null,
    started_at: INCIDENT_STARTED_AT,
    state: "active",
    terminal_id: INCIDENT_TERMINAL_ID,
    title: "Restore Spaces and Agents sidebar temporarily",
    updated_at: INCIDENT_STARTED_AT,
    verdict: null,
    work_id: INCIDENT_TICKET_WORK_ID,
    ...overrides,
  };
}

function projectIncidentState(options: IncidentStateOptions): State {
  const includeActiveRun = options.includeActiveRun ?? true;
  const includeTicket = options.includeTicket ?? true;
  const runs: readonly RunRow[] = [
    ...(includeActiveRun ? [buildIncidentRun()] : []),
    ...(options.extraRuns ?? []),
  ];
  const config = makeIncidentConfig(options.worktreeBase);
  const snapshot: Snapshot = {
    agents: {
      active: 1,
      byRepo: new Map([[INCIDENT_REPO, 1]]),
      status: {
        complete: true,
        error: null,
        observed_at: INCIDENT_PR_UPDATED_AT,
        ok: true,
      },
      terminals: [
        {
          address: INCIDENT_TERMINAL_ID,
          name: "ticket-1138",
          state: "live",
          status: "working",
          template: "agy",
        },
      ],
    },
    config,
    errors: [],
    inbox: {
      decisions: [],
      error: null,
      status: FIXTURE_STATE.sources.inbox,
    },
    repos: [
      {
        config: config.repos.get(INCIDENT_REPO) ?? fail("repo config"),
        myPullRequests: {
          ...makeEmptyEnvelope<PullRequestItem>(`forge:${INCIDENT_REPO}`),
          items: options.myPullRequests ?? [],
        },
        repo: INCIDENT_REPO,
        reviews: makeEmptyEnvelope<PullRequestItem>(`forge:${INCIDENT_REPO}`),
        tickets: {
          ...makeEmptyEnvelope<TicketItem>(`tracker:${INCIDENT_REPO}`),
          items: includeTicket
            ? [buildIncidentTicket(options.ticketState ?? "ready")]
            : [],
        },
      },
    ],
    runs,
    ticketPullRequests: new Map(),
    verdicts: new Map(),
  };
  const projected = project(snapshot, null, options.now ?? INCIDENT_NOW);
  return stateSchema.parse(projected);
}

function buildIncidentWorktreePath(worktreeBase: string): string {
  return join(worktreeBase, ".herdr", "worktrees", "dotfiles", INCIDENT_BRANCH);
}

function buildIncidentProjectPath(worktreeBase: string): string {
  return join(worktreeBase, "Code", "dotfiles");
}

function buildIncidentHerdrFixtures(
  worktreeBase: string,
  options: Readonly<{
    readonly includeAgent?: boolean;
    readonly includeProjectSpace?: boolean;
    readonly worktreeSpaceName?: string;
    readonly extraAgents?: readonly ReadonlyDict[];
    readonly extraSpaces?: readonly ReadonlyDict[];
    readonly extraTerminals?: readonly ReadonlyDict[];
  }> = {},
): Readonly<{
  readonly spaces: readonly ReadonlyDict[];
  readonly agents: readonly ReadonlyDict[];
  readonly terminals: readonly ReadonlyDict[];
}> {
  const worktreePath = buildIncidentWorktreePath(worktreeBase);
  const projectPath = buildIncidentProjectPath(worktreeBase);
  const templateTerminal =
    FIXTURE_HC.terminals.find((term) => term.status === "working") ?? {};
  const spaces: readonly ReadonlyDict[] = [
    ...(options.includeProjectSpace === false
      ? []
      : [
          {
            active: false,
            branch: "main",
            folder: projectPath,
            id: INCIDENT_PROJECT_SPACE_ID,
            index: 0,
            machine: null,
            name: "dotfiles",
            named: true,
            status: null,
            tabs: [],
          },
        ]),
    {
      active: false,
      branch: INCIDENT_BRANCH,
      folder: worktreePath,
      id: INCIDENT_SPACE_ID,
      index: 1,
      machine: null,
      name: options.worktreeSpaceName ?? "#1138",
      named: options.worktreeSpaceName === undefined,
      status: "working",
      tabs: [],
    },
    ...(options.extraSpaces ?? []),
  ];
  const agents: readonly ReadonlyDict[] = [
    ...(options.includeAgent === false
      ? []
      : [
          {
            address: INCIDENT_TERMINAL_ID,
            app: "antigravity",
            focused: false,
            pane: "p-9s",
            pane_name: null,
            pinned: false,
            program: { agent: true, key: "agy", name: "Antigravity" },
            seq: 1,
            since: Date.parse(INCIDENT_STARTED_AT),
            space: INCIDENT_SPACE_ID,
            space_name: "#1138",
            status: "working",
            tab: "tab-9s",
            tab_index: 1,
            tab_name: "1",
            title: "agy ~/.herdr/worktrees/dotfiles/issue-1138",
          },
        ]),
    ...(options.extraAgents ?? []),
  ];
  const terminals: readonly ReadonlyDict[] = [
    {
      ...templateTerminal,
      address: INCIDENT_TERMINAL_ID,
      cwd: worktreePath,
      labels: {
        "herdr.space": INCIDENT_SPACE_ID,
        "work.id": INCIDENT_TICKET_WORK_ID,
        "work.kind": "ticket",
        "work.repo": INCIDENT_REPO,
        "work.run": INCIDENT_RUN_ID,
      },
      state: "live",
      status: "working",
      where: worktreePath,
    },
    ...(options.extraTerminals ?? []),
  ];
  return { agents, spaces, terminals };
}

function collectText(value: unknown): readonly string[] {
  if (typeof value === "string" || typeof value === "number") {
    return [String(value)];
  }
  const node = unwrapNode(value);
  if (node === null || node.kind === "svg") {
    return [];
  }
  return node.children.flatMap((child) => collectText(child));
}

function textOf(node: unknown): string {
  return collectText(node).join(" ").replaceAll(/\s+/gu, " ").trim();
}

function walkNodes(root: unknown): readonly ReadonlyFakeNode[] {
  const out: ReadonlyFakeNode[] = [];
  const visit = (item: unknown): void => {
    const node = unwrapNode(item);
    if (node === null) {
      return;
    }
    out.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };
  visit(root);
  return out;
}

function findNodeById(
  root: unknown,
  targetId: string,
): ReadonlyFakeNode | null {
  return walkNodes(root).find((node) => node.id === targetId) ?? null;
}

function inspectIndicator(
  rowNode: ReadonlyFakeNode,
  rowKey: string,
): {
  readonly indicator: "waiting" | "working" | "none";
  readonly indicatorColor: string | null;
} {
  const waitingNode = findNodeById(
    rowNode,
    `spaces-indicator-waiting-${rowKey}`,
  );
  if (waitingNode !== null) {
    const dot = walkNodes(waitingNode).find((node) => node.bg !== null);
    return {
      indicator: "waiting",
      indicatorColor: dot?.bg ?? null,
    };
  }
  const workingNode = findNodeById(
    rowNode,
    `spaces-indicator-working-${rowKey}`,
  );
  if (workingNode !== null) {
    const spinner = walkNodes(workingNode).find((node) => node.kind === "svg");
    return {
      indicator: "working",
      indicatorColor: spinner?.textColor ?? null,
    };
  }
  return { indicator: "none", indicatorColor: null };
}

function extractVisibleRows(tree: unknown): readonly VisibleSidebarRow[] {
  const list = findNodeById(tree, "spaces-list");
  if (list === null) {
    return [];
  }
  const rows: VisibleSidebarRow[] = [];
  for (const child of list.children) {
    const node = unwrapNode(child);
    if (
      node !== null &&
      node.id !== null &&
      node.id.startsWith("spaces-row-")
    ) {
      const rowKey = node.id.slice("spaces-row-".length);
      const isWorktree = walkNodes(node).some(
        (entry) =>
          entry.kind === "svg" &&
          entry.children.includes("mods/workspace-chrome/branch.svg"),
      );
      const { indicator, indicatorColor } = inspectIndicator(node, rowKey);
      rows.push({
        clickable: node.onClick !== null,
        id: node.id,
        indicator,
        indicatorColor,
        isWorktree,
        node,
        rowKey,
        text: textOf(node),
        tooltip: node.tooltip,
      });
    }
  }
  return rows;
}

function makeFakeContext(): ReadonlyDict {
  return {
    focus_handle: (): ReadonlyDict => ({ focus: noop }),
    notify: noop,
    sleep: (): Promise<null> => pendingPromise<null>(),
    spawn: noop,
    stop_propagation: noop,
    timer: {
      after: (): ReadonlyDict => ({ cancel: noop }),
      every: (): ReadonlyDict => ({ cancel: noop }),
    },
  };
}

async function mountSidebar(input: SidebarHostInput): Promise<MountedSidebar> {
  const stateDir = realpathSync(mkdtempSync(join(tmpdir(), "cockpit-e2e-")));
  writeFileSync(
    join(stateDir, "state.json"),
    JSON.stringify(input.state, null, 2),
    "utf8",
  );
  hostState.agents = input.agents;
  hostState.allowedStateDir = stateDir;
  hostState.focused = input.focused ?? null;
  hostState.homeDir = stateDir;
  hostState.overlayCalls = [];
  hostState.panes = input.panes ?? [];
  hostState.props = {
    ...(input.locale === undefined ? {} : { locale: input.locale }),
    mode: "sidebar",
    stateDir,
  };
  hostState.runCalls = [];
  hostState.spaces = input.spaces;
  hostState.terminals = input.terminals;

  const cx = makeFakeContext();
  const view = new Cockpit();
  view.init(hostState.props, cx);
  await view.readStateOnce();

  const renderTree = (): unknown =>
    input.nowMs === undefined
      ? view.render(cx)
      : view.renderSidebar(TEST_THEME, input.nowMs);

  return {
    cleanup: async (): Promise<void> => {
      await view.close();
      hostState.allowedStateDir = null;
      rmSync(stateDir, { force: true, recursive: true });
    },
    clickNode: (id: string): readonly RecordedHostCommand[] => {
      const target = findNodeById(renderTree(), id);
      const before = hostState.runCalls.length;
      target?.onClick?.({}, cx);
      return hostState.runCalls.slice(before);
    },
    clickRow: (row: VisibleSidebarRow): readonly RecordedHostCommand[] => {
      const before = hostState.runCalls.length;
      row.node.onClick?.({}, cx);
      return hostState.runCalls.slice(before);
    },
    findNode: (id: string): ReadonlyFakeNode | null =>
      findNodeById(renderTree(), id),
    hoverRow: (row: VisibleSidebarRow, on: boolean): void => {
      row.node.onHover?.(on, cx);
    },
    overlayCalls: (): readonly ReadonlyDict[] => [...hostState.overlayCalls],
    render: renderTree,
    runCalls: (): readonly RecordedHostCommand[] => [...hostState.runCalls],
    stateDir,
    visibleRows: (): readonly VisibleSidebarRow[] =>
      extractVisibleRows(renderTree()),
    visibleText: (): string => textOf(renderTree()),
    visibleWorktreeRows: (): readonly VisibleSidebarRow[] =>
      extractVisibleRows(renderTree()).filter((row) => row.isWorktree),
  };
}

function isTerminalOpenCommand(
  call: RecordedHostCommand,
  terminalId: string,
): boolean {
  if (call.command !== "pane.focus" && call.command !== "agent.focus") {
    return false;
  }
  const args = call.args as ReadonlyDict | undefined;
  return args?.terminal === terminalId;
}

export type { MountedSidebar, RecordedHostCommand, VisibleSidebarRow };
export {
  FIXTURE_STATE,
  INCIDENT_BRANCH,
  INCIDENT_NOW,
  INCIDENT_PROJECT_SPACE_ID,
  INCIDENT_PR_WORK_ID,
  INCIDENT_REPO,
  INCIDENT_RUN_ID,
  INCIDENT_SPACE_ID,
  INCIDENT_STARTED_AT,
  INCIDENT_TERMINAL_ID,
  INCIDENT_TICKET_WORK_ID,
  TEST_THEME,
  buildIncidentHerdrFixtures,
  buildIncidentProjectPath,
  buildIncidentPullRequest,
  buildIncidentRun,
  buildIncidentWorktreePath,
  isTerminalOpenCommand,
  mountSidebar,
  projectIncidentState,
};

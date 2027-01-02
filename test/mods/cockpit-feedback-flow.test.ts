import { beforeEach, describe, expect, mock, test } from "bun:test";

type ReadonlyDict = Readonly<Record<string, unknown>>;

let mockChecking = false;
const execCalls: { cmd: string; args: readonly string[] }[] = [];
let mockStateText = "{}";
let nextExecHandler: (
  cmd: string,
  args: readonly string[],
) => Readonly<{ code: number; stderr: string; stdout: string }> = () => ({
  code: 0,
  stderr: "",
  stdout: "",
});

function noop(): null {
  return null;
}

function makeElement(): unknown {
  let proxyRef: unknown = null;
  const self = (): unknown => proxyRef;
  proxyRef = new Proxy(
    {},
    {
      get(): unknown {
        return self;
      },
    },
  );
  return proxyRef;
}

class FakeView {
  public readonly isFakeView = true;
}

function makeFakeInputState(): ReadonlyDict {
  return {
    blur: noop,
    focus: noop,
    on: noop,
    release: noop,
    set_value: noop,
    value: (): string => "",
  };
}

await mock.module("gpui-kit", () => ({
  View: FakeView,
  div: makeElement,
  svg: makeElement,
}));

await mock.module("gpui-base", () => ({
  Button: { new: makeElement },
  Collapsible: { new: makeElement },
  Input: { new: makeElement },
  InputState: { new: makeFakeInputState },
  Link: { new: makeElement },
  Popover: { new: makeElement },
  ScrollHandle: { new: (): ReadonlyDict => ({}) },
  Textarea: { new: makeElement },
  TextareaState: { new: makeFakeInputState },
  h_flex: makeElement,
  v_flex: makeElement,
}));

await mock.module("herdr", () => ({
  agents: (): readonly unknown[] => [],
  checking: (): boolean => mockChecking,
  closeOverlay: noop,
  exec: (
    cmd: string,
    args: readonly string[],
  ): Promise<Readonly<{ code: number; stderr: string; stdout: string }>> => {
    execCalls.push({ args: [...args], cmd });
    return Promise.resolve(nextExecHandler(cmd, args));
  },
  focused: (): null => null,
  home: (): string => "/Users/tester",
  layout: (): null => null,
  nextCommand: (): Promise<string> => Promise.resolve(""),
  openOverlay: noop,
  props: (): ReadonlyDict => ({}),
  readTextFile: (): Promise<string> => Promise.resolve(mockStateText),
  run: noop,
  setShared: noop,
  settings: (): ReadonlyDict => ({ zoom: 1 }),
  shared: (): null => null,
  spaces: (): readonly unknown[] => [],
  terminals: (): readonly unknown[] => [],
  theme: (): Readonly<Record<string, string>> => ({}),
  watchFolder: (): ReadonlyDict => ({ cancel: noop }),
  window: (): ReadonlyDict => ({ visible: true }),
}));

const { default: Cockpit } = await import("../../mods/cockpit/main.js");

function makeState(harnessRepo: string | null): ReadonlyDict {
  return {
    capacity: {
      active: 0,
      max_active: 3,
      repos: {
        "SebastienElet/dotfiles": {
          active: 0,
          auto_review: false,
          auto_tickets: false,
          forge: "github",
          max_active: 1,
          public: false,
        },
      },
    },
    errors: [],
    feedback: {
      candidates: [
        {
          cockpit_version: "0.4.0",
          count: 3,
          fingerprint: "111111111111111111111111",
          harness_fingerprint: "sha256:fcf3950011223344",
          last_observed_at: "2026-12-31T22:25:00Z",
          motif: "post_pr_fix_cycle",
          reason: "3 post-PR fix cycle(s) on #1131",
          repo: "SebastienElet/dotfiles",
          run_id: "fixrun1131",
          sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          suggested_target: "harness",
          title: "Post-PR fix cycle on #1131 (dotfiles)",
          url: "https://github.com/SebastienElet/dotfiles/pull/1131",
          work_id: "github:SebastienElet/dotfiles/pull/1131",
        },
        {
          cockpit_version: "0.4.0",
          count: 2,
          fingerprint: "222222222222222222222222",
          harness_fingerprint: "sha256:fcf3950011223344",
          last_observed_at: "2026-12-31T22:20:00Z",
          motif: "review_no_verdict",
          reason: "Review without verdict",
          repo: "SebastienElet/dotfiles",
          run_id: "revrun2222",
          suggested_target: "harness",
          title: "Review without verdict (dotfiles)",
          url: "https://github.com/SebastienElet/dotfiles/pull/1132",
          work_id: "github:SebastienElet/dotfiles/pull/1132",
        },
      ],
      cockpit_version: "0.4.0",
      harness_fingerprint: "sha256:fcf3950011223344",
      mode: "manual",
      targets: {
        cockpit_repo: "SebastienElet/herdr-cockpit",
        harness_repo: harnessRepo,
      },
    },
    generated_at: "2026-12-31T22:30:00Z",
    interventions: [],
    my_pull_requests: [],
    paused: false,
    queue: [],
    reviews: [],
    runs: [],
    sources: {
      hc: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      inbox: {
        complete: true,
        error: null,
        observed_at: "2026-12-31T22:30:00Z",
        ok: true,
      },
      repos: {},
    },
    tickets: [],
    v: 1,
  };
}

function makeCx(): Readonly<{
  notify: () => void;
  pending: Promise<unknown>[];
  spawn: (fn: (cx: unknown) => unknown) => void;
}> {
  const pending: Promise<unknown>[] = [];
  const cx = {
    notify: (): void => undefined,
    pending,
    spawn: (fn: (inner: unknown) => unknown): void => {
      pending.push(Promise.resolve(fn(cx)));
    },
  };
  return cx;
}

function makeView(state: ReadonlyDict): InstanceType<typeof Cockpit> {
  const view = new Cockpit();
  view.closed = false;
  view.locale = "fr";
  view.busyAction = null;
  view.busyConfig = null;
  view.pendingConfig = null;
  view.pendingUndo = null;
  view.finalizingStops = [];
  view.resolvedTriage = {};
  view.triageErrors = {};
  view.lastDraftByFp = {};
  view.localDeliveries = {};
  view.feedbackDraft = null;
  view.feedbackTargetPicker = null;
  view.lastCreatedFeedback = null;
  view.stateFile = "/tmp/fake-state.json";
  view.parsed = { error: null, kind: "ready", state };
  return view;
}

type ExecOutcome = Readonly<{ code: number; stderr: string; stdout: string }>;

function feedbackCreateStub(cmd: string, args: readonly string[]): ExecOutcome {
  if (cmd === "cockpit-tick" && args[0] === "feedback") {
    return {
      code: 0,
      stderr: "",
      stdout: JSON.stringify({
        created: true,
        fingerprint: args[args.indexOf("--fingerprint") + 1],
        issue_url: "https://github.com/SebastienElet/dotfiles/issues/500",
        target_repo: "SebastienElet/dotfiles",
        title: "Created",
        v: 1,
      }),
    };
  }
  return { code: 0, stderr: "", stdout: "" };
}

beforeEach(() => {
  mockChecking = false;
  execCalls.length = 0;
  mockStateText = JSON.stringify(makeState(null));
  nextExecHandler = (): ExecOutcome => ({ code: 0, stderr: "", stdout: "" });
});

describe("cockpit feedback Note and Dismiss controller flows (#122)", () => {
  test("first Note click with unconfigured harness target asks once, memorizes target, then second Note creates directly without picker", async () => {
    const initial = makeState(null);
    const view = makeView(initial);
    const [firstCandidate, secondCandidate] = (
      initial.feedback as Readonly<{ candidates: readonly ReadonlyDict[] }>
    ).candidates;
    const cx = makeCx();

    view.noteFeedbackCandidate(firstCandidate, cx);
    expect({
      draft: view.feedbackDraft,
      execCount: execCalls.length,
      pickerFp: view.feedbackTargetPicker?.fingerprint,
    }).toEqual({
      draft: null,
      execCount: 0,
      pickerFp: "111111111111111111111111",
    });

    mockStateText = JSON.stringify(makeState("SebastienElet/dotfiles"));
    nextExecHandler = feedbackCreateStub;
    view.chooseFeedbackTargetAndNote(
      firstCandidate,
      "SebastienElet/dotfiles",
      cx,
    );
    await Promise.all(cx.pending);
    expect({
      commands: execCalls.map((call) => [call.cmd, call.args[0], call.args[1]]),
      issueUrl: view.lastCreatedFeedback?.issueUrl,
      picker: view.feedbackTargetPicker,
    }).toEqual({
      commands: [
        ["cockpit-config", "set", "feedback.harness_repo"],
        ["cockpit-tick", "feedback", "create"],
      ],
      issueUrl: "https://github.com/SebastienElet/dotfiles/issues/500",
      picker: null,
    });

    execCalls.length = 0;
    cx.pending.length = 0;
    view.noteFeedbackCandidate(secondCandidate, cx);
    await Promise.all(cx.pending);
    expect({
      argsPrefix: execCalls[0]?.args.slice(0, 4),
      cmd: execCalls[0]?.cmd,
      draft: view.feedbackDraft,
      execCount: execCalls.length,
      picker: view.feedbackTargetPicker,
    }).toEqual({
      argsPrefix: ["feedback", "create", "--target", "harness"],
      cmd: "cockpit-tick",
      draft: null,
      execCount: 1,
      picker: null,
    });
  });

  test("Dismiss removes candidate without creating any issue", async () => {
    const state = makeState("SebastienElet/dotfiles");
    const view = makeView(state);
    const [firstCandidate] = (
      state.feedback as Readonly<{ candidates: readonly ReadonlyDict[] }>
    ).candidates;
    mockStateText = JSON.stringify(state);
    const cx = makeCx();

    view.dismissFeedbackCandidate(firstCandidate, cx);
    await Promise.all(cx.pending);

    expect(execCalls).toHaveLength(1);
    expect(execCalls[0]?.cmd).toBe("cockpit-tick");
    expect(execCalls[0]?.args.slice(0, 4)).toEqual([
      "feedback",
      "dismiss",
      "--fingerprint",
      "111111111111111111111111",
    ]);
  });
});

const HASH_V1 = `sha256:${"1".repeat(64)}`;
const HASH_V2 = `sha256:${"2".repeat(64)}`;
const noopVoid = (): void => undefined;

function makeStatefulInput(): Readonly<{
  blur: () => void;
  focus: () => void;
  set_value: (nextValue: string) => void;
  value: () => string;
}> {
  let current = "";
  return {
    blur: noopVoid,
    focus: noopVoid,
    set_value: (nextValue: string): void => {
      current = nextValue;
    },
    value: (): string => current,
  };
}

function makePreviewFlowView(
  state: ReadonlyDict,
): InstanceType<typeof Cockpit> {
  const view = makeView(state);
  view.feedbackTitleInput = makeStatefulInput();
  view.feedbackNoteInput = makeStatefulInput();
  view.feedbackPreview = null;
  view.feedbackPreviewReqSeq = 0;
  return view;
}

function installPreviewExecStub(getMode: () => "conflict" | "ok"): void {
  let previewCount = 0;
  nextExecHandler = (cmd, args): ExecOutcome => {
    if (
      cmd === "cockpit-tick" &&
      args[0] === "feedback" &&
      args[1] === "preview"
    ) {
      previewCount += 1;
      return {
        code: 0,
        stderr: "",
        stdout: JSON.stringify({
          body: `## Diagnostic context\n\n- **Harness fingerprint:** \`v${previewCount}\``,
          origin_redacted: true,
          preview_hash: previewCount === 1 ? HASH_V1 : HASH_V2,
          target: "harness",
          target_public: true,
          target_repo: "SebastienElet/dotfiles",
          title: "Blocked terminal (private repository)",
          v: 1,
        }),
      };
    }
    if (
      cmd === "cockpit-tick" &&
      args[0] === "feedback" &&
      args[1] === "create"
    ) {
      if (getMode() === "conflict") {
        return {
          code: 5,
          stderr: "cockpit-tick feedback: preview is stale\n",
          stdout: "",
        };
      }
      return {
        code: 0,
        stderr: "",
        stdout: JSON.stringify({
          created: true,
          fingerprint: "fp-int-1",
          issue_url: "https://github.com/SebastienElet/dotfiles/issues/501",
          target_repo: "SebastienElet/dotfiles",
          title: "Blocked terminal (private repository)",
          v: 1,
        }),
      };
    }
    return { code: 0, stderr: "", stdout: "" };
  };
}

const SAMPLE_INTERVENTION = {
  body: "Blocked on /Users/dev/acme",
  category: "human_action",
  fingerprint: "fp-int-1",
  origin: "agent",
  reason: { code: "terminal_blocked" },
  repo: "acme/private-app",
  terminal_id: null,
  title: "Secret title",
} as const;

async function openBlockedPreviewFlow(
  getMode: () => "conflict" | "ok",
): Promise<{
  readonly cx: ReturnType<typeof makeCx>;
  readonly view: InstanceType<typeof Cockpit>;
}> {
  const state = makeState("SebastienElet/dotfiles");
  const view = makePreviewFlowView(state);
  installPreviewExecStub(getMode);
  mockStateText = JSON.stringify(state);
  const cx = makeCx();
  view.openFeedbackForIntervention(SAMPLE_INTERVENTION, cx);
  await Promise.all(cx.pending);
  return { cx, view };
}

describe("cockpit inline feedback preview flow (#125)", () => {
  test("inline feedback form fetches engine preview, guards stale edits, passes --if-preview-hash, and refreshes on conflict (#125)", async () => {
    let createMode: "conflict" | "ok" = "conflict";
    const { cx, view } = await openBlockedPreviewFlow(() => createMode);
    expect({
      previewArgs: execCalls[0]?.args.slice(0, 2),
      previewHash: view.feedbackPreview?.preview?.previewHash,
      previewStatus: view.feedbackPreview?.status,
    }).toEqual({
      previewArgs: ["feedback", "preview"],
      previewHash: HASH_V1,
      previewStatus: "ready",
    });

    view.feedbackTitleInput.set_value("Edited before preview");
    view.submitFeedbackCreate(cx);
    expect(execCalls.filter((call) => call.args[1] === "create")).toHaveLength(
      0,
    );
    view.feedbackTitleInput.set_value("Blocked terminal");

    cx.pending.length = 0;
    view.submitFeedbackCreate(cx);
    await Promise.all(cx.pending);
    await Promise.all(cx.pending);
    const firstCreate = execCalls.find((call) => call.args[1] === "create");
    expect({
      draftOpen: view.feedbackDraft !== null,
      hasHashFlag: firstCreate?.args.includes("--if-preview-hash"),
      refreshedHash: view.feedbackPreview?.preview?.previewHash,
      sentHash: firstCreate?.args.includes(HASH_V1),
    }).toEqual({
      draftOpen: true,
      hasHashFlag: true,
      refreshedHash: HASH_V2,
      sentHash: true,
    });

    createMode = "ok";
    execCalls.length = 0;
    cx.pending.length = 0;
    view.submitFeedbackCreate(cx);
    await Promise.all(cx.pending);
    expect({
      draft: view.feedbackDraft,
      issueUrl: view.lastCreatedFeedback?.issueUrl,
      preview: view.feedbackPreview,
      sentHash: execCalls[0]?.args.includes(HASH_V2),
    }).toEqual({
      draft: null,
      issueUrl: "https://github.com/SebastienElet/dotfiles/issues/501",
      preview: null,
      sentHash: true,
    });
  });
});

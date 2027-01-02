declare module "*/mods/cockpit/quick-launch-model.js" {
  interface QuickLaunchAgentOption {
    readonly id: "codex" | "agy";
    readonly label: string;
  }

  interface QuickLaunchProject {
    readonly detail: string | null;
    readonly folder: string | null;
    readonly id: string;
    readonly machine: string | null;
    readonly name: string;
    readonly repo: string | null;
    readonly source: "config" | "space" | "initial";
    readonly spaceId: string | null;
  }

  interface QuickLaunchTarget {
    readonly folder?: string | null | undefined;
    readonly machine?: string | null | undefined;
    readonly name?: string | null | undefined;
    readonly repo?: string | null | undefined;
    readonly space?: string | null | undefined;
    readonly spaceId?: string | null | undefined;
  }

  interface QuickLaunchOverlaySpec {
    readonly height: number;
    readonly keep: boolean;
    readonly key: string;
    readonly kind: "dialog";
    readonly mod: "cockpit";
    readonly props: Readonly<Record<string, unknown>>;
    readonly width: number;
  }

  interface QuickLaunchLaunchSpec {
    readonly agent: "codex" | "agy";
    readonly branch?: string | null | undefined;
    readonly mode: "main" | "worktree";
    readonly project: QuickLaunchProject | null | undefined;
    readonly prompt?: string | null | undefined;
  }

  const QUICK_LAUNCH_AGENTS: readonly QuickLaunchAgentOption[];
  const QUICK_LAUNCH_MODES: readonly ("main" | "worktree")[];
  const QUICK_LAUNCH_OVERLAY_KEY: string;

  function isQuickLaunchMode(
    modProps: Readonly<Record<string, unknown>> | null | undefined,
  ): boolean;

  function collectQuickLaunchProjects(input?: {
    readonly homeDir?: string | null | undefined;
    readonly initialTarget?: QuickLaunchTarget | null | undefined;
    readonly spaces?: readonly Readonly<Record<string, unknown>>[] | undefined;
    readonly state?: Readonly<Record<string, unknown>> | null | undefined;
  }): readonly QuickLaunchProject[];

  function resolveInitialProjectId(
    projects: readonly QuickLaunchProject[],
    options?: {
      readonly focused?: Readonly<Record<string, unknown>> | null | undefined;
      readonly homeDir?: string | null | undefined;
      readonly initialTarget?: QuickLaunchTarget | null | undefined;
      readonly spaces?:
        | readonly Readonly<Record<string, unknown>>[]
        | undefined;
    },
  ): string | null;

  function filterQuickLaunchProjects(
    projects: readonly QuickLaunchProject[],
    query?: string | null,
  ): readonly QuickLaunchProject[];

  function buildQuickLaunchArgs(
    spec: QuickLaunchLaunchSpec,
  ): readonly string[] | null;

  function parseQuickLaunchOutput(
    stdout: string | null | undefined,
  ): Readonly<Record<string, unknown>> | null;

  interface QuickLaunchOverlayOptions {
    readonly stateDir?: string | null | undefined;
  }

  function quickLaunchOverlaySpec(
    target?: QuickLaunchTarget | null,
    options?: QuickLaunchOverlayOptions | null,
  ): QuickLaunchOverlaySpec;

  export {
    QUICK_LAUNCH_AGENTS,
    QUICK_LAUNCH_MODES,
    QUICK_LAUNCH_OVERLAY_KEY,
    buildQuickLaunchArgs,
    collectQuickLaunchProjects,
    filterQuickLaunchProjects,
    isQuickLaunchMode,
    parseQuickLaunchOutput,
    quickLaunchOverlaySpec,
    resolveInitialProjectId,
  };
}

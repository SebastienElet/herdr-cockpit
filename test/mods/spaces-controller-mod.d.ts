declare module "*/mods/cockpit/spaces-controller.js" {
  interface GitDiscoveryInfo {
    readonly ahead: number;
    readonly behind: number;
    readonly branch: string | null;
    readonly linked: boolean;
    readonly name: string;
    readonly repo: string;
    readonly top?: string;
  }

  class SpaceController {
    public readonly git: Record<string, GitDiscoveryInfo | null>;
    public constructor(cx: unknown, persist?: boolean);
    public check(key: string, cx: unknown): Promise<void>;
    public close(): void;
  }

  export type { GitDiscoveryInfo };
  export { SpaceController };
}

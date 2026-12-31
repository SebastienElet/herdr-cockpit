type ToolResult =
  | { readonly kind: "ok"; readonly stdout: string; readonly stderr: string }
  | {
      readonly kind: "failed";
      readonly code: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly kind: "timeout" }
  | { readonly kind: "missing"; readonly message: string };

interface ToolOptions {
  readonly timeoutMs: number;
  readonly cwd?: string;
}

type RunTool = (
  argv: readonly string[],
  options: ToolOptions,
) => Promise<ToolResult>;

const NETWORK_CONCURRENCY = 4;

function semaphore(
  limit: number,
): <Result>(task: () => Promise<Result>) => Promise<Result> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <Result>(task: () => Promise<Result>): Promise<Result> => {
    if (active >= limit) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

const limit = semaphore(NETWORK_CONCURRENCY);

async function spawnTool(
  argv: readonly string[],
  options: ToolOptions,
): Promise<ToolResult> {
  let child: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null;
  try {
    child = Bun.spawn([...argv], {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      stderr: "pipe",
      stdin: "ignore",
      stdout: "pipe",
      timeout: options.timeoutMs,
    });
  } catch (error) {
    return { kind: "missing", message: String(error) };
  }
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (child.signalCode !== null && child.killed) {
    return { kind: "timeout" };
  }
  return code === 0
    ? { kind: "ok", stderr, stdout }
    : { code, kind: "failed", stderr, stdout };
}

const runTool: RunTool = (argv, options) =>
  limit(() => spawnTool(argv, options));

export type { RunTool, ToolOptions, ToolResult };
export { runTool, semaphore };

import { describe, expect, test } from "bun:test";
import { runTool, semaphore } from "../src/process.ts";

describe("runTool", () => {
  test("captures stdout on success and stderr with the code on failure", async () => {
    expect(
      await runTool(["sh", "-c", "echo out"], { timeoutMs: 5000 }),
    ).toEqual({
      kind: "ok",
      stderr: "",
      stdout: "out\n",
    });
    expect(
      await runTool(["sh", "-c", "echo bad >&2; exit 3"], { timeoutMs: 5000 }),
    ).toEqual({ code: 3, kind: "failed", stderr: "bad\n", stdout: "" });
  });

  test("reports a timeout and a missing executable distinctly", async () => {
    expect(await runTool(["sleep", "5"], { timeoutMs: 100 })).toEqual({
      kind: "timeout",
    });
    const missing = await runTool(["herdr-cockpit-missing-tool"], {
      timeoutMs: 100,
    });
    expect(missing.kind).toBe("missing");
  });
});

describe("semaphore", () => {
  test("never runs more tasks than its limit", async () => {
    const limit = semaphore(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        limit(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await Bun.sleep(10);
          active -= 1;
        }),
      ),
    );
    expect(peak).toBe(2);
  });
});

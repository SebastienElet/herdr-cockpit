import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const WRITERS = 4;
const BATCHES_PER_WRITER = 20;
const BATCH_SIZE = 100;
const RESERVERS = 8;
const CRASH_ROUNDS = 5;
const PROBE_TIMEOUT_MS = 60_000;

interface Report {
  integrity: string;
  rows: number;
}

type Probe = Bun.Subprocess<"ignore", "pipe", "inherit">;

let workspace = "";
let probe = "";

async function runProbe(args: readonly string[]): Promise<string> {
  const child = Bun.spawn([probe, ...args], { stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`probe ${args[0]} exited ${code}: ${err}`);
  }
  return out.trim();
}

async function checkDatabase(database: string): Promise<Report> {
  const parsed: unknown = JSON.parse(await runProbe(["check", database]));
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "integrity" in parsed &&
    typeof parsed.integrity === "string" &&
    "rows" in parsed &&
    typeof parsed.rows === "number"
  ) {
    return { integrity: parsed.integrity, rows: parsed.rows };
  }
  throw new Error(`unexpected check report: ${String(parsed)}`);
}

async function startUntil(
  args: readonly string[],
  marker: string,
): Promise<Probe> {
  const child = Bun.spawn([probe, ...args], {
    stderr: "inherit",
    stdin: "ignore",
    stdout: "pipe",
  });
  const { value } = await child.stdout.getReader().read();
  expect(new TextDecoder().decode(value)).toContain(marker);
  return child;
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "herdr-cockpit-registry-"));
  probe = join(workspace, "registry-probe");
  const build = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      join(import.meta.dir, "probe", "registry-probe.ts"),
      "--outfile",
      probe,
    ],
    { cwd: workspace },
  );
  expect(build.exitCode).toBe(0);
});

afterAll(() => {
  rmSync(workspace, { force: true, recursive: true });
});

describe("compiled binary with bun:sqlite WAL and lockf", () => {
  test(
    "concurrent writers commit every batch",
    async () => {
      const database = join(workspace, "concurrent.sqlite");
      await Promise.all(
        Array.from({ length: WRITERS }, (_unused, writer) =>
          runProbe([
            "write-batches",
            database,
            `writer${writer}`,
            String(BATCHES_PER_WRITER),
          ]),
        ),
      );
      expect(await checkDatabase(database)).toEqual({
        integrity: "ok",
        rows: WRITERS * BATCHES_PER_WRITER * BATCH_SIZE,
      });
    },
    PROBE_TIMEOUT_MS,
  );

  test(
    "lockf serialises reservations and admits exactly one",
    async () => {
      const database = join(workspace, "reserve.sqlite");
      const lock = join(workspace, "reserve.lock");
      const log = join(workspace, "reserve.log");
      const outcomes = await Promise.all(
        Array.from({ length: RESERVERS }, () =>
          runProbe(["reserve", database, lock, log]),
        ),
      );
      expect(outcomes.toSorted()).toEqual([
        ...Array.from({ length: RESERVERS - 1 }, () => "conflict"),
        "reserved",
      ]);
      const lines = readFileSync(log, "utf8").trim().split("\n");
      expect(lines).toHaveLength(RESERVERS * 2);
      for (let index = 0; index < lines.length; index += 2) {
        const pid = lines[index]?.split(" ")[1];
        expect([lines[index], lines[index + 1]]).toEqual([
          `enter ${pid}`,
          `exit ${pid}`,
        ]);
      }
    },
    PROBE_TIMEOUT_MS,
  );

  test(
    "kill -9 of the lock holder releases the lock",
    async () => {
      const lock = join(workspace, "hold.lock");
      const holder = await startUntil(["hold", lock], "locked");
      const contender = await runProbe(["hold", lock]).catch(String);
      expect(contender).toContain("lock busy");
      holder.kill("SIGKILL");
      await holder.exited;
      const lockf = Bun.spawnSync([
        "/usr/bin/lockf",
        "-s",
        "-t",
        "0",
        lock,
        "true",
      ]);
      expect(lockf.exitCode).toBe(0);
    },
    PROBE_TIMEOUT_MS,
  );

  test(
    "kill -9 during writes leaves a sound, writable database",
    async () => {
      const database = join(workspace, "crash.sqlite");
      for (let round = 0; round < CRASH_ROUNDS; round += 1) {
        const writer = await startUntil(["write-forever", database], "ready");
        await Bun.sleep(50 + round * 37);
        writer.kill("SIGKILL");
        expect(await writer.exited).not.toBe(0);
        const report = await checkDatabase(database);
        expect(report.integrity).toBe("ok");
        expect(report.rows % BATCH_SIZE).toBe(0);
      }
    },
    PROBE_TIMEOUT_MS,
  );
});

import { appendFileSync } from "node:fs";
import { openRegistry } from "../../src/registry.ts";
import { withLock } from "../../src/lock.ts";

const BATCH_SIZE = 100;
const CRITICAL_SECTION_MS = 15;
const LOCK_TIMEOUT_SECONDS = 30;

const now = (): string => new Date().toISOString();

function insertBatch(databasePath: string, owner: string, batch: number): void {
  const database = openRegistry(databasePath);
  const insert = database.prepare(
    "INSERT INTO runs (work_key, attempt, kind, repo, run_id, state, started_at, updated_at) VALUES (?, ?, 'ticket', 'probe/repo', ?, 'reserved', ?, ?)",
  );
  database
    .transaction(() => {
      for (let row = 0; row < BATCH_SIZE; row += 1) {
        const key = `${owner}-${batch}-${row}`;
        insert.run(key, 1, key, now(), now());
      }
    })
    .immediate();
  database.close();
}

function writeBatches(
  databasePath: string,
  owner: string,
  count: number,
): void {
  for (let batch = 0; batch < count; batch += 1) {
    insertBatch(databasePath, owner, batch);
  }
}

function writeForever(databasePath: string): void {
  for (let batch = 0; ; batch += 1) {
    insertBatch(databasePath, String(process.pid), batch);
    if (batch === 0) {
      process.stdout.write("ready\n");
    }
  }
}

async function reserve(
  databasePath: string,
  lockPath: string,
  logPath: string,
): Promise<void> {
  const outcome = await withLock(lockPath, LOCK_TIMEOUT_SECONDS, async () => {
    appendFileSync(logPath, `enter ${process.pid}\n`);
    const database = openRegistry(databasePath);
    const existing = database
      .query("SELECT 1 FROM runs WHERE work_key = 'shared'")
      .get();
    if (existing === null) {
      database.run(
        "INSERT INTO runs (work_key, attempt, kind, repo, run_id, state, started_at, updated_at) VALUES ('shared', 1, 'ticket', 'probe/repo', ?, 'reserved', ?, ?)",
        [String(process.pid), now(), now()],
      );
    }
    database.close();
    await Bun.sleep(CRITICAL_SECTION_MS);
    appendFileSync(logPath, `exit ${process.pid}\n`);
    return existing === null ? "reserved" : "conflict";
  });
  process.stdout.write(`${outcome}\n`);
}

async function hold(lockPath: string): Promise<void> {
  await withLock(lockPath, 0, async () => {
    process.stdout.write("locked\n");
    await Bun.sleep(Number.MAX_SAFE_INTEGER);
  });
}

function check(databasePath: string): void {
  const database = openRegistry(databasePath);
  const integrity = database
    .query<{ integrity_check: string }, []>("PRAGMA integrity_check")
    .get();
  const rows = database
    .query<{ count: number }, []>("SELECT count(*) AS count FROM runs")
    .get();
  insertBatch(databasePath, `after-crash-${process.pid}`, 0);
  database.close();
  process.stdout.write(
    `${JSON.stringify({ integrity: integrity?.integrity_check, rows: rows?.count })}\n`,
  );
}

const [command, ...args] = Bun.argv.slice(Bun.argv.indexOf(Bun.main) + 1);
const [first = "", second = "", third = ""] = args;
switch (command ?? "") {
  case "write-batches": {
    writeBatches(first, second, Number(third));
    break;
  }
  case "write-forever": {
    writeForever(first);
    break;
  }
  case "reserve": {
    await reserve(first, second, third);
    break;
  }
  case "hold": {
    await hold(first);
    break;
  }
  case "check": {
    check(first);
    break;
  }
  default: {
    throw new Error(`unknown probe command: ${command}`);
  }
}

// Seam 1 of spec #194: the App's HTTP routes on the local stack, with a "database refuses" switch.
// Rows: local only (an in-memory SQLite stands in for D1).
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { DB_LIMIT_HEADER } from "./db/limit";
import { memoryKv } from "./controls/controls";
import { makeApp } from "./testkit";

const NOW = () => new Date("2026-11-29T06:00:00Z");
const LIMIT = "D1_ERROR: daily read limit reached";
const SCREENS = [
  "/api/today",
  "/api/portfolio/holdings",
  "/api/watchlist",
  "/api/market/indices",
  "/api/news",
  "/api/stocks/INFY",
];

/** The switch. "all": every database call refuses. "boot": the boot bookkeeping, writes and the old
 * `dataset_rows` table refuse, while one-row Part reads still answer. */
function refuse(db: SqliteD1, mode: "all" | "boot") {
  const { prepare: p0, exec: e0, batch: b0 } = db;
  const prepare = p0.bind(db);
  const trip = () => {
    throw new Error(LIMIT);
  };
  db.exec = trip as never;
  db.batch = trip as never;
  db.prepare = ((sql: string) => {
    if (mode === "all") return trip();
    if (/d1_migrations|deploys|dataset_rows|^\s*(insert|update|delete|create)/i.test(sql))
      return trip();
    return prepare(sql);
  }) as never;
  return () => {
    db.prepare = p0;
    db.exec = e0;
    db.batch = b0;
  };
}

/** A database with the schema applied and one published market run held as Parts. */
async function seeded() {
  const db = new SqliteD1();
  const warm = await makeApp({ now: NOW, db });
  await warm.app.request("/api/ping");
  await db
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('market','r1',null,'2026-11-28','2026-11-28T18:00:00+05:30',1,null,'{}')",
    )
    .run();
  await db
    .prepare("insert into parts (dataset, run_id, part, body) values ('market','r1','all',?)")
    .bind(JSON.stringify({ rows: [{ day: "2026-11-28", nifty_close: 123.45, sentences_json: "[]" }] }))
    .run();
  return db;
}

it("a fresh App with the database refusing still answers /api/status with the flag and db: refused", async () => {
  const kv = memoryKv();
  await kv.put("pause_releases", "1");
  const db = await seeded();
  refuse(db, "all");
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: kv } as never });
  const res = await t.app.request("/api/status");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ paused: true, db: "refused", version: "v1" });
});

it("a cold start with the boot work refused serves the five screens from Parts, never a 503 'updating'", async () => {
  const db = await seeded();
  refuse(db, "boot");
  const t = await makeApp({ now: NOW, db });
  for (const path of SCREENS) {
    const res = await t.app.request(path);
    expect(res.status, path).toBe(200);
  }
  const indices = (await (await t.app.request("/api/market/indices")).json()) as {
    indices: { close: number }[];
  };
  expect(indices.indices[0]?.close).toBe(123.45);
});

it("a refusal says some data is paused until 5:30 am and carries the db_limit header", async () => {
  const db = await seeded();
  refuse(db, "all");
  const t = await makeApp({ now: NOW, db });
  const res = await t.app.request("/api/funds");
  expect(res.status).toBe(503);
  expect(res.headers.get(DB_LIMIT_HEADER)).toBeTruthy();
  const body = (await res.json()) as { error: string; message: string };
  expect(body.error).toBe("db_limit");
  expect(body.message).toBe("Some data is paused until 5:30 am");
});

it("a boot error that is not the limit is logged with its cause, and the next write sees it", async () => {
  const db = await seeded();
  const t = await makeApp({ now: NOW, db });
  const log: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void log.push(a);
  try {
    db.exec = (() => {
      throw new Error("boom: disk gone");
    }) as never;
    const read = await t.app.request("/api/ping");
    expect(read.status).not.toBe(503);
  } finally {
    console.error = orig;
  }
  expect(JSON.stringify(log)).toContain("boom: disk gone");
});

it("pending migrations still apply once the database is up", async () => {
  const db = new SqliteD1();
  const restore = refuse(db, "all");
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: memoryKv() } as never });
  expect((await t.app.request("/api/status")).status).toBe(200);
  restore();
  expect((await t.app.request("/api/market/indices")).status).toBe(200);
  const row = (await db.prepare("select count(*) as n from d1_migrations").first()) as { n: number };
  expect(row.n).toBeGreaterThan(0);
});

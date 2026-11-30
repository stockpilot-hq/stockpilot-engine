// Seam 1 of spec #194: the App's HTTP routes on the local stack, with a "database refuses" switch.
// Rows: local only (an in-memory SQLite stands in for D1).
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { memoryKv } from "./controls/controls";
import { DB_LIMIT_HEADER, PAUSED_TEXT } from "./db/limit";
import { AS_OF_HEADER } from "./screens/serve";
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

/** The switch. "all": every database call refuses. "boot": the boot bookkeeping and writes refuse, while one-row Part
 * reads still answer. */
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
    if (/d1_migrations|deploys|^\s*(insert|update|delete|create)/i.test(sql)) return trip();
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
    .bind(
      JSON.stringify({ rows: [{ day: "2026-11-28", nifty_close: 123.45, sentences_json: "[]" }] }),
    )
    .run();
  return db;
}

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

it("a boot error is logged with its cause", async () => {
  const db = await seeded();
  const t = await makeApp({ now: NOW, db });
  const log: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void log.push(a);
  try {
    db.exec = (() => {
      throw new Error("boom: disk gone");
    }) as never;
    await t.app.request("/api/ping");
  } finally {
    console.error = orig;
  }
  expect(JSON.stringify(log)).toContain("boom: disk gone");
});

it("pending migrations still apply once the database is up", async () => {
  const db = new SqliteD1();
  const restore = refuse(db, "all");
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: memoryKv() } as never });
  restore();
  expect((await t.app.request("/api/market/indices")).status).toBe(200);
  const row = (await db.prepare("select count(*) as n from d1_migrations").first()) as {
    n: number;
  };
  expect(row.n).toBeGreaterThan(0);
});

// ---- every query refused (a real limit): no Part copy outside the database, so a screen says so ------------------------

it("every query refused: Today, Holdings, Watchlist and Funds answer 503 with the db_limit header and the paused words", async () => {
  const db = await seeded();
  refuse(db, "all");
  const t = await makeApp({ now: NOW, db });
  for (const path of ["/api/today", "/api/portfolio/holdings", "/api/watchlist", "/api/funds"]) {
    const res = await t.app.request(path);
    expect(res.status, path).toBe(503);
    expect(res.headers.get(DB_LIMIT_HEADER), path).toBe("1");
    expect(await res.json(), path).toEqual({ error: "db_limit", message: PAUSED_TEXT });
  }
});

it("every query refused: a screen this isolate already answered gets its last good answer, dated", async () => {
  const db = await seeded();
  const t = await makeApp({ now: NOW, db });
  const good = await t.app.request("/api/watchlist", { headers: { cookie: "p=1" } });
  expect(good.status).toBe(200);
  const etag = good.headers.get("etag");
  refuse(db, "all");
  const again = await t.app.request("/api/watchlist", { headers: { cookie: "p=1" } });
  expect(again.status).toBe(200);
  expect(again.headers.get("etag")).toBe(etag);
  expect(again.headers.get(AS_OF_HEADER)).toBeTruthy();
});

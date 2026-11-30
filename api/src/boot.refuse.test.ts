// Seam 1 of spec #194: the App's HTTP routes on the local stack, with a "database refuses" switch.
// Rows: local only (an in-memory SQLite stands in for D1).
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { memoryKv } from "./controls/controls";
import { DB_LIMIT_HEADER, PAUSED_TEXT } from "./db/limit";
import { PAUSED_HEADER } from "./db/paused";
import { AS_OF_HEADER } from "./screens/serve";
import { KEY, makeApp } from "./testkit";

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
    .bind(
      JSON.stringify({ rows: [{ day: "2026-11-28", nifty_close: 123.45, sentences_json: "[]" }] }),
    )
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
  expect(await res.json()).toMatchObject({ paused: false, db: "refused", version: "v1" });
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
  expect((await t.app.request("/api/status")).status).toBe(200);
  restore();
  expect((await t.app.request("/api/market/indices")).status).toBe(200);
  const row = (await db.prepare("select count(*) as n from d1_migrations").first()) as {
    n: number;
  };
  expect(row.n).toBeGreaterThan(0);
});

// ---- #256: every query refused (a real limit), a cold App, the Parts' KV copies ----------------------------------------

/** A KV copy of each Part a published night holds, put through the real publish door (so the test cannot drift from it). */
async function publishedNight() {
  const kv = memoryKv();
  const db = new SqliteD1();
  const warm = await makeApp({ now: NOW, db, env: { CONTROLS: kv } as never });
  const put = async (dataset: string, parts: { part: string; body: unknown }[]) => {
    const res = await warm.signed("POST", "/api/publish/parts", {
      dataset,
      run_id: "r1",
      expected_rows: parts.length,
      parts,
    });
    expect(res.status).toBe(200);
  };
  await put("market", [
    {
      part: "all",
      body: { rows: [{ day: "2026-11-28", nifty_close: 123.45, sentences_json: '["Calm day."]' }] },
    },
  ]);
  await put("universe", [
    { part: "meta", body: { n: 1 } },
    {
      part: "s0000",
      body: { rows: [{ symbol: "TESTCO", name: "Test Company Ltd", exchange: "NSE" }] },
    },
  ]);
  await put("lists", [
    {
      part: "all",
      body: {
        rows: [
          {
            id: "top10:TESTCO",
            list: "top10",
            symbol: "TESTCO",
            exchange: "NSE",
            position: 1,
            reasons_json: "[]",
            updated_at: "2026-11-28T18:00:00+05:30",
          },
        ],
      },
    },
  ]);
  return { kv, db };
}
const COPY_AT = "2026-11-29T06:00:00.000Z"; // when the night's Parts were put in KV (NOW)

it("every query refused on a cold App: Today, Watchlist and Worth answer from the KV copy with the as-of time, never a 503", async () => {
  const { kv, db } = await publishedNight();
  refuse(db, "all");
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: kv } as never });

  const today = await t.app.request("/api/today");
  expect(today.status).toBe(200);
  expect(today.headers.get(PAUSED_HEADER)).toBe("1");
  expect(today.headers.get(AS_OF_HEADER)).toBe(COPY_AT);
  const td = (await today.json()) as {
    market: { nifty_close: number; sentences: string[] };
    groups: Record<string, unknown[]>;
    news: unknown[];
  };
  expect(td.market.nifty_close).toBe(123.45);
  expect(td.market.sentences).toEqual(["Calm day."]);
  expect(Object.values(td.groups).flat()).toEqual([]);
  expect(td.news).toEqual([]);

  const watch = await t.app.request("/api/watchlist");
  expect(watch.status).toBe(200);
  expect(watch.headers.get(PAUSED_HEADER)).toBe("1");
  expect(watch.headers.get(AS_OF_HEADER)).toBe(COPY_AT);
  expect(await watch.json()).toEqual({ back_from_snooze: [], items: [], not_now: [] });

  const worth = await t.app.request("/api/lists");
  expect(worth.status).toBe(200);
  expect(worth.headers.get(PAUSED_HEADER)).toBe("1"); // the calls need the database
  expect(worth.headers.get(AS_OF_HEADER)).toBe(COPY_AT);
  const w = (await worth.json()) as {
    counts: unknown;
    lists: { list: string; rows: { symbol: string; name: string | null; call: unknown }[] }[];
  };
  expect(w.counts).toBeNull();
  const top = w.lists.find((l) => l.list === "top10")?.rows ?? [];
  expect(top.map((r) => [r.symbol, r.name, r.call])).toEqual([
    ["TESTCO", "Test Company Ltd", null],
  ]);
});

it("every query refused: Holdings and Funds answer 'Some data is paused until 5:30 am' (503 with the db_limit header, not an error page)", async () => {
  const { kv, db } = await publishedNight();
  refuse(db, "all");
  const t = await makeApp({ now: NOW, db, env: { CONTROLS: kv } as never });
  for (const path of ["/api/portfolio/holdings", "/api/funds"]) {
    const res = await t.app.request(path);
    expect(res.status, path).toBe(503);
    expect(res.headers.get(DB_LIMIT_HEADER), path).toBe("1");
    expect(await res.json(), path).toEqual({ error: "db_limit", message: PAUSED_TEXT });
  }
});

it("every query refused, no KV copy yet: the screens say paused instead of failing, and a paused answer never replaces the last good one", async () => {
  const db = await seeded();
  const t = await makeApp({ now: NOW, db });
  const good = await t.app.request("/api/watchlist", { headers: { cookie: "p=1" } });
  expect(good.status).toBe(200);
  const etag = good.headers.get("etag");
  expect(good.headers.get(PAUSED_HEADER)).toBeNull();
  refuse(db, "all");
  const paused = await t.app.request("/api/watchlist", { headers: { cookie: "p=1" } });
  expect(paused.status).toBe(200);
  expect(paused.headers.get(PAUSED_HEADER)).toBe("1");
  expect(paused.headers.get("etag")).toBe(etag); // the last good answer, kept in memory, not the thin one
  expect(paused.headers.get(AS_OF_HEADER)).toBeTruthy();
  void KEY;
});

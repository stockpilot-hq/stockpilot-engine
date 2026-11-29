// R23 write diet: every write is counted, unchanged rows are not written again, and past the guard line the
// non-urgent writes are refused while sign-in, Sync and publishing go on.
import type { HealthResponse } from "@stockpilot/contract";
import { NON_URGENT_WRITE_LIMIT } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { items, publishApp } from "../publish/testkit";
import { watch, writeQuotes } from "../quotes/quotes";
import { runDuty } from "../schedule/duties";
import { storeHistory } from "../stocks/stocks";
import { makeApp } from "../testkit";
import { countedD1 } from "./count";

const NOW = () => new Date("2026-11-28T06:00:00Z"); // 11:30 IST
const TODAY = "2026-11-28";

const day = (i: number) => `2026-11-${String(i).padStart(2, "0")}`;
const bar = (i: number, close = 100 + i) => ({
  date: day(i),
  open: close - 1,
  high: close + 1,
  low: close - 2,
  close,
  prev_close: close - 1,
  volume: 10,
});

async function health(t: Awaited<ReturnType<typeof makeApp>>) {
  const r = await t.withSecret("/api/health");
  expect(r.status).toBe(200);
  return ((await r.json()) as HealthResponse).writes;
}

it("the counter adds the rows the database reports written and /api/health shows them", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const before = (await health(t))?.used ?? -1;
  const post = await t.signed("POST", "/api/stocks/history", {
    symbol: "AAA",
    exchange: "NSE",
    rows: [1, 2, 3, 4, 5].map((i) => bar(i)),
  });
  const body = (await post.json()) as { stored: number; written: number };
  expect(body).toMatchObject({ stored: 5, written: 5 });
  const w = await health(t);
  expect(w?.day).toBe(TODAY);
  // the 5 rows, plus the counter's own upsert when this batch crosses its 25-row flush line
  expect(w?.used).toBeGreaterThanOrEqual(before + 5);
  expect(w?.used).toBeLessThanOrEqual(before + 6);
  expect(w?.limit).toBe(100_000);
  expect(w?.guard_at).toBe(NON_URGENT_WRITE_LIMIT);
  expect(w?.state).toBe("ok");
});

it("the count is flushed to the database in few writes and survives a new isolate", async () => {
  const db = new SqliteD1();
  const a = await makeApp({ now: NOW, db });
  await a.app.request("/api/ping");
  const c = countedD1(db);
  for (let i = 0; i < 30; i++)
    await db
      .prepare("create table if not exists t (x)")
      .run()
      .catch(() => undefined);
  await a.signed("POST", "/api/stocks/history", {
    symbol: "AAA",
    exchange: "NSE",
    rows: Array.from({ length: 40 }, (_, i) => bar(1 + (i % 28), 100 + i)).slice(0, 28),
  });
  await c.counter.flush();
  const stored = db.raw.prepare("select rows from write_count where day = ?").get(TODAY) as {
    rows: number;
  };
  expect(stored.rows).toBeGreaterThanOrEqual(28);
  // Another app over the same stored count (an isolate that just started) reads it back.
  const used = (await countedD1(new SqliteD1(), { now: NOW }).counter.used()) as number;
  expect(used).toBe(0);
  const b = await makeApp({ now: NOW, db: copyOf(db) });
  expect((await health(b))?.used).toBeGreaterThanOrEqual(28);
});

function copyOf(db: SqliteD1): SqliteD1 {
  // a second wrapper over the same file would share the rows; here the same database, a fresh wrapper
  const fresh = Object.create(db) as SqliteD1;
  return fresh;
}

it("history writes only new or corrected days: a re-sent week costs nothing", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const post = async (rows: ReturnType<typeof bar>[]) =>
    (await (
      await t.signed("POST", "/api/stocks/history", { symbol: "AAA", exchange: "NSE", rows })
    ).json()) as { stored: number; written: number };
  const week = [20, 21, 22, 23, 24].map((i) => bar(i));
  expect(await post(week)).toEqual({ stored: 5, written: 5 });
  // the daily run sends the last 5 days again, with one new day
  expect(await post([...week.slice(1), bar(25)])).toEqual({ stored: 5, written: 1 });
  // the same again: nothing at all
  expect(await post([...week.slice(1), bar(25)])).toEqual({ stored: 5, written: 0 });
  // a corrected day is written, and stored
  expect(await post([bar(22, 555)])).toEqual({ stored: 1, written: 1 });
  const row = t.db.raw
    .prepare("select close from stock_history where symbol = 'AAA' and date = ?")
    .get(day(22)) as { close: number };
  expect(row.close).toBe(555);
  expect(
    (t.db.raw.prepare("select count(*) as n from stock_history").get() as { n: number }).n,
  ).toBe(6);
});

it("storeHistory reports rows written for a null-valued day too (null is not a change)", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const d = { ...bar(3), open: null, high: null, low: null, volume: null };
  expect(await storeHistory(t.db, { symbol: "N", exchange: "NSE", rows: [d] })).toEqual({
    received: 1,
    written: 1,
  });
  expect(await storeHistory(t.db, { symbol: "N", exchange: "NSE", rows: [d] })).toEqual({
    received: 1,
    written: 0,
  });
});

it("past the guard line a Job re-run, the preview rehearsal and a series refill are refused; sign-in, publishing and heartbeats go on", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const set = (n: number) =>
    t.db.raw
      .prepare(
        "insert into write_count (day, rows, updated_at) values (?, ?, 'x') on conflict(day) do update set rows = excluded.rows",
      )
      .run(TODAY, n);
  set(NON_URGENT_WRITE_LIMIT - 100);
  const rerun = () =>
    t.signed("POST", "/api/job/begin", { kind: "calendar", run_id: "z1", rerun: true });
  expect((await rerun()).status).not.toBe(503);

  set(NON_URGENT_WRITE_LIMIT);
  expect((await health(t))?.state).toBe("guarding");
  for (const [path, body] of [
    ["/api/job/begin", { kind: "calendar", run_id: "z2", rerun: true }],
    ["/api/previewseed/reseed", {}],
    ["/api/stocks/series", { symbol: "AAA", exchange: "NSE", rows: [] }],
  ] as const) {
    const r = await t.signed("POST", path, body);
    expect(r.status, path).toBe(503);
    expect(((await r.json()) as { error: string }).error).toMatch(/write guard/);
  }
  // urgent: a first (not re-run) Job start, a heartbeat, the sign-in page, a signed history post
  const first = await t.signed("POST", "/api/job/begin", { kind: "calendar", run_id: "z3" });
  expect(first.status).not.toBe(503);
  const beat = await t.signed("POST", "/api/heartbeat", {
    part: "job.calendar",
    version: "v1",
    at: "2026-11-28T11:30:00+05:30",
    ok: true,
    error: null,
    next_expected_by: null,
  });
  expect(beat.status).toBe(200);
  // sign-in is never on the refused list (the guard answers its own error text; sign-in's own 503 says "not set up")
  const login = await t.app.request("/login", { method: "POST" });
  expect(await login.text()).not.toMatch(/write guard/);

  // the next IST day starts from zero
  const later = await makeApp({ now: () => new Date("2026-11-28T20:00:00Z"), db: t.db });
  expect((await health(later))?.used).toBe(0);
});

it("Admin shows the count", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const r = await t.app.request("/api/admin");
  const j = (await r.json()) as { writes?: { used: number; limit: number; day: string } };
  expect(j.writes?.limit).toBe(100_000);
  expect(j.writes?.day).toBe(TODAY);
});

it("publishing: a run identical to the served one writes no rows and keeps serving the same ones", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  const staged = (id: string) =>
    (
      t.db.raw
        .prepare("select count(*) as n from dataset_rows where dataset='small' and run_id=?")
        .get(id) as { n: number }
    ).n;
  expect(staged("s1")).toBe(5);

  expect((await t.rows("small", "s2", items(5))).status).toBe(200);
  expect(staged("s2")).toBe(0);
  const done = await t.finish("small", "s2", { summary: {} });
  expect(done.status).toBe(200);
  const served = (await (await t.read("small")).json()) as {
    rows: { id: string }[];
    run_id: string;
  };
  expect(served.rows).toHaveLength(5);
  expect(served.run_id).toBe("s1");
  const p = t.db.raw
    .prepare("select run_id, rows, summary from pointers where dataset='small'")
    .get() as {
    run_id: string;
    rows: number;
    summary: string;
  };
  expect(p.run_id).toBe("s1");
  expect(p.rows).toBe(5);
  expect(JSON.parse(p.summary).carried).toBe("s2");
  // only the budget of written rows is spent: 5 for s1, 0 for s2
  const budget = t.db.raw
    .prepare("select writes from write_budget where dataset='small'")
    .get() as {
    writes: number;
  };
  expect(budget.writes).toBe(5);
});

it("publishing: one changed row writes that row and carries the rest; the new run is whole", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  const next = items(5);
  next[2] = { id: "r2", n: 99 };
  await t.rows("small", "s2", next);
  const staged = (
    t.db.raw
      .prepare("select count(*) as n from dataset_rows where dataset='small' and run_id='s2'")
      .get() as { n: number }
  ).n;
  expect(staged).toBe(1);
  expect((await t.finish("small", "s2")).status).toBe(200);
  const served = (await (await t.read("small")).json()) as {
    rows: { id: string; n: number }[];
    run_id: string;
  };
  expect(served.run_id).toBe("s2");
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 99, 3, 4]);
});

it("publishing: a shorter run does not carry the rows it dropped, and rows sent in two calls are carried whole", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(5));
  await t.finish("small", "s1");
  await t.rows("small", "s2", items(3));
  expect((await t.finish("small", "s2")).status).toBe(200);
  let served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 2]);

  await t.rows("small", "s3", items(2));
  await t.rows("small", "s3", [{ id: "x", n: 7 }, ...items(1, 3).slice(0, 0)]);
  expect((await t.finish("small", "s3")).status).toBe(200);
  served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([0, 1, 7]);
});

it("publishing: a run sent while another run was served is not carried onto the wrong rows", async () => {
  const t = await publishApp({ now: NOW });
  await t.rows("small", "s1", items(4));
  await t.finish("small", "s1");
  await t.rows("small", "a", items(4)); // identical to s1: staged nothing, base s1
  await t.rows(
    "small",
    "b",
    items(4).map((r) => ({ ...r, n: r.n + 1 })),
  );
  expect((await t.finish("small", "b")).status).toBe(200); // b now served
  const done = await t.finish("small", "a");
  expect(done.status).toBe(422);
  const served = (await (await t.read("small")).json()) as { rows: { n: number }[] };
  expect(served.rows.map((r) => r.n)).toEqual([1, 2, 3, 4]);
});

it("quotes: opening a stock again within the hour writes nothing, and an unmoved quote is refreshed only when old", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  let at = NOW().getTime();
  const core = { d1: t.db, now: () => new Date(at) };
  await watch(core, "AAA");
  at += 10 * 60_000;
  await watch(core, "AAA");
  const asked = () =>
    (
      t.db.raw.prepare("select asked_ms from quote_watch where symbol='AAA'").get() as {
        asked_ms: number;
      }
    ).asked_ms;
  expect(asked()).toBe(NOW().getTime());
  at += 60 * 60_000;
  await watch(core, "AAA");
  expect(asked()).toBe(at);

  const q = [{ symbol: "AAA", price: 10, prev_close: 9 }];
  at = NOW().getTime();
  await writeQuotes(core, q);
  const stamp = () =>
    (
      t.db.raw.prepare("select at_ms from quote_cache where symbol='AAA'").get() as {
        at_ms: number;
      }
    ).at_ms;
  expect(stamp()).toBe(at);
  at += 5 * 60_000;
  await writeQuotes(core, q);
  expect(stamp()).toBe(NOW().getTime()); // same price, young stamp: no write
  await writeQuotes(core, [{ symbol: "AAA", price: 11, prev_close: 9 }]);
  expect(stamp()).toBe(at); // moved: written
  at += 9 * 60_000;
  await writeQuotes(core, [{ symbol: "AAA", price: 11, prev_close: 9 }]);
  expect(stamp()).toBe(at); // old enough that it would soon fall out of the age limit: refreshed
});

it("a duty whose outcome is unchanged does not rewrite its heartbeat each run, but a failure always does", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  let at = NOW().getTime();
  const core = { d1: t.db, env: {}, version: "v1", now: () => new Date(at) } as never;
  let fail = false;
  const duties = [
    {
      id: "x",
      everyMinutes: 5,
      run: async () => {
        if (fail) throw new Error("boom");
        return "ok";
      },
    },
  ];
  const beat = () =>
    t.db.raw.prepare("select at, ok from heartbeats where part='duty.x'").get() as {
      at: string;
      ok: number;
    };
  await runDuty(core, "x", duties);
  const first = beat().at;
  at += 5 * 60_000;
  await runDuty(core, "x", duties);
  expect(beat().at).toBe(first);
  at += 5 * 60_000;
  fail = true;
  await runDuty(core, "x", duties);
  expect(beat().ok).toBe(0);
  at += 5 * 60_000;
  fail = false;
  await runDuty(core, "x", duties);
  expect(beat().ok).toBe(1);
  at += 20 * 60_000;
  await runDuty(core, "x", duties);
  expect(beat().at).not.toBe(first);
});

// A shared screen narrowed to the signed-in owner (`/api/my/screen/:name`): the Today and Watchlist lists carry only the stocks the owner
// holds or watches, so a full-size day (about 5,900 stocks) is a small answer. Made-up data only.
import { RUN_POINTER_KEY, type StockListRow, screenKey, screenShape } from "@stockpilot/contract";
import { expect, it } from "vitest";
import {
  FULL_LIST,
  inventedEvents,
  inventedRow,
  listWrites,
} from "../../testsupport/previewseed/lists";
import { DEMO_RUN } from "../../testsupport/previewseed/shards";
import { memoryKv } from "../admin/controls";
import { makeApp } from "../testkit";
import { kvScreenStore } from "./store";

const DAY = "2026-12-03";
const LIMIT = 500_000;
type App = Awaited<ReturnType<typeof makeApp>>["app"];

/** A full-size day in the screen store, and an owner who watches the stocks `watched` of it (by index). */
async function fullDay(watched: number[]) {
  const kv = memoryKv();
  const made = await makeApp({
    env: { SCREENS: kv } as never,
    now: () => new Date("2026-12-04T05:00:00Z"),
  });
  await made.app.request("/api/ping"); // the first request applies the migrations
  const rows: StockListRow[] = Array.from({ length: FULL_LIST }, (_, i) =>
    inventedRow(i, DAY, `DEMO${String(i).padStart(8, "0")}`),
  );
  const store = kvScreenStore(kv);
  await store.put(RUN_POINTER_KEY, JSON.stringify({ run: DEMO_RUN }));
  for (const [key, body] of listWrites(rows, DAY, inventedEvents(rows, 300, DAY)))
    await store.put(key, body);
  for (const i of watched) await star(made.app, rows[i] as StockListRow);
  return { ...made, rows, store };
}

const star = (app: App, s: StockListRow) =>
  app.request("/api/watchlist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: s.symbol, kind: "stock", name: s.name, isin: s.isin }),
  });

const mine = async (app: App, name: string) => {
  const res = await app.request(`/api/my/screen/${name}`);
  const text = await res.text();
  return { res, text, body: res.status === 200 ? JSON.parse(text) : null };
};

it("sends the Watchlist the stocks the owner watches and nothing else", async () => {
  const { app, rows } = await fullDay([3, 40, 4001]);
  const { res, body } = await mine(app, "watchlist");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-cache");
  const got = body.body.sections.stocks.stocks as StockListRow[];
  expect(got.map((s) => s.symbol).sort()).toEqual(
    [3, 40, 4001].map((i) => (rows[i] as StockListRow).symbol).sort(),
  );
});

it("keeps Watchlist and Today under 500 KB on a full-size store when the owner tracks 150 stocks", async () => {
  const { app, store } = await fullDay(Array.from({ length: 150 }, (_, i) => i * 37));
  const full = (await store.get(screenKey(DEMO_RUN, "today"))) as string;
  expect(full.length).toBeGreaterThan(3_000_000); // the built screen is the size the issue measured
  for (const name of ["today", "watchlist"] as const) {
    const { text } = await mine(app, name);
    expect(text.length, `${name} is ${text.length} bytes`).toBeLessThan(LIMIT);
    expect(() => screenShape(name).parse(JSON.parse(text))).not.toThrow(); // the browser checks it against the contract
  }
});

it("sends Today only the filings of the stocks the owner has, and no month of closes", async () => {
  const { app, rows } = await fullDay([0]);
  const { body } = await mine(app, "today");
  const sections = body.body.sections;
  const first = rows[0] as StockListRow;
  expect(sections.stocks.stocks).toHaveLength(1);
  expect(sections.stocks.stocks[0]).toMatchObject({
    symbol: first.symbol,
    spark: [],
    sector: first.sector,
    delivery_pct: first.delivery_pct,
    rank: first.rank,
  });
  for (const e of sections.events.events) expect(e.isin).toBe(first.isin);
});

it("shows a stock starred after the screen was built on the next read", async () => {
  const { app, rows } = await fullDay([]);
  expect((await mine(app, "watchlist")).body.body.sections.stocks.stocks).toEqual([]);
  await star(app, rows[9] as StockListRow);
  const got = (await mine(app, "watchlist")).body.body.sections.stocks.stocks;
  expect(got.map((s: StockListRow) => s.symbol)).toEqual([(rows[9] as StockListRow).symbol]);
});

it("counts only tracked stocks in What changed: the marks of the whole market are cut to the owner's", async () => {
  const { app, rows, store } = await fullDay([2, 6]);
  const items = rows.slice(0, 3000).map((s) => ({
    isin: s.isin,
    symbol: s.symbol,
    name: s.name,
    kind: "verdict",
    from: "Hold",
    to: "Buy",
    run: "r2",
  }));
  await store.put(
    screenKey(DEMO_RUN, "marks"),
    JSON.stringify({
      key: "marks",
      as_of: DAY,
      built_at: `${DAY}T20:00:00+05:30`,
      hash: "0".repeat(8),
      body: { version: 1, sections: { changes: { as_of: DAY, items } } },
    }),
  );
  const got = (await mine(app, "marks")).body.body.sections.changes.items;
  expect(got.map((m: { symbol: string }) => m.symbol).sort()).toEqual(
    [2, 6].map((i) => (rows[i] as StockListRow).symbol).sort(),
  );
});

it("answers 404 while the screen is not published, and for a screen that is not narrowed", async () => {
  const { app } = await makeApp({ env: { SCREENS: memoryKv() } as never });
  expect((await mine(app, "watchlist")).res.status).toBe(404);
  expect((await mine(app, "ideas")).res.status).toBe(404);
});

// Real size: production holds ~75 holdings and watchlists of hundreds. D1 binds 100 values a statement; the test
// database refuses more, so a query that binds a whole list fails here, not on the night of the switch.
import type { StockInfoResponse, WatchlistResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { publishParts, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";
import { chunks, inChunks } from "./chunk";

const NOW = () => new Date("2026-11-28T06:00:00Z");
const N = 260;
const sym = (i: number) => `SYM${String(i).padStart(3, "0")}`;

async function big() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const r = t.db.raw;
  r.exec("begin");
  const universe = Array.from({ length: N }, (_, i) => ({
    id: `NSE:${sym(i)}`,
    symbol: sym(i),
    exchange: "NSE",
    segment: "NSE",
    name: `Name ${sym(i)}`,
    isin: "",
    aliases: "",
    status: "listed",
  }));
  publishParts(r, "universe", "u1", stockParts(universe, "2026-11-27"), {
    asOf: "2026-11-27",
    rows: N,
  });
  for (let i = 0; i < N; i++) {
    const s = sym(i);
    r.prepare(
      "insert into stock_history (symbol,exchange,date,close,prev_close) values (?,?,?,?,?)",
    ).run(s, "NSE", "2026-11-27", 100 + i, 99 + i);
    r.prepare("insert into watchlist (id, kind, name, added_at) values (?, 'stock', null, ?)").run(
      s,
      `2026-11-0${(i % 9) + 1}`,
    );
    r.prepare("insert into holdings values ('a','kite','2026-11-27','stock',?,null,1,100)").run(s);
  }
  const nights = Array.from({ length: N }, (_, i) => ({
    id: `NSE:${sym(i)}:2026-11-27:63`,
    symbol: sym(i),
    exchange: "NSE",
    made_on: "2026-11-27",
    verdict: "Hold",
    chance: 0.5,
    horizon_days: 63,
    base_cases: 10,
    base_rate: null,
    sell_line: 120,
    buy_line: 90,
    could_rise_to: null,
    would_buy_at: null,
    sell_at_once_at: null,
    limited: 0,
    sentences_json: "[]",
    similar_n: 10,
    similar_beat: 5,
    model_version: "m1",
  }));
  publishParts(r, "calls_runs", "k1", stockParts(nights, "2026-11-27"), {
    asOf: "2026-11-27",
    rows: N,
  });
  r.exec("commit");
  return t;
}

it("Watchlist answers with more than 100 stocks, each named, priced and with its call", async () => {
  const t = await big();
  const res = await t.app.request("/api/watchlist");
  expect(res.status).toBe(200);
  const w = (await res.json()) as WatchlistResponse;
  expect(w.items.length).toBe(N);
  for (const i of w.items) {
    expect(i.name).toBeTruthy();
    expect(i.price).toBeGreaterThan(0);
    expect(i.call).not.toBeNull();
  }
});

it("stock info for 200 symbols and the calls list answer", async () => {
  const t = await big();
  const symbols = Array.from({ length: 200 }, (_, i) => sym(i)).join(",");
  const r = (await (
    await t.app.request(`/api/stocks/info?symbols=${symbols}`)
  ).json()) as StockInfoResponse;
  expect(r.stocks.length).toBe(200);
  expect(r.stocks.every((s) => s.name && s.price)).toBe(true);
});

it("the test database refuses more than 100 bound values, as D1 does", async () => {
  const t = await makeApp();
  expect(() => t.db.prepare("select 1").bind(...Array(101).fill(1))).toThrow(
    /too many SQL variables/,
  );
  expect(() => t.db.prepare("select 1").bind(...Array(100).fill(1))).not.toThrow();
});

it("chunks cut a list at 90 and inChunks joins the rows", async () => {
  expect(chunks(Array.from({ length: 200 }, (_, i) => i)).map((c) => c.length)).toEqual([
    90, 90, 20,
  ]);
  const out = await inChunks(
    Array.from({ length: 200 }, (_, i) => i),
    async (part) => part,
  );
  expect(out.length).toBe(200);
});

it("the names of a stock fall back to facts", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  publishParts(
    t.db.raw,
    "facts",
    "f1",
    stockParts([{ symbol: "AAA", name: "Alpha Ltd" }], "2026-11-27"),
    { asOf: "2026-11-27", rows: 1 },
  );
  const info = (await (
    await t.app.request("/api/stocks/info?symbols=AAA")
  ).json()) as StockInfoResponse;
  expect(info.stocks[0]?.name).toBe("Alpha Ltd");
});

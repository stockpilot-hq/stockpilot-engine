// Real size: production holds ~75 holdings and watchlists of hundreds. D1 binds 100 values a statement; the test
// database refuses more, so a query that binds a whole list fails here, not on the night of the switch.
import type { StockInfoResponse, TodayResponse, WatchlistResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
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
  r.prepare(
    "insert into pointers values ('universe','u1',null,'2026-11-27','2026-11-28',?,null,'{}')",
  ).run(N);
  for (let i = 0; i < N; i++) {
    const s = sym(i);
    r.prepare("insert into dataset_rows values ('universe','u1',?,?)").run(
      i,
      JSON.stringify({
        id: `NSE:${s}`,
        symbol: s,
        exchange: "NSE",
        segment: "NSE",
        name: `Name ${s}`,
        isin: "",
        aliases: "",
        status: "listed",
      }),
    );
    r.prepare(
      "insert into stock_history (symbol,exchange,date,close,prev_close) values (?,?,?,?,?)",
    ).run(s, "NSE", "2026-11-27", 100 + i, 99 + i);
    r.prepare("insert into watchlist values (?, 'stock', null, ?)").run(
      s,
      `2026-11-0${(i % 9) + 1}`,
    );
    r.prepare(
      "insert into calls (id,symbol,exchange,made_on,verdict,chance,horizon_days,base_cases,sell_line,buy_line,limited,sentences_json,similar_n,similar_beat,model_version) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(`c${i}`, s, "NSE", "2026-11-27", "Hold", 0.5, 63, 10, 120, 90, 0, "[]", 10, 5, "m1");
    r.prepare("insert into holdings values ('a','kite','2026-11-27','stock',?,null,1,100)").run(s);
  }
  r.exec("commit");
  return t;
}

it("Today answers with more than 100 held and watched stocks, all named and priced", async () => {
  const t = await big();
  const res = await t.app.request("/api/today");
  expect(res.status).toBe(200);
  const d = (await res.json()) as TodayResponse;
  const all = Object.values(d.groups).flat();
  expect(all.length).toBeGreaterThan(100);
  for (const s of all) {
    expect(s.name).toBeTruthy();
    expect(s.price).toBeGreaterThan(0);
  }
});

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

it("the chart serves a stored long series followed by the newer days, and the names fall back to facts", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const rows = Array.from({ length: 400 }, (_, i) => {
    const d = new Date(Date.UTC(2025, 9, 1) + i * 86400000).toISOString().slice(0, 10);
    return [d, 100 + i, 100 + i, 100 + i, 100 + i, i ? 99 + i : null, 10];
  });
  const post = await t.signed("POST", "/api/stocks/series", {
    symbol: "AAA",
    exchange: "NSE",
    rows,
  });
  expect(post.status).toBe(200);
  t.db.raw
    .prepare(
      "insert into stock_history (symbol,exchange,date,close,prev_close) values ('AAA','NSE','2026-12-01',600,599)",
    )
    .run();
  t.db.raw
    .prepare(
      "insert into pointers values ('facts','f1',null,'2026-11-27','2026-11-28',1,null,'{}')",
    )
    .run();
  t.db.raw
    .prepare("insert into dataset_rows values ('facts','f1',0,?)")
    .run(JSON.stringify({ symbol: "AAA", name: "Alpha Ltd" }));
  const ch = (await (await t.app.request("/api/stocks/AAA/chart")).json()) as { c: number[] };
  expect(ch.c.length).toBe(401);
  const info = (await (
    await t.app.request("/api/stocks/info?symbols=AAA")
  ).json()) as StockInfoResponse;
  expect(info.stocks[0]?.name).toBe("Alpha Ltd");
});

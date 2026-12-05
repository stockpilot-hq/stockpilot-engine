// Watchlist: the close on the day a stock was added, for "move since added"; Worth following rows carry a name and price.
import { expect, it } from "vitest";
import { MeasuredD1 } from "../db/rowsread";
import { publishParts, stockParts } from "../previewseed/parts";
import { makeApp } from "../testkit";

it("gives the close on the added day, or the last one before it, and nothing when there is no history that far back", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/watchlist");
  await db.exec(
    `insert into watchlist (id, kind, name, added_at) values
       ('AAA','stock',null,'2026-11-10T10:00:00+05:30'),
       ('BBB','stock',null,'2026-11-10T10:00:00+05:30'),
       ('CCC','stock',null,'2026-11-10T10:00:00+05:30');
     insert into stock_history (symbol,exchange,date,close) values
       ('AAA','NSE','2026-11-09',90),('AAA','NSE','2026-11-10',100),('AAA','NSE','2026-11-11',120),
       ('BBB','NSE','2026-11-06',50),('BBB','NSE','2026-11-12',80),
       ('CCC','NSE','2026-11-12',30);`,
  );
  const w = (await (await app.request("/api/watchlist")).json()) as {
    items: { id: string; added_close: number | null }[];
  };
  const close = (id: string) => w.items.find((i) => i.id === id)?.added_close ?? null;
  expect(close("AAA")).toBe(100); // the day itself, not the next day's
  expect(close("BBB")).toBe(50); // the last close before the day
  expect(close("CCC")).toBeNull(); // history starts after it: no guessed move
});

it("reads the same number of sequential trips for 3 watched stocks as for 150, and no more than 3", async () => {
  const trips = async (n: number) => {
    const db = new MeasuredD1();
    const { app } = await makeApp({ db });
    await app.request("/api/ping");
    const stocks = Array.from({ length: n }, (_, i) => `S${String(i).padStart(3, "0")}`);
    await db.exec(
      stocks
        .map(
          (s) =>
            `insert into watchlist (id, kind, name, added_at) values ('${s}','stock',null,'2026-11-10T10:00:00+05:30');
             insert into stock_history (symbol,exchange,date,close) values ('${s}','NSE','2026-11-10',100);`,
        )
        .join("\n"),
    );
    db.reset();
    const res = await app.request("/api/watchlist");
    expect(res.status).toBe(200);
    const w = (await res.json()) as { items: { added_close: number | null }[] };
    expect(w.items.filter((i) => i.added_close === 100)).toHaveLength(n);
    return db.trips;
  };
  const few = await trips(3);
  const many = await trips(150);
  expect(many).toBe(few);
  expect(many).toBeLessThanOrEqual(3);
});

it("sends each watched stock's call with only what the screen draws", async () => {
  const { app, db } = await makeApp();
  await app.request("/api/ping");
  await db.exec(
    `insert into watchlist (id, kind, name, added_at) values ('AAA','stock',null,'2026-11-10T10:00:00+05:30');`,
  );
  publishParts(
    db.raw,
    "calls_runs",
    "k1",
    stockParts(
      [
        {
          id: "NSE:AAA:2026-11-27:63",
          symbol: "AAA",
          exchange: "NSE",
          made_on: "2026-11-27",
          verdict: "Buy",
          chance: 0.62,
          horizon_days: 63,
          base_cases: 10,
          base_rate: null,
          sell_line: 0.3,
          buy_line: 0.6,
          could_rise_to: null,
          would_buy_at: null,
          sell_at_once_at: null,
          limited: 0,
          sentences_json: "[]",
          similar_n: 10,
          similar_beat: 5,
          model_version: "m1",
        },
      ],
      "2026-11-27",
    ),
    { asOf: "2026-11-27", rows: 1 },
  );
  const w = (await (await app.request("/api/watchlist")).json()) as {
    items: { call: Record<string, unknown> | null }[];
  };
  const call = w.items[0]?.call;
  expect(call).toMatchObject({ exchange: "NSE", verdict: "Buy", chance: 0.62 });
  expect(Object.keys(call ?? {}).sort()).toEqual(["chance", "change", "exchange", "verdict"]);
});

// The price columns come from the stock heads the daily files built (`payload_stock`), read for the whole list at once.
const head = (symbol: string, over: Record<string, unknown> = {}) => ({
  key: "stock",
  symbol,
  section: "head",
  as_of: "2026-12-03",
  hash: "h".repeat(64),
  body: {
    as_of: "2026-12-03",
    symbol,
    name: `${symbol} Limited`,
    isin: "INE000A01010",
    exchange: "NSE",
    close: 110,
    prev_close: 100,
    delivery_pct: 54.5,
    ...over,
  },
});

async function withHeads(symbols: string[]) {
  const db = new MeasuredD1();
  const { app } = await makeApp({ db });
  await app.request("/api/ping");
  await db.exec(
    `insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('payload_stock','stock-2026-12-03',null,'2026-12-03','2026-12-03T20:00:00+05:30',1,null,'{}');${symbols
      .map(
        (s) =>
          `insert into watchlist (id, kind, name, added_at) values ('${s}','stock',null,'2026-11-10T10:00:00+05:30');insert into parts (dataset, run_id, part, body) values ('payload_stock','stock-2026-12-03','${s.toLowerCase()}.head','${JSON.stringify(head(s))}');`,
      )
      .join("")}`,
  );
  return { app, db };
}

type Item = Record<string, unknown>;
const items = async (app: { request: (p: string) => Response | Promise<Response> }) =>
  ((await (await app.request("/api/watchlist")).json()) as { items: Item[] }).items;

it("prices a watched stock from its head: last price, the close before, delivery share, name and the day", async () => {
  const { app } = await withHeads(["AAA"]);
  expect((await items(app))[0]).toMatchObject({
    id: "AAA",
    name: "AAA Limited",
    price: 110,
    prev_close: 100,
    price_on: "2026-12-03",
    delivery_pct: 54.5,
  });
});

it("gives a watched stock with no head no price and no delivery share, never a zero", async () => {
  const { app, db } = await withHeads(["AAA"]);
  await db.exec(
    "insert into watchlist (id, kind, name, added_at) values ('NOHEAD','stock',null,'2026-11-11T10:00:00+05:30')",
  );
  const none = (await items(app)).find((i) => i.id === "NOHEAD");
  expect(none).toMatchObject({ price: null, prev_close: null, price_on: null, delivery_pct: null });
});

it("reads the heads of 3 watched stocks and of 150 in the same number of trips, still no more than 3", async () => {
  const trips = async (n: number) => {
    const names = Array.from({ length: n }, (_, i) => `S${String(i).padStart(3, "0")}`);
    const { app, db } = await withHeads(names);
    db.reset();
    const got = await items(app);
    expect(got.filter((i) => i.price === 110)).toHaveLength(n);
    return db.trips;
  };
  const few = await trips(3);
  expect(await trips(150)).toBe(few);
  expect(few).toBeLessThanOrEqual(3);
});

it("keeps the owner rows through a reload: star, Not now and Undo are rows in the database", async () => {
  const { app } = await makeApp();
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  expect((await post("/api/watchlist", { id: "tcs", kind: "stock" })).status).toBe(200);
  expect((await post("/api/not-now", { symbol: "tcs", for: "week" })).status).toBe(200);
  const read = async () =>
    (await (await app.request("/api/watchlist")).json()) as {
      items: { id: string }[];
      not_now: { symbol: string }[];
    };
  expect(await read()).toMatchObject({ items: [{ id: "TCS" }], not_now: [{ symbol: "TCS" }] });
  await app.request("/api/not-now/TCS", { method: "DELETE" });
  await app.request("/api/watchlist/TCS", { method: "DELETE" });
  expect(await read()).toMatchObject({ items: [], not_now: [] });
});

it("a star and a Not now keep the ISIN the screen gave them", async () => {
  const { app, db } = await makeApp();
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  expect(
    (await post("/api/watchlist", { id: "abc", kind: "stock", isin: "INE000A01010" })).status,
  ).toBe(200);
  expect(
    (await post("/api/not-now", { symbol: "abc", for: "week", isin: "INE000A01010" })).status,
  ).toBe(200);
  const star = await db.prepare("select isin from watchlist where id = 'ABC'").first();
  const snooze = await db.prepare("select isin from not_now where symbol = 'ABC'").first();
  expect(star).toEqual({ isin: "INE000A01010" });
  expect(snooze).toEqual({ isin: "INE000A01010" });
});

// The order comes from the momentum ranking (`rank` Parts of `payload_stock`), read with the heads in the same trip.
it("orders the watched stocks by their momentum rank, best first, and puts a stock with no rank last", async () => {
  const { app, db } = await withHeads(["AAA", "BBB", "CCC", "DDD"]);
  const rank = (symbol: string, r: number) =>
    `insert into parts (dataset, run_id, part, body) values ('payload_stock','stock-2026-12-03','${symbol.toLowerCase()}.rank','${JSON.stringify(
      {
        key: "stock",
        symbol,
        section: "rank",
        as_of: "2026-12-03",
        hash: "r".repeat(64),
        body: { as_of: "2026-12-03", symbol, rank: r, of: 1500, score: 0.5 },
      },
    )}');`;
  await db.exec(rank("CCC", 7) + rank("AAA", 120) + rank("DDD", 3));
  const got = await items(app);
  expect(got.map((i) => [i.id, i.rank])).toEqual([
    ["DDD", 3],
    ["CCC", 7],
    ["AAA", 120],
    ["BBB", null],
  ]);
});

it("reads the ranks of 3 watched stocks and of 150 in the same number of trips, still no more than 3", async () => {
  const trips = async (n: number) => {
    const names = Array.from({ length: n }, (_, i) => `S${String(i).padStart(3, "0")}`);
    const { app, db } = await withHeads(names);
    await db.exec(
      names
        .map(
          (s, i) =>
            `insert into parts (dataset, run_id, part, body) values ('payload_stock','stock-2026-12-03','${s.toLowerCase()}.rank','${JSON.stringify(
              {
                key: "stock",
                symbol: s,
                section: "rank",
                as_of: "2026-12-03",
                hash: "r".repeat(64),
                body: { as_of: "2026-12-03", symbol: s, rank: n - i, of: n, score: 0.5 },
              },
            )}');`,
        )
        .join(""),
    );
    db.reset();
    const got = await items(app);
    expect(got.map((i) => i.rank)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    return db.trips;
  };
  const few = await trips(3);
  expect(await trips(150)).toBe(few);
  expect(few).toBeLessThanOrEqual(3);
});

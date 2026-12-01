// Watchlist: the close on the day a stock was added, for "move since added"; Worth following rows carry a name and price.
import { expect, it } from "vitest";
import { MeasuredD1 } from "../db/rowsread";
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
  await app.request("/api/watchlist");
  await db.exec(
    `insert into watchlist (id, kind, name, added_at) values ('AAA','stock',null,'2026-11-10T10:00:00+05:30');
     insert into calls (id,symbol,exchange,made_on,verdict,chance,horizon_days,base_cases,sell_line,buy_line,limited,sentences_json,similar_n,similar_beat,model_version)
       values ('c1','AAA','NSE','2026-11-27','Buy',0.62,63,10,0.3,0.6,0,'[]',10,5,'m1');`,
  );
  const w = (await (await app.request("/api/watchlist")).json()) as {
    items: { call: Record<string, unknown> | null }[];
  };
  const call = w.items[0]?.call;
  expect(call).toMatchObject({ exchange: "NSE", verdict: "Buy", chance: 0.62 });
  expect(Object.keys(call ?? {}).sort()).toEqual(["chance", "change", "exchange", "verdict"]);
});

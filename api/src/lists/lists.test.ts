// Watchlist: the close on the day a stock was added, for "move since added"; Worth following rows carry a name and price.
import { expect, it } from "vitest";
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

import { expect, it } from "vitest";
import { makeApp } from "../testkit";

it("lists the watched stocks for a signed Job and refuses an unsigned call", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T06:00:00Z") });
  await t.app.request("/api/ping");
  t.db.raw
    .prepare("insert into watchlist (id, kind, name, added_at) values (?, ?, ?, ?), (?, ?, ?, ?)")
    .run(
      "abc",
      "stock",
      null,
      "2026-11-01T00:00:00+05:30",
      "xyz",
      "fund",
      null,
      "2026-11-01T00:00:00+05:30",
    );
  const ok = await t.signed("GET", "/api/ingest/watched-symbols");
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ symbols: ["ABC"] });
  expect((await t.app.request("/api/ingest/watched-symbols")).status).toBe(401);
});

it("lists the held and watched stocks (symbols and ISINs) for a signed Job, the newest holdings snapshot only, and refuses an unsigned call", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-29T06:00:00Z") });
  await t.app.request("/api/ping");
  t.db.raw
    .prepare("insert into watchlist (id, kind, isin, added_at) values (?, ?, ?, ?), (?, ?, ?, ?)")
    .run(
      "abc",
      "stock",
      "isin-a",
      "2026-11-01T00:00:00+05:30",
      "fnd",
      "fund",
      null,
      "2026-11-01T00:00:00+05:30",
    );
  const hold = t.db.raw.prepare(
    "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values ('a', 'kite', ?, ?, ?, ?, 1, 1)",
  );
  hold.run("2026-11-01", "stock", "OLD", "isin-old");
  hold.run("2026-11-28", "stock", "xyz", "isin-c");
  hold.run("2026-11-28", "mf", "FUNDX", null);
  const ok = await t.signed("GET", "/api/ingest/tracked");
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ symbols: ["ABC", "XYZ"], isins: ["isin-a", "isin-c"] });
  expect((await t.app.request("/api/ingest/tracked")).status).toBe(401);
});

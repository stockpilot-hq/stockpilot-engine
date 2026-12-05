// The invented screens seed feeds the real routes: Watchlist and the stock info route name and price stocks.
import type { StockInfoResponse, WatchlistResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { seedScreens } from "./screens";

const NOW = () => new Date("2026-11-28T06:00:00Z");

async function seeded() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // first request applies the migrations
  await seedScreens(t.db as never, { now: NOW });
  return t;
}

it("Watchlist rows carry a price and its day", async () => {
  const t = await seeded();
  const w = (await (await t.app.request("/api/watchlist")).json()) as WatchlistResponse;
  expect(w.items.length).toBe(5);
  for (const i of w.items) {
    expect(i.name).toBeTruthy();
    expect(i.price).toBeGreaterThan(0);
    expect(i.price_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
});

it("/api/stocks/info names and prices several symbols, and ignores a bad one", async () => {
  const t = await seeded();
  const r = (await (
    await t.app.request("/api/stocks/info?symbols=ARTX,bhcm,NOPE,../x")
  ).json()) as StockInfoResponse;
  const by = new Map(r.stocks.map((s) => [s.symbol, s]));
  expect(by.get("ARTX")?.name).toBe("Aranya Textiles");
  expect(by.get("BHCM")?.price).toBeGreaterThan(0);
  expect(by.get("NOPE")).toMatchObject({ name: null, price: null, price_on: null });
  expect(by.has("../X")).toBe(false);
});

it("with an empty database Watchlist and info answer calmly", async () => {
  const t = await makeApp({ now: NOW });
  expect(
    ((await (await t.app.request("/api/watchlist")).json()) as WatchlistResponse).items,
  ).toEqual([]);
  expect(
    ((await (await t.app.request("/api/stocks/info?symbols=")).json()) as StockInfoResponse).stocks,
  ).toEqual([]);
});

it("the large seed has about 75 held and 40 watched", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await seedScreens(t.db as never, { now: NOW, large: true });
  const w = (await (await t.app.request("/api/watchlist")).json()) as WatchlistResponse;
  expect(w.items.length).toBe(40);
});

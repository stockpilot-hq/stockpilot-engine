// The invented screens seed feeds the real routes: Today, Watchlist and the stock info route all name and price stocks.
import type { StockInfoResponse, TodayResponse, WatchlistResponse } from "@stockpilot/contract";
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

it("Today names and prices every stock, with a Buy under Close to a buy", async () => {
  const t = await seeded();
  const d = (await (await t.app.request("/api/today")).json()) as TodayResponse;
  const all = Object.values(d.groups).flat();
  expect(all.length).toBeGreaterThan(5);
  for (const s of all) {
    expect(s.name).toBeTruthy();
    expect(s.price).toBeGreaterThan(0);
    expect(s.price_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
  expect(d.groups.close_to_buy.map((s) => s.symbol)).toContain("CHPH");
  expect(d.groups.sell.map((s) => s.symbol)).toEqual(["ARTX"]);
  expect(d.line_stocks.map((s) => s.symbol)).toEqual(["ARTX"]);
});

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

it("with an empty database Today, Watchlist and info answer calmly", async () => {
  const t = await makeApp({ now: NOW });
  const d = (await (await t.app.request("/api/today")).json()) as TodayResponse;
  expect(Object.values(d.groups).flat()).toEqual([]);
  expect(d.line_stocks).toEqual([]);
  expect(
    ((await (await t.app.request("/api/watchlist")).json()) as WatchlistResponse).items,
  ).toEqual([]);
  expect(
    ((await (await t.app.request("/api/stocks/info?symbols=")).json()) as StockInfoResponse).stocks,
  ).toEqual([]);
});

it("Today rows carry a sector, a month of closes, and whether we hold them; news names held or watched stocks", async () => {
  const t = await seeded();
  const d = (await (await t.app.request("/api/today")).json()) as TodayResponse;
  const all = Object.values(d.groups).flat();
  for (const s of all) {
    expect(s.sector).toBeTruthy();
    expect(s.spark.length).toBeGreaterThan(10);
  }
  expect(all.find((s) => s.symbol === "ARTX")?.held).toBe(true);
  expect(all.find((s) => s.symbol === "CHPH")?.held).toBe(false);
  expect(d.news.map((n) => [n.symbol, n.direction])).toEqual(
    expect.arrayContaining([
      ["ARTX", "bad"],
      ["CHPH", "good"],
    ]),
  );
});

it("the large seed has about 75 held and 40 watched", async () => {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await seedScreens(t.db as never, { now: NOW, large: true });
  const w = (await (await t.app.request("/api/watchlist")).json()) as WatchlistResponse;
  expect(w.items.length).toBe(40);
  const d = (await (await t.app.request("/api/today")).json()) as TodayResponse;
  expect(
    Object.values(d.groups)
      .flat()
      .filter((s) => s.held).length,
  ).toBeGreaterThan(60);
});

// The row budget (brief D11): a screen open reads at most 300 rows, uncached, on a database seeded at full size
// (about 8,000 stocks). Rows read are estimated from SQLite's query plan (api/src/db/rowsread.ts), because the local
// adapter reports none. Each route runs on a fresh app over a fresh database handle, so no Worker memory helps: that is a cold open.
//
// A route over the budget today is named in OVER_TODAY with the reason and the slice that brings it down. The test
// fails if a listed route comes in under budget (take it off the list: the slice worked) and if an unlisted one goes over.
import { describe, expect, it } from "vitest";
import { MeasuredD1 } from "./db/rowsread";
import { FULL_STOCKS, seedFull } from "./previewseed/full";
import { seedScreens } from "./previewseed/screens";
import { makeApp } from "./testkit";

export const BUDGET = 300;
const NOW = () => new Date("2026-11-28T06:00:00Z");

/** Screen -> the routes one open calls (from web/src/panes). */
export const SCREENS: Record<string, string[]> = {
  today: ["/api/flags", "/api/today"],
  holdings: [
    "/api/flags",
    "/api/portfolio/holdings",
    "/api/portfolio/budget",
    "/api/portfolio/mix",
    "/api/portfolio/settings",
    "/api/portfolio/trades",
    "/api/stocks/info?symbols=ARTX,BHCM,DHLG",
  ],
  watchlist: ["/api/flags", "/api/watchlist", "/api/stocks/info?symbols=CHPH,FACH,GGPW"],
  market: ["/api/flags", "/api/market/indices", "/api/news"],
  stock: [
    "/api/stocks/ARTX",
    "/api/stocks/ARTX/chart",
    "/api/facts/ARTX",
    "/api/calls/ARTX",
    "/api/news/stock/ARTX",
  ],
};

/** Routes known to read more than BUDGET rows on the full-size seed until the slice named here lands (S2). */
const S2 = "reads dataset_rows with json_extract; S2 serves it from parts";
const OVER_TODAY: Record<string, string> = {
  "/api/today": `7,653 rows when listed: ${S2}`,
  "/api/watchlist": `3,477 rows when listed: ${S2}`,
  "/api/news": `first 100 items by seq: the estimate charges a run lookup its average size: ${S2}`,
  "/api/news/stock/ARTX": `item lookup by id has no index yet: ${S2}`,
  "/api/stocks/info?symbols=ARTX,BHCM,DHLG": `330 rows when listed, just over: ${S2}`,
  "/api/stocks/info?symbols=CHPH,FACH,GGPW": `329 rows when listed, just over: ${S2}`,
  "/api/stocks/ARTX": `644 rows when listed: ${S2}`,
  "/api/stocks/ARTX/chart": `323 rows when listed, just over: ${S2}`,
};

let db: MeasuredD1;
async function seeded() {
  if (db) return db;
  db = new MeasuredD1();
  const t = await makeApp({ now: NOW, db });
  await t.app.request("/api/ping"); // applies the migrations
  await seedScreens(db as never, { now: NOW, large: true });
  seedFull(db);
  return db;
}

/** Rows one route reads on a cold app over the full-size seed. */
export async function coldRead(path: string): Promise<{ status: number; rows: number }> {
  const d = await seeded();
  // A new identity for the same database: Worker memory is keyed by the database object, so nothing is carried over.
  const cold = new Proxy(d, {
    get: (t, k) => {
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  const t = await makeApp({ now: NOW, db: cold });
  await t.app.request("/api/ping");
  d.reset();
  const res = await t.app.request(path);
  return { status: res.status, rows: d.rowsRead };
}

it("the seed is at full size", async () => {
  const d = await seeded();
  const n = (
    d.raw.prepare("select count(*) as n from dataset_rows where dataset = 'universe'").get() as {
      n: number;
    }
  ).n;
  expect(n).toBeGreaterThanOrEqual(FULL_STOCKS);
});

describe.each(Object.entries(SCREENS))("%s open", (_screen, routes) => {
  it.each(routes)("%s reads at most 300 rows", async (path) => {
    const { status, rows } = await coldRead(path);
    expect(status, `${path} answered ${status}`).toBeLessThan(500);
    const known = OVER_TODAY[path];
    if (known) {
      expect(
        rows,
        `${path} is listed as over budget (${known}) but reads ${rows}: remove it from OVER_TODAY`,
      ).toBeGreaterThan(BUDGET);
    } else {
      expect(rows, `${path} reads ${rows} rows, over ${BUDGET}`).toBeLessThanOrEqual(BUDGET);
    }
  });
});

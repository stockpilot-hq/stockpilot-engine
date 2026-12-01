// What one route costs on a cold app over the full-size seed (about 8,000 stocks): rows read and sequential round
// trips. Shared by the row budget test (budget.test.ts) and the round-trip test (roundtrips.test.ts).

import { seedFull } from "../previewseed/full";
import { seedScreens } from "../previewseed/screens";
import { makeApp } from "../testkit";
import { MeasuredD1 } from "./rowsread";

export const BUDGET = 300;
const NOW = () => new Date("2026-11-28T06:00:00Z");

/** Screen -> the routes one open calls (from web/src/panes). */
export const SCREENS: Record<string, string[]> = {
  today: ["/api/flags", "/api/today"],
  // Holdings (the portfolio screen, plan card included): the one overview read, the Sync line, and the saved stars the
  // header's search box loads on every screen (`useStarsLoaded`). The budget and mix routes are writes, not reads.
  holdings: ["/api/flags", "/api/portfolio/overview", "/api/sync", "/api/watchlist"],
  watchlist: ["/api/flags", "/api/watchlist", "/api/stocks/info?symbols=CHPH,FACH,GGPW"],
  market: ["/api/flags", "/api/market/indices", "/api/news"],
  stock: [
    "/api/stocks/ARTX",
    "/api/stocks/ARTX/chart",
    "/api/facts/ARTX",
    "/api/calls/ARTX",
    "/api/news/stock/ARTX",
  ],
  // The search box (every screen's header): reads the universe parts, not the universe's rows.
  search: ["/api/stocks/search?q=art"],
};

let db: MeasuredD1;
export async function seeded() {
  if (db) return db;
  db = new MeasuredD1();
  const t = await makeApp({ now: NOW, db });
  await t.app.request("/api/ping"); // applies the migrations
  await seedScreens(db as never, { now: NOW, large: true });
  seedFull(db);
  return db;
}

/** Rows read, and the longest chain of database round trips, by one route on a cold app over the full-size seed. */
export async function coldRead(
  path: string,
): Promise<{ status: number; rows: number; trips: number }> {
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
  return { status: res.status, rows: d.rowsRead, trips: d.trips };
}

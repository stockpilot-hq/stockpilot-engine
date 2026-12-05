// What one route costs on a cold app over the full-size seed (about 8,000 stocks): rows read and sequential round
// trips. Shared by the row budget test (budget.test.ts) and the round-trip test (roundtrips.test.ts).

import { seedFull } from "../previewseed/full";
import { seedScreens } from "../previewseed/screens";
import { makeApp } from "../testkit";
import { MeasuredD1 } from "./rowsread";

const NOW = () => new Date("2026-11-28T06:00:00Z");

/** Screen -> the database routes one open calls (the screen itself comes from the screen store, not from rows). */
export const SCREENS: Record<string, string[]> = {
  today: ["/api/flags", "/api/pointer/run", "/api/owner-data"],
  // Holdings (the portfolio screen, plan card included): the one overview read and the Sync line, with the owner-data call
  // the header's search box and stars use. The budget and mix routes are writes, not reads.
  holdings: ["/api/flags", "/api/portfolio/overview", "/api/sync", "/api/owner-data"],
  watchlist: ["/api/flags", "/api/pointer/run", "/api/owner-data"],
  market: ["/api/flags", "/api/pointer/run"],
  stock: ["/api/pointer/run", "/api/owner-data", "/api/portfolio/trades", "/api/analyse/ARTX"],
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

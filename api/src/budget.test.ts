// The one D1 budget gate (spec #321, #330, #647): each route's cold read on a database seeded at full size (about 8,000 stocks)
// stays within its ceiling below. Rows read are estimated from SQLite's query plan (api/src/db/rowsread.ts), because the local
// adapter reports none. Each route runs on a fresh app over a fresh database handle, so no Worker memory helps: that is a cold
// open. If a route goes over, fix the route; never raise a ceiling.
import { describe, expect, it } from "vitest";
import { coldRead, seeded } from "../testsupport/coldread";
import { FULL_STOCKS } from "../testsupport/previewseed/full";

/** Rows one cold read of each route may read, with the paths that make it. A screen open is a few of these (spec #640). */
const ROUTE_CEILINGS: Record<string, { ceiling: number; probe: string[] }> = {
  // The stock pane draws the owner's buys and sells as dots, so every stock open reads the trades.
  trades: { ceiling: 500, probe: ["/api/portfolio/trades"] },
  portfolio: { ceiling: 6000, probe: ["/api/portfolio/overview", "/api/portfolio/holdings"] },
  feedback: { ceiling: 100, probe: ["/api/feedback"] },
  // The morning email page: the run pointer, the `today` screen and the owner's small tables.
  email: { ceiling: 200, probe: ["/api/email/preview/owner"] },
  // Today, Watchlist and the marks, narrowed to the owner: the pointer, the built screen and the owner's small tables.
  my_screen: { ceiling: 200, probe: ["/api/my/screen/today"] },
  // The watchlist, the latest holdings, the hidden stocks, the month's budget and its buys.
  owner_data: { ceiling: 200, probe: ["/api/owner-data"] },
};

it("the seed is at full size", async () => {
  const d = await seeded();
  // The stocks live in the shard screens: count every entry of every shard of the demo run.
  const shards = d.raw
    .prepare("select body from screen_store where key like 'screen:%:stock-%'")
    .all() as {
    body: string;
  }[];
  const stocks = shards.reduce(
    (n, s) =>
      n + Object.keys((JSON.parse(s.body) as { body: { stocks: object } }).body.stocks).length,
    0,
  );
  expect(stocks).toBeGreaterThanOrEqual(FULL_STOCKS);
});

describe.each(Object.entries(ROUTE_CEILINGS))("%s", (name, route) => {
  it(`cold-reads at most ${route.ceiling} rows`, async () => {
    let total = 0;
    const per: string[] = [];
    for (const path of route.probe) {
      const { status, rows } = await coldRead(path);
      expect(status, `${path} answered ${status}`).toBeLessThan(500);
      total += rows;
      per.push(`${path}=${rows}`);
    }
    expect(
      total,
      `${name} reads ${total} rows, over its ceiling ${route.ceiling} in ROUTE_CEILINGS: ${per.join(", ")}`,
    ).toBeLessThanOrEqual(route.ceiling);
  });
});

it("a screen open reads at most 1 row from the database, cold: the run pointer, then the stored screen", async () => {
  const { status, rows, trips } = await coldRead("/api/pointer/run");
  expect(status).toBeLessThan(500);
  expect(rows).toBeLessThanOrEqual(1);
  expect(trips).toBeLessThanOrEqual(1);
});

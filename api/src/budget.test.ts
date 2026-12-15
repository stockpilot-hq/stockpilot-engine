// The row budget (spec 321, #330): each route's cold read on a database seeded at full size (about 8,000 stocks) stays
// within its ceiling in config/daily-budget.json. Rows read are estimated from SQLite's query plan (api/src/db/rowsread.ts),
// because the local adapter reports none. Each route runs on a fresh app over a fresh database handle, so no Worker memory
// helps: that is a cold open. The py test (py/tests/platform/test_daily_budget.py) sums the ceilings against the day's caps.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { coldRead, seeded } from "../testsupport/coldread";
import { FULL_STOCKS } from "../testsupport/previewseed/full";

type Budget = { routes: Record<string, { ceiling: number; probe: string[] }> };
const budget = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../config/daily-budget.json"),
    "utf8",
  ),
) as Budget;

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

describe.each(Object.entries(budget.routes).filter(([, r]) => r.probe.length > 0))(
  "%s",
  (name, route) => {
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
        `${name} reads ${total} rows, over its ceiling ${route.ceiling} in config/daily-budget.json: ${per.join(", ")}`,
      ).toBeLessThanOrEqual(route.ceiling);
    });
  },
);

it("a screen open reads at most 1 row from the database, cold: the run pointer, then the stored screen", async () => {
  const { status, rows, trips } = await coldRead("/api/pointer/run");
  expect(status).toBeLessThan(500);
  expect(rows).toBeLessThanOrEqual(1);
  expect(trips).toBeLessThanOrEqual(1);
});

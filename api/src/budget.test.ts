// The row budget (spec 321, #330): each route's cold read on a database seeded at full size (about 8,000 stocks) stays
// within its ceiling in config/daily-budget.json. Rows read are estimated from SQLite's query plan (api/src/db/rowsread.ts),
// because the local adapter reports none. Each route runs on a fresh app over a fresh database handle, so no Worker memory
// helps: that is a cold open. The py test (py/tests/platform/test_daily_budget.py) sums the ceilings against the day's caps.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type StockSection, stockPart } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { coldRead, seeded } from "./db/coldread";
import { FULL_STOCKS } from "./previewseed/full";

type Budget = { routes: Record<string, { ceiling: number; probe: string[] }> };
const budget = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../config/daily-budget.json"),
    "utf8",
  ),
) as Budget;

/** A published market payload, so the payload route reads what a real open reads. */
async function seedPayload() {
  const d = await seeded();
  const have = d.raw.prepare("select 1 from pointers where dataset = 'payload_market'").get();
  if (have) return;
  // A stock's payload: its head, chart, call and news are Parts of one run.
  d.raw
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('payload_stock','stock-2026-11-27',null,'2026-11-27','2026-11-27T20:00:00+05:30',4,null,'{}')",
    )
    .run();
  for (const section of ["head", "chart", "call", "news"])
    d.raw
      .prepare(
        "insert into parts (dataset, run_id, part, body) values ('payload_stock','stock-2026-11-27',?,?)",
      )
      .run(
        stockPart("ARTX", section as StockSection),
        JSON.stringify({
          key: "stock",
          symbol: "ARTX",
          section,
          as_of: "2026-11-27",
          hash: "d".repeat(64),
          body: {},
        }),
      );
  const envelope = {
    key: "market",
    as_of: "2026-11-27",
    built_at: "2026-11-27T20:00:00+05:30",
    hash: "b".repeat(64),
    body: { version: 1, sections: {} },
  };
  d.raw
    .prepare(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('payload_market','r1',null,'2026-11-27','2026-11-27T20:00:00+05:30',1,null,'{}')",
    )
    .run();
  d.raw
    .prepare(
      "insert into parts (dataset, run_id, part, body) values ('payload_market','r1','body',?)",
    )
    .run(JSON.stringify(envelope));
}

it("the seed is at full size", async () => {
  const d = await seeded();
  // The universe is published as Parts: its meta part says how many stocks the run holds.
  const meta = d.raw
    .prepare(
      "select body from parts where dataset = 'universe' and part = 'meta' and run_id = (select run_id from pointers where dataset = 'universe')",
    )
    .get() as { body: string };
  expect((JSON.parse(meta.body) as { rows: number }).rows).toBeGreaterThanOrEqual(FULL_STOCKS);
});

describe.each(Object.entries(budget.routes).filter(([, r]) => r.probe.length > 0))(
  "%s",
  (name, route) => {
    it(`cold-reads at most ${route.ceiling} rows`, async () => {
      await seedPayload();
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

it("a Market open reads at most 2 statements and 4 rows, cold", async () => {
  await seedPayload();
  const { status, rows, trips } = await coldRead("/api/payload/market");
  expect(status).toBe(200);
  expect(rows).toBeLessThanOrEqual(4);
  expect(trips).toBeLessThanOrEqual(2);
});

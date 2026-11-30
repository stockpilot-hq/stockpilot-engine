// The row budget (brief D11, spec 293): a screen open reads at most 300 rows IN TOTAL, the sum over the routes the
// screen calls, uncached, on a database seeded at full size (about 8,000 stocks). Rows read are estimated from
// SQLite's query plan (api/src/db/rowsread.ts), because the local adapter reports none. Each route runs on a fresh
// app over a fresh database handle, so no Worker memory helps: that is a cold open.
//
// A screen over the budget is named in OVER_TODAY with the reason and the ticket that brings it down. The test fails
// if a listed screen comes in under budget (take it off the list) and if an unlisted one goes over.
import { describe, expect, it } from "vitest";
import { BUDGET, coldRead, SCREENS, seeded } from "./db/coldread";
import { FULL_STOCKS } from "./previewseed/full";

/** Screens known to read more than BUDGET rows in total on the full-size seed, with the reason and the ticket that fixes it. */
const OVER_TODAY: Record<string, string> = {
  today:
    "names, sectors, closes and calls of about 110 held and watched stocks each read a slice of 4 per-stock datasets (16 slices of universe and facts at full size): one prepared Part, #307",
};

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

describe.each(Object.entries(SCREENS))("%s open", (screen, routes) => {
  it("reads at most 300 rows across its routes", async () => {
    let total = 0;
    const per: string[] = [];
    for (const path of routes) {
      const { status, rows } = await coldRead(path);
      expect(status, `${path} answered ${status}`).toBeLessThan(500);
      total += rows;
      per.push(`${path}=${rows}`);
    }
    const known = OVER_TODAY[screen];
    if (known) {
      expect(
        total,
        `${screen} is listed as over budget (${known}) but reads ${total}: remove it from OVER_TODAY`,
      ).toBeGreaterThan(BUDGET);
    } else {
      expect(
        total,
        `${screen} reads ${total} rows, over ${BUDGET}: ${per.join(", ")}`,
      ).toBeLessThanOrEqual(BUDGET);
    }
  });
});

// Round trips (spec 293): every call to the database is a trip over the network in production, about 10 to 40 ms each
// from the Worker, so a screen is as slow as its longest chain of trips one after another. The panes call a screen's
// routes side by side, so the sequential count of a screen is the longest chain over its routes (trips a route starts
// together, with Promise.all or one batch, share a depth: see MeasuredD1.trips). At most 3, uncached, on the full-size seed.
import { describe, expect, it } from "vitest";
import { coldRead, SCREENS } from "./db/coldread";

export const MAX_SEQUENTIAL_TRIPS = 3;

/** Screens known to make more sequential trips than that today, with the reason. The test fails if a listed screen is
 * within the limit (take it off) and if an unlisted one goes over. */
const OVER_TODAY: Record<string, string> = {
  today: "held, watched, calls, budget, news and market are read one after another: #307",
  watchlist: "one history lookup per watched stock, one after another: #309",
  stock:
    "the stock, its series, its load state, its calls and its news are read one after another: #311",
};

describe.each(Object.entries(SCREENS))("%s open", (screen, routes) => {
  it(`makes at most ${MAX_SEQUENTIAL_TRIPS} sequential round trips`, async () => {
    let longest = 0;
    const per: string[] = [];
    for (const path of routes) {
      const { status, trips } = await coldRead(path);
      expect(status, `${path} answered ${status}`).toBeLessThan(500);
      longest = Math.max(longest, trips);
      per.push(`${path}=${trips}`);
    }
    const known = OVER_TODAY[screen];
    if (known) {
      expect(
        longest,
        `${screen} is listed as over the limit (${known}) but makes ${longest}: remove it from OVER_TODAY`,
      ).toBeGreaterThan(MAX_SEQUENTIAL_TRIPS);
    } else {
      expect(
        longest,
        `${screen} makes ${longest} sequential trips, over ${MAX_SEQUENTIAL_TRIPS}: ${per.join(", ")}`,
      ).toBeLessThanOrEqual(MAX_SEQUENTIAL_TRIPS);
    }
  });
});

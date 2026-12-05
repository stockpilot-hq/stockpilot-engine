// One stock shows one verdict everywhere (v3.1 S4): Today, the lists, the watchlist and the Stock pane read the same call,
// the night's `calls_runs` parts, which hold every stock's newest call. Past days are the model store's history (ADR 0024).
import type { CallHistoryResponse, WatchlistResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { seedScreens } from "../previewseed/screens";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");

async function seeded() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  await seedScreens(t.db as never, { now: NOW });
  return t;
}
const json = async <T>(t: Awaited<ReturnType<typeof seeded>>, path: string) =>
  (await (await t.app.request(path)).json()) as T;

it("a stock has the same verdict on Watchlist and the Stock pane", async () => {
  const t = await seeded();
  // CHPH is a Buy in tonight's parts.
  const wl = await json<WatchlistResponse>(t, "/api/watchlist");
  expect(wl.items.find((i) => i.id === "CHPH")?.call?.verdict).toBe("Buy");

  const pane = await json<CallHistoryResponse>(t, "/api/calls/CHPH");
  const newest = pane.calls.reduce((m, c) => (c.made_on > m ? c.made_on : m), "");
  const shortest = pane.calls
    .filter((c) => c.made_on === newest)
    .sort((a, b) => a.horizon_days - b.horizon_days)[0];
  expect(shortest?.verdict).toBe("Buy");
});

it("a stock's call in the Stock pane comes from the night's parts", async () => {
  const t = await seeded();
  const pane = await json<CallHistoryResponse>(t, "/api/calls/LVRT");
  expect(pane.calls.length).toBeGreaterThan(0);
  expect(pane.calls[0]?.could_rise_to).toBeGreaterThan(0);
});

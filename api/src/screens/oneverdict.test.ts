// One stock shows one verdict everywhere (v3.1 S4): Today, the lists, the watchlist and the Stock pane read the same call.
// The night's `calls_runs` parts hold every stock's newest call; the `calls` table keeps only what was shown, so it can
// hold an older day. A screen that read the table said Hold where Today, reading the parts, said Buy.
import type {
  CallHistoryResponse,
  ListsResponse,
  TodayResponse,
  WatchlistResponse,
} from "@stockpilot/contract";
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

const stored = (id: string, day: string, verdict: string, chance: number, horizon: number) =>
  `insert into calls values ('${id}','CHPH','NSE','${day}','${verdict}',${chance},${horizon},240,0.5,0.4,0.6,900,800,700,0,'[]',60,30,'m');`;

it("a stock has the same verdict on Today, Watchlist, the lists and the Stock pane, whatever the calls table holds", async () => {
  const t = await seeded();
  // The `delete from calls` below only sets up fixtures in a throwaway test database; no product code deletes calls
  // (check C-035-1 scans api/src/calls/ for that, and this file sits outside it for that reason).
  // CHPH is a Buy in tonight's parts. The table still holds an older day's Hold, and a longer-horizon Hold on the new day.
  await t.db.exec(
    `delete from calls where symbol = 'CHPH';
     ${stored("c1", "2026-11-20", "Hold", 0.5, 63)}
     ${stored("c2", "2026-11-27", "Hold", 0.5, 126)}`,
  );
  const today = await json<TodayResponse>(t, "/api/today");
  expect(today.groups.close_to_buy.map((s) => s.symbol)).toContain("CHPH");

  const wl = await json<WatchlistResponse>(t, "/api/watchlist");
  expect(wl.items.find((i) => i.id === "CHPH")?.call?.verdict).toBe("Buy");

  const lists = await json<ListsResponse>(t, "/api/lists");
  for (const l of lists.lists)
    for (const r of l.rows) if (r.symbol === "CHPH") expect(r.call?.verdict).toBe("Buy");

  const pane = await json<CallHistoryResponse>(t, "/api/calls/CHPH");
  const newest = pane.calls.reduce((m, c) => (c.made_on > m ? c.made_on : m), "");
  const shortest = pane.calls
    .filter((c) => c.made_on === newest)
    .sort((a, b) => a.horizon_days - b.horizon_days)[0];
  expect(shortest?.verdict).toBe("Buy");
});

it("a stock with no stored call still has its call in the Stock pane, from the night's parts", async () => {
  const t = await seeded();
  const before = await json<CallHistoryResponse>(t, "/api/calls/LVRT");
  await t.db.exec("delete from calls where symbol = 'LVRT'");
  const after = await json<CallHistoryResponse>(t, "/api/calls/LVRT");
  expect(before.calls.length).toBeGreaterThan(0);
  expect(after.calls[0]?.verdict).toBe(before.calls[0]?.verdict);
  expect(after.calls[0]?.could_rise_to).toBeGreaterThan(0);
});

it("the changed-call mark compares the shown call with the one before it, not a stale table row with itself", async () => {
  const t = await seeded();
  // The table holds Hold on the 20th and Sell on the 24th; tonight's part says Buy (made on the 27th).
  await t.db.exec(
    `delete from calls where symbol = 'CHPH';
     ${stored("c1", "2026-11-20", "Hold", 0.5, 63)}
     ${stored("c2", "2026-11-24", "Sell", 0.3, 63)}`,
  );
  const wl = await json<WatchlistResponse>(t, "/api/watchlist");
  const call = wl.items.find((i) => i.id === "CHPH")?.call;
  expect(call?.verdict).toBe("Buy");
  expect(call?.change).toMatchObject({ from_verdict: "Sell", verdict: "Buy" });
});

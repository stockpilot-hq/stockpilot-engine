// The Holdings screen's one read (spec 293, #308): rows, names and prices, calls, holdings outside India and this
// month's money, from the stocks' shard screens plus the owner's small tables. Made-up data only.
import type { OverviewResponse } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { seedScreens } from "../../testsupport/previewseed/screens";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");

async function seeded() {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping"); // applies the migrations
  await seedScreens(t.db as never, { now: NOW });
  return t;
}
const overview = async (t: Awaited<ReturnType<typeof seeded>>) =>
  (await (await t.app.request("/api/portfolio/overview")).json()) as OverviewResponse;

it("names, prices and calls every held stock in one answer", async () => {
  const t = await seeded();
  const res = await t.app.request("/api/portfolio/overview");
  expect(res.status).toBe(200);
  const d = (await res.json()) as OverviewResponse;
  const held = d.holdings.filter((h) => h.kind === "stock").map((h) => h.symbol);
  expect(held).toContain("ARTX");
  const quote = d.quotes.find((q) => q.symbol === "ARTX");
  expect(quote?.name).toBe("Aranya Textiles");
  expect(quote?.price).toBeGreaterThan(0);
  expect(quote?.price_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(d.calls.find((c) => c.symbol === "ARTX")?.chip).toBe("sell");
  expect(d.calls_as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // This month's money is the owner's (dev mode signs in as the owner): the seed sets a budget.
  // The made-up holding outside India counts as foreign in the mix.
  expect(d.mix?.rows.find((r) => r.class === "foreign")?.value).toBe(70000);
  expect(d.money).toMatchObject({ month: "2026-11", budget: 50000, default: null, spent: 0 });
});

it("shows the holdings outside India with the statement's day, and nothing when none are loaded", async () => {
  const t = await seeded();
  // The seed holds one made-up holding outside India.
  expect((await overview(t)).outside.map((o) => o.symbol)).toEqual(["ZZUSX"]);
  await t.db.exec("delete from fidelity_holdings");
  expect((await overview(t)).outside).toEqual([]);
  await t.db.exec(
    "insert into fidelity_holdings (as_of, symbol, isin, quantity, cost_basis_inr, value_inr, price_usd) values ('2026-06-30', 'TSTCO', 'TEST000000001', 10, 50000, 70000, 84)",
  );
  expect((await overview(t)).outside).toEqual([
    {
      as_of: "2026-06-30",
      symbol: "TSTCO",
      quantity: 10,
      cost_basis_inr: 50000,
      value_inr: 70000,
      price_usd: 84,
    },
  ]);
});

it("only the newest statement of each outside holding is listed", async () => {
  const t = await seeded();
  await t.db.exec("delete from fidelity_holdings");
  await t.db.exec(
    "insert into fidelity_holdings (as_of, symbol, isin, quantity, cost_basis_inr, value_inr, price_usd) values ('2026-03-31', 'TSTCO', null, 8, 40000, 50000, 70), ('2026-06-30', 'TSTCO', null, 10, 50000, 70000, 84)",
  );
  expect((await overview(t)).outside.map((o) => o.as_of)).toEqual(["2026-06-30"]);
});

it("gives each held stock its delivery share and its place in the ranking, as the other lists show them", async () => {
  const t = await seeded();
  await t.db.exec(
    "update screen_store set body = json_set(body, '$.body.stocks.ARTX.delivery_pct', 47) where key like '%bundle'",
  );
  const quote = (await overview(t)).quotes.find((q) => q.symbol === "ARTX");
  expect(quote).toMatchObject({ delivery_pct: 47, rank: 1 });
});

it("leaves a held stock the screens do not hold blank, never zero", async () => {
  const t = await seeded();
  await t.db.exec("delete from screen_store");
  const d = await overview(t);
  const quote = d.quotes.find((q) => q.symbol === "ARTX");
  expect(quote).toMatchObject({
    name: null,
    price: null,
    prev_close: null,
    price_on: null,
    delivery_pct: null,
    rank: null,
  });
  expect(d.calls).toEqual([]);
  expect(d.calls_as_of).toBeNull();
});

// The outside-India holdings door (#305): a one-time signed load into owner data. Made-up figures only.
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { loadRebuild } from "./load";

const lot = (acquired_on: string, quantity: number, cost: number) => ({
  as_of: "2026-06-30",
  symbol: "TSTCO",
  isin: "TEST000000001",
  acquired_on,
  quantity,
  cost_basis_inr: cost,
  cost_per_share_inr: cost / quantity,
  value_inr: cost * 1.4,
  gain_inr: cost * 0.4,
  sale_available: null,
  grant_date: null,
  term: "long",
});
const body = {
  holdings: [
    {
      as_of: "2026-06-30",
      symbol: "TSTCO",
      isin: "TEST000000001",
      quantity: 10,
      cost_basis_inr: 50000,
      value_inr: 70000,
      price_usd: 84,
    },
  ],
  lots: [lot("2024-03-15", 4, 20000), lot("2025-03-15", 6, 30000)],
};

async function setup() {
  const t = await makeApp();
  await t.app.request("/api/ping"); // creates the tables
  return t;
}
const count = async (db: Awaited<ReturnType<typeof setup>>["db"], table: string) =>
  ((await db.prepare(`select count(*) as n from ${table}`).first()) as { n: number }).n;

it("a signed load writes the holdings and lots into the owner tables, once however often it is sent", async () => {
  const t = await setup();
  for (let i = 0; i < 2; i++) {
    const res = await t.signed("POST", "/api/holdings/outside-india", body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      holdings: 1,
      lots: 2,
      lots_written: i === 0 ? 2 : 0,
    });
  }
  expect(await count(t.db, "fidelity_holdings")).toBe(1);
  expect(await count(t.db, "fidelity_lots")).toBe(2);
  // The readers pick the loaded rows up: a vest trade plus the statement lot give the statement's lot back.
  await t.db.exec(
    "insert into trades (trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity, price, currency, status) values ('v1', 'primary', 'doc', 'r', 'rsu', 'TSTCO', 'TEST000000001', 'vest', '2024-03-15', 4, 60, 'USD', 'confirmed')",
  );
  const { lots } = await loadRebuild(t.db, { rateOn: () => 80 });
  expect(lots.some((l) => l.sourceRef === "statement:2026-06-30:2024-03-15")).toBe(true);
});

it("refuses an unsigned load, and a bad body writes nothing", async () => {
  const t = await setup();
  const unsigned = await t.app.request("/api/holdings/outside-india", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  expect(unsigned.status).toBeGreaterThanOrEqual(401);
  const bad = await t.signed("POST", "/api/holdings/outside-india", {
    ...body,
    lots: [{ ...lot("15 March", 4, 20000) }],
  });
  expect(bad.status).toBe(400);
  expect(await count(t.db, "fidelity_holdings")).toBe(0);
});

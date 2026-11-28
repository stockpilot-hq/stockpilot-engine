// R23 write diet, second part: the door, the money settings, Kite sync and the preview seed write only what changed.
import { datasets } from "@stockpilot/contract";
import { expect, it } from "vitest";
import { SqliteD1 } from "../../../adapters/src/core";
import { fakeRows } from "../../../tools/fake/generate";
import { storeSync } from "../kite/sync";
import { seedPreview } from "../previewseed/seed";
import { makeApp } from "../testkit";
import { countedD1 } from "./count";

const NOW = () => new Date("2026-11-28T06:00:00Z");

/** An app whose counter never flushes by itself, so the rows a call writes are read exactly. */
async function counted() {
  const db = new SqliteD1();
  const c = countedD1(db, { now: NOW, flushRows: 1e9, flushMs: 1e12 });
  const t = await makeApp({ now: NOW, db });
  await t.app.request("/api/ping");
  const spent = async (f: () => Promise<unknown>) => {
    const before = await c.counter.used();
    await f();
    return (await c.counter.used()) - before;
  };
  return { ...t, spent, d1: () => c };
}

it("the ingest door writes a row once: the same row again costs nothing, a changed one is replaced", async () => {
  const t = await counted();
  const hold = {
    account: "main",
    source: "kite",
    snapshot_at: "2026-11-26T15:40:00+05:30",
    kind: "stock",
    symbol: "AAA",
    isin: null,
    quantity: 1,
    avg_price: 2,
  };
  // `holdings` is a table of the v2 copy: replaced by key, no day budget
  const post = (row: object) =>
    t.signed("POST", "/api/ingest", { dataset: "holdings", run_id: "m-1", rows: [row] });
  const first = await t.spent(() => post(hold));
  expect(first).toBeGreaterThan(0);
  expect(await t.spent(() => post(hold))).toBe(0);
  const spent = await t.spent(() => post({ ...hold, quantity: 5 }));
  expect(spent).toBeGreaterThan(0);
  const rows = (await t.db.prepare("select quantity from holdings").all()) as {
    results: { quantity: number }[];
  };
  expect(rows.results.map((r) => r.quantity)).toEqual([5]);
});

it("the money budget and mix write only the months and classes that changed", async () => {
  const t = await counted();
  const put = (path: string, body: unknown) => t.signed("PUT", path, body);
  const budget = { default: 50000, months: { "2026-11": 70000, "2026-12": 30000 } };
  expect((await put("/api/portfolio/budget", budget)).status).toBe(200);
  expect(await t.spent(() => put("/api/portfolio/budget", budget))).toBe(0);
  // one month changes: one row
  const one = await t.spent(() =>
    put("/api/portfolio/budget", { ...budget, months: { ...budget.months, "2026-12": 1 } }),
  );
  expect(one).toBeGreaterThan(0);
  expect(one).toBeLessThanOrEqual(2);
  // a month leaves: one delete, and the table matches what was sent
  await put("/api/portfolio/budget", { default: 50000, months: { "2026-11": 70000 } });
  const rows = (await t.db
    .prepare("select month, amount_inr from money_budgets order by month")
    .all()) as {
    results: { month: string; amount_inr: number }[];
  };
  expect(rows.results).toEqual([
    { month: "2026-11", amount_inr: 70000 },
    { month: "default", amount_inr: 50000 },
  ]);

  const mix = { mix: { stocks: 0.6, debt_funds: 0.3, gold: 0.1 } };
  expect((await put("/api/portfolio/mix", mix)).status).toBe(200);
  expect(await t.spent(() => put("/api/portfolio/mix", mix))).toBe(0);
  await put("/api/portfolio/mix", { mix: { stocks: 0.7, debt_funds: 0.3 } });
  const m = (await t.db
    .prepare("select asset_class, share from money_mix order by asset_class")
    .all()) as {
    results: { asset_class: string; share: number }[];
  };
  expect(m.results).toEqual([
    { asset_class: "debt_funds", share: 0.3 },
    { asset_class: "stocks", share: 0.7 },
  ]);
});

it("a Kite sync with the same holdings keeps the last snapshot and writes only the sync record", async () => {
  const t = await counted();
  const data = {
    holdings: [
      { tradingsymbol: "AAA", quantity: 3, average_price: 5 },
      { tradingsymbol: "BBB", quantity: 4, average_price: 6 },
    ],
    mf_holdings: [],
    trades: [],
    positions: {},
    margins: {},
    gtts: [],
  };
  let at = NOW().getTime();
  const sync = () => storeSync({ d1: t.d1(), now: () => new Date(at) }, data);
  const first = await t.spent(sync);
  at += 3600_000;
  const second = await t.spent(sync);
  expect(first).toBeGreaterThan(second);
  const snaps = (await t.db
    .prepare("select count(distinct snapshot_at) as n, count(*) as rows from holdings")
    .first()) as { n: number; rows: number };
  expect(snaps).toEqual({ n: 1, rows: 2 });
  // a changed quantity makes a new snapshot
  data.holdings[0] = { tradingsymbol: "AAA", quantity: 9, average_price: 5 };
  at += 3600_000;
  await sync();
  const after = (await t.db
    .prepare("select count(distinct snapshot_at) as n from holdings")
    .first()) as {
    n: number;
  };
  expect(after.n).toBe(2);
});

it("the preview seed copies a small set from production and is kept for the week", async () => {
  const t = await counted();
  const universe = datasets.universe;
  const many = fakeRows(universe.row as never, 1000, 7);
  const seeded = await seedPreview(t.db as never, {
    datasets: { universe },
    publicSource: async () => many,
    now: NOW,
  });
  expect(seeded).toEqual([{ dataset: "universe", from: "production", rows: 300 }]);

  const prev = await makeApp({
    now: NOW,
    env: { SP_ENV: "preview", PRODUCTION_URL: "https://x.invalid" } as never,
  });
  const first = (await (await prev.signed("POST", "/api/previewseed/reseed", {})).json()) as {
    seeded: unknown[];
    skipped?: string;
  };
  expect(first.seeded.length).toBeGreaterThan(0);
  const again = (await (await prev.signed("POST", "/api/previewseed/reseed", {})).json()) as {
    seeded: unknown[];
    skipped?: string;
  };
  expect(again).toEqual({ seeded: [], skipped: "seeded this week" });
  const forced = (await (
    await prev.signed("POST", "/api/previewseed/reseed", { force: true })
  ).json()) as { seeded: unknown[] };
  expect(forced.seeded.length).toBeGreaterThan(0);
});

it("a day-budgeted ingest dataset writes an unchanged row once, too", async () => {
  const t = await counted();
  const row = { day: "2026-11-25", payload: "{}" };
  const post = () =>
    t.signed("POST", "/api/ingest", { dataset: "archived_days", run_id: "m-2", rows: [row] });
  expect((await post()).status).toBe(200);
  const again = await t.spent(post);
  expect(again).toBeLessThanOrEqual(2); // the door's own day-budget row
  const n = (await t.db.prepare("select count(*) as n from archived_days").first()) as {
    n: number;
  };
  expect(n.n).toBe(1);
});

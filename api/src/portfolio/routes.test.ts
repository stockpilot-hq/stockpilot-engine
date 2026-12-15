import type { OverviewResponse } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { shardWrites } from "../../testsupport/previewseed/shards";
import { d1ScreenStore } from "../screenstore/store";
import { makeApp } from "../testkit";

describe("portfolio routes", () => {
  it("serves the newest snapshot of each source, and trades", async () => {
    const { app, db } = await makeApp();
    await app.request("/api/portfolio/trades"); // first request applies the migrations
    await db.exec(`
      insert into holdings values ('main','kite','2026-11-01T10:00:00+05:30','stock','AAA','TESTID0001',5,10);
      insert into holdings values ('main','kite','2026-11-02T10:00:00+05:30','stock','AAA','TESTID0001',7,10);
      insert into holdings values ('main','coin','2026-10-30T10:00:00+05:30','mf','FND',null,3,20);
      insert into trades (trade_key,account,source,source_ref,kind,symbol,isin,side,trade_date,quantity,price,currency,status)
        values ('t1','main','tradebook','r','stock','AAA','TESTID0001','buy','2026-01-05',5,10,'INR','confirmed');
    `);
    const h = (await (await app.request("/api/portfolio/holdings")).json()) as {
      holdings: { source: string; quantity: number }[];
    };
    expect(h.holdings.map((x) => [x.source, x.quantity])).toEqual([
      ["coin", 3],
      ["kite", 7],
    ]);
    const t = (await (await app.request("/api/portfolio/trades")).json()) as { trades: unknown[] };
    expect(t.trades).toHaveLength(1);
  });

  it("stores the budget and mix as replaced whole settings, and refuses a bad mix", async () => {
    const { app, db } = await makeApp();
    const put = (path: string, body: unknown) =>
      app.request(path, {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      });
    expect(
      (await put("/api/portfolio/budget", { default: 1000, months: { "2026-11": 2500 } })).status,
    ).toBe(200);
    expect((await put("/api/portfolio/budget", { default: 900 })).status).toBe(200);
    expect((await put("/api/portfolio/mix", { mix: { stocks: 0.5, gold: 0.2 } })).status).toBe(400);
    expect((await put("/api/portfolio/mix", { mix: { stocks: 0.7, gold: 0.3 } })).status).toBe(200);
    const mix = (await db
      .prepare("select asset_class, share from money_mix order by asset_class")
      .all()) as {
      results: { asset_class: string; share: number }[];
    };
    expect(mix.results.map((r) => [r.asset_class, r.share])).toEqual([
      ["gold", 0.3],
      ["stocks", 0.7],
    ]);
    const budget = (await db.prepare("select month, amount_inr from money_budgets").all()) as {
      results: { month: string; amount_inr: number }[];
    };
    expect(budget.results).toEqual([{ month: "default", amount_inr: 900 }]);
  });

  it("works out this month's money left and the mix against the target from stored rows and the stocks' shard screens", async () => {
    const { app, db } = await makeApp();
    await app.request("/api/portfolio/trades");
    const month = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
    await db.exec(`
      insert into money_budgets values ('default', 1000, 'x');
      insert into money_mix values ('stocks', 0.5, 'x');
      insert into money_mix values ('gold', 0.5, 'x');
      insert into holdings values ('main','kite','2026-11-02T10:00:00+05:30','stock','AAA',null,10,10);
      insert into holdings values ('main','kite','2026-11-02T10:00:00+05:30','stock','NOPRICE',null,1,10);
      insert into trades (trade_key,account,source,source_ref,kind,symbol,isin,side,trade_date,quantity,price,currency,status)
        values ('t1','main','tradebook','r','stock','AAA',null,'buy','${month}-01',4,100,'INR','confirmed');
    `);
    const store = d1ScreenStore(db as never);
    for (const [key, body] of shardWrites(
      [
        {
          symbol: "AAA",
          name: "Aaa Ltd",
          isin: "TESTID0001",
          close: 30,
          prev_close: 29,
          call: null,
        },
      ],
      "2026-11-02",
    ))
      await store.put(key, body);
    const p = (await (await app.request("/api/portfolio/overview")).json()) as OverviewResponse;
    expect([p.money?.budget, p.money?.spent]).toEqual([1000, 400]);
    expect(p.mix?.total).toBe(300);
    expect(p.mix?.unpriced).toBe(1);
    expect(p.mix?.rows.map((r) => [r.class, r.share, r.target])).toEqual([
      ["stocks", 1, 0.5],
      ["gold", 0, 0.5],
    ]);
  });
});

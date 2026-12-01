import type { FundRow } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { keyedParts, publishPartsTo } from "../previewseed/parts";
import { makeApp } from "../testkit";

const fund = (n: number, over: Partial<FundRow> = {}): FundRow => ({
  id: `fund-${n}`,
  code: 100000 + n,
  name: n === 1 ? "Alpha Flexi Cap Fund" : `Fund ${n}`,
  amc: n === 1 ? "Alpha Mutual Fund" : "Other Mutual Fund",
  category: n % 2 ? "Equity Scheme - Flexi Cap Fund" : "Equity Scheme - Large Cap Fund",
  nav: 12.5,
  nav_date: "2026-11-27",
  ter: 0.6,
  ter_regular: 1.5,
  aum_cr: 1200,
  r1: 10,
  r3: 12,
  r5: 14,
  cat_r1: 9,
  cat_r3: 11,
  cat_r5: 13,
  category_n: 20,
  max_fall: -18.5,
  roll_min: -12,
  roll_median: 11,
  roll_max: 45,
  roll_loss_share: 0.1,
  navs_json: '[["2026-11-13",12.1],["2026-11-20",12.5]]',
  ...over,
});

const stamp = {
  dataset: "funds",
  source: "mfapi",
  fetched_at: "2026-11-28T21:00:00+05:30",
  as_of: "2026-11-28",
};

/** The funds as the Job publishes them: a list part and NAV slices (a few funds to a slice, so one fund is one slice). */
async function withFunds(rows: FundRow[]) {
  const t = await makeApp();
  await t.app.request("/api/ping"); // applies the migrations
  await publishPartsTo(t.db, "funds", "funds-1", keyedParts(rows, "2026-11-28", "navs_json", 50), {
    asOf: "2026-11-28",
    rows: rows.length,
  });
  return t;
}

/** A run through the door as the Job sends it: its Parts, then the finish that checks them. */
async function publish(rows: FundRow[], run_id = "f1") {
  const t = await makeApp();
  const parts = keyedParts(rows, "2026-11-28", "navs_json", 50);
  const posted = await t.signed("POST", "/api/publish/parts", { dataset: "funds", run_id, parts });
  expect(posted.status).toBe(200);
  const fin = await t.signed("POST", "/api/publish/finish", {
    ...stamp,
    run_id,
    rows: rows.length,
  });
  return { t, fin };
}

describe("funds routes", () => {
  it("answers empty before any run is published", async () => {
    const { app } = await makeApp();
    const r = (await (await app.request("/api/funds")).json()) as { total: number };
    expect(r.total).toBe(0);
    expect((await app.request("/api/funds/nope")).status).toBe(404);
  });

  it("lists without NAVs, searches by words and category, and gives one fund whole", async () => {
    const t = await withFunds(Array.from({ length: 120 }, (_, i) => fund(i + 1)));
    const list = (await (await t.app.request("/api/funds?q=alpha%20flexi")).json()) as {
      total: number;
      funds: Record<string, unknown>[];
    };
    expect(list.total).toBe(1);
    expect(list.funds[0]?.name).toBe("Alpha Flexi Cap Fund");
    expect(list.funds[0]).not.toHaveProperty("navs_json");
    const cat = (await (
      await t.app.request("/api/funds?category=Equity%20Scheme%20-%20Large%20Cap%20Fund&limit=5")
    ).json()) as { total: number; funds: unknown[]; categories: string[] };
    expect(cat.total).toBe(60);
    expect(cat.funds).toHaveLength(5);
    expect(cat.categories).toHaveLength(2);
    const one = (await (await t.app.request("/api/funds/fund-1")).json()) as {
      fund: { navs: unknown[] };
    };
    expect(one.fund.navs).toHaveLength(2);
  });

  it("fails a run of fewer than 100 funds, and holds back a fund with one NAV", async () => {
    const { fin } = await publish(Array.from({ length: 5 }, (_, i) => fund(i + 1)));
    expect(fin.status).toBe(422);
    const rows = Array.from({ length: 120 }, (_, i) => fund(i + 1));
    rows[0] = fund(1, { navs_json: '[["2026-11-20",12.5]]' }); // one NAV: the row check holds it back
    const { t, fin: ok } = await publish(rows, "f2");
    expect(ok.status).toBe(200);
    const seen = (await (await t.app.request("/api/data/funds")).json()) as {
      summary: Record<string, unknown>;
    };
    expect(seen.summary).toMatchObject({ rows: 120, held_back: 1 });
  });

  it("carries the call, the forecast range and the ISINs on the fund row, and the old rows without them still read", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => fund(i + 1));
    rows[0] = fund(1, {
      call: "buy",
      call_chance: 0.6,
      call_cases: 80,
      call_reasons: "",
      fc_low: 11,
      fc_mid: 13,
      fc_high: 16,
      isins_json: '["INF000A01XYZ"]',
    });
    const t = await withFunds(rows);
    const list = (await (await t.app.request("/api/funds?limit=1000")).json()) as {
      funds: { id: string; call?: string; fc_high?: number; isins_json?: string }[];
    };
    const a = list.funds.find((f) => f.id === "fund-1");
    expect(a).toMatchObject({ call: "buy", fc_high: 16, isins_json: '["INF000A01XYZ"]' });
    expect(list.funds.find((f) => f.id === "fund-2")?.call ?? null).toBeNull();
  });

  it("reads Parts only: the list reads no NAV slice, and one fund reads one slice of NAVs", async () => {
    const t = await withFunds(Array.from({ length: 120 }, (_, i) => fund(i + 1)));
    const seen: { sql: string; args: unknown[] }[] = [];
    const prepare = t.db.prepare.bind(t.db);
    t.db.prepare = ((sql: string) => {
      const st = prepare(sql);
      const bind = st.bind.bind(st);
      st.bind = ((...args: unknown[]) => {
        seen.push({ sql, args });
        return bind(...args);
      }) as typeof st.bind;
      return st;
    }) as typeof t.db.prepare;
    const list = (await (await t.app.request("/api/funds")).json()) as { as_of: string };
    expect(list.as_of).toBe("2026-11-28");
    const navReads = () => seen.filter((s) => s.args.some((a) => /^d\d{4}$/.test(String(a))));
    expect(navReads()).toHaveLength(0);
    expect((await t.app.request("/api/funds/fund-7")).status).toBe(200);
    expect(navReads()).toHaveLength(1);
  });
});

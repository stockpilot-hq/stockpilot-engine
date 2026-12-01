import { describe, expect, it } from "vitest";
import { sign } from "../app";
import { publishPartsTo, smallParts, stockParts } from "../previewseed/parts";
import { KEY, makeApp } from "../testkit";

const trade = (key: string, side: string, date: string, qty: number, price: number) =>
  `insert into trades (trade_key,account,source,source_ref,kind,symbol,isin,side,trade_date,quantity,price,currency,status)
   values ('${key}','main','tradebook','r','stock','AAA','TESTID0001','${side}','${date}',${qty},${price},'INR','confirmed');`;

describe("money tax route", () => {
  it("books a long-term gain in the year it was sold, with its exempt room", async () => {
    const { app, db } = await makeApp();
    await app.request("/api/money/tax?fy=2026"); // first request applies the migrations
    await db.exec(
      trade("b", "buy", "2024-01-10", 10, 100) + trade("s", "sell", "2025-08-01", 10, 150),
    );
    const r = await app.request("/api/money/tax?fy=2025");
    const j = (await r.json()) as {
      rows: { gain: number; term: string }[];
      net: { ltcg_equity: number };
      ltcg_equity_room_left: number;
      label: string;
    };
    expect(j.label).toBe("2025-26");
    expect(j.rows.map((x) => [x.gain, x.term])).toEqual([[500, "long"]]);
    expect(j.net.ltcg_equity).toBe(500);
    const other = (await (await app.request("/api/money/tax?fy=2026")).json()) as {
      rows: unknown[];
    };
    expect(other.rows).toEqual([]);
  });
  it("refuses a nonsense year", async () => {
    const { app } = await makeApp();
    expect((await app.request("/api/money/tax?fy=abc")).status).toBe(400);
  });
});

describe("money xirr route", () => {
  it("works out a return from trades and the newest close, null without a price", async () => {
    const { app, db } = await makeApp();
    await app.request("/api/money/xirr");
    await db.exec(
      trade("b", "buy", "2024-01-01", 10, 100) +
        "insert into stock_history (symbol,exchange,date,close) values ('AAA','NSE','2025-01-01',110);",
    );
    const j = (await (await app.request("/api/money/xirr")).json()) as {
      as_of: string;
      portfolio: { xirr: number; nifty: null };
      holdings: { value: number }[];
    };
    expect(j.as_of).toBe("2025-01-01");
    expect(j.holdings[0]?.value).toBe(1100);
    expect(j.portfolio.xirr).toBeCloseTo(0.1, 1);
    expect(j.portfolio.nifty).toBeNull();
  });
  it("says so when a held stock has no price", async () => {
    const { app, db } = await makeApp();
    await app.request("/api/money/xirr");
    await db.exec(trade("b", "buy", "2024-01-01", 10, 100));
    const j = (await (await app.request("/api/money/xirr")).json()) as {
      portfolio: { xirr: null };
      warnings: string[];
    };
    expect(j.portfolio.xirr).toBeNull();
    expect(j.warnings.length).toBe(1);
  });
});

describe("money harvest and risk", () => {
  it("harvests free long-term room and sizes a Nifty fall", async () => {
    let at = new Date("2026-06-01T00:00:00Z");
    const { app, db } = await makeApp({ now: () => at });
    await app.request("/api/money/risk");
    await db.exec(
      trade("b", "buy", "2020-01-01", 10, 100) +
        "insert into stock_history (symbol,exchange,date,close) values ('AAA','NSE','2025-01-01',150);",
    );
    const t = (await (await app.request("/api/money/tax?fy=2025")).json()) as {
      harvest: { gain_candidates: { symbol: string; gain: number }[] };
    };
    expect(t.harvest.gain_candidates).toEqual([
      expect.objectContaining({ symbol: "AAA", gain: 500 }),
    ]);
    const r = (await (await app.request("/api/money/risk")).json()) as {
      concentration: { total: number };
      shock: { lossInr: number; assumedBeta: string[] };
      warnings: string[];
    };
    expect(r.concentration.total).toBe(1500);
    expect(r.shock.lossInr).toBeCloseTo(-150);
    expect(r.shock.assumedBeta).toEqual(["AAA"]);
    // No facts published yet: the blank sector says why.
    expect(r.warnings.join(" ")).toMatch(/facts.*not.*published/i);
    const facts = [{ id: "NSE:AAA", symbol: "AAA", exchange: "NSE", sector: "Banks" }];
    await publishPartsTo(db, "facts", "f1", stockParts(facts, "2026-05-29"), {
      asOf: "2026-05-29",
      rows: 1,
    });
    at = new Date("2026-06-01T00:05:00Z"); // past the 30 s the pointer is kept in memory
    const r2 = (await (await app.request("/api/money/risk")).json()) as {
      concentration: { bySector: { key: string }[] };
      warnings: string[];
    };
    expect(r2.concentration.bySector.map((s) => s.key)).toEqual(["Banks"]);
    expect(r2.warnings).toEqual([]);
  });

  it("says which held stock has no sector in the published facts", async () => {
    const { app, db } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/ping");
    await db.exec(
      trade("b", "buy", "2020-01-01", 10, 100) +
        "insert into stock_history (symbol,exchange,date,close) values ('AAA','NSE','2025-01-01',150);",
    );
    const facts = [{ id: "NSE:ZZZ", symbol: "ZZZ", exchange: "NSE", sector: "Banks" }];
    await publishPartsTo(db, "facts", "f1", stockParts(facts, "2026-05-29"), {
      asOf: "2026-05-29",
      rows: 1,
    });
    const r = (await (await app.request("/api/money/risk")).json()) as { warnings: string[] };
    expect(r.warnings).toEqual(["No sector in the facts for AAA."]);
  });
});

describe("money rsu route", () => {
  it("values a dollar lot at the newest stored close and rate, null without a price", async () => {
    const { app, db, signed } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/money/rsu");
    await db.exec(
      `insert into trades (trade_key,account,source,source_ref,kind,symbol,isin,side,trade_date,quantity,price,currency,status)
       values ('u','main','tradebook','r','stock','USX','US0000000001','buy','2025-01-01',10,50,'USD','confirmed');
       insert into fx_rates (day, usd_inr) values ('2025-01-01', 80), ('2026-05-29', 90);`,
    );
    const none = (await (await app.request("/api/money/rsu")).json()) as {
      symbols: { view: unknown }[];
      warnings: string[];
    };
    expect(none.symbols[0]?.view).toBeNull();
    expect(none.warnings).toContain("No price for USX.");
    const post = await signed("POST", "/api/money/us-prices", {
      symbol: "usx",
      rows: [{ date: "2026-05-29", close: 100 }],
    });
    expect(((await post.json()) as { stored: number }).stored).toBe(1);
    const j = (await (await app.request("/api/money/rsu")).json()) as {
      usdInr: number;
      symbols: { view: { shares: number; valueInr: number; gainInr: number } }[];
    };
    const want = (await (await signed("GET", "/api/money/us-symbols")).json()) as {
      symbols: string[];
      since: string;
    };
    expect(want).toEqual({ symbols: ["USX"], since: "2025-01-01", fx_since: "2025-01-01" });
    expect(j.usdInr).toBe(90);
    expect(j.symbols[0]?.view.shares).toBe(10);
    expect(j.symbols[0]?.view.valueInr).toBe(90000);
    expect(j.symbols[0]?.view.gainInr).toBe(90000 - 10 * 50 * 80);
  });
});

describe("money shows the holdings outside India (made-up statement, no trades)", () => {
  const statement = `
    insert into fx_rates (day, usd_inr) values ('2024-03-15', 80), ('2026-06-30', 85);
    insert into fidelity_holdings (as_of, symbol, isin, quantity, cost_basis_inr, value_inr, price_usd)
      values ('2026-06-30', 'TSTCO', 'TEST000000001', 10, 50000, 70000, 84);
    insert into fidelity_lots (as_of, symbol, isin, acquired_on, quantity, cost_basis_inr, cost_per_share_inr, value_inr, gain_inr, sale_available, grant_date, term)
      values ('2026-06-30', 'TSTCO', 'TEST000000001', '2024-03-15', 4, 20000, 5000, 28000, 8000, null, null, 'long'),
             ('2026-06-30', 'TSTCO', 'TEST000000001', '2025-03-15', 6, 30000, 5000, 42000, 12000, null, null, 'long');`;
  it("lists the statement's shares with the statement's price and day when no later price is stored", async () => {
    const { app, db } = await makeApp({ now: () => new Date("2026-07-01T00:00:00Z") });
    await app.request("/api/money/rsu");
    await db.exec(statement);
    const j = (await (await app.request("/api/money/rsu")).json()) as {
      symbols: {
        symbol: string;
        priceUsd: number | null;
        priceDate: string | null;
        view: { shares: number; valueInr: number } | null;
      }[];
      warnings: string[];
    };
    const s = j.symbols.find((x) => x.symbol === "TSTCO");
    expect(s?.view?.shares).toBe(10);
    expect(s?.priceUsd).toBe(84);
    expect(s?.priceDate).toBe("2026-06-30");
    expect(s?.view?.valueInr).toBe(10 * 84 * 85);
    expect(j.warnings).toEqual([]);
  });
});

describe("fx-refresh door", () => {
  it("refuses a body that is not JSON instead of filling from the wrong day", async () => {
    const { app } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/ping");
    const raw = "{since:";
    const res = await app.request("/api/money/fx-refresh", {
      method: "POST",
      body: raw,
      headers: { "content-type": "application/json", "x-signature": await sign(KEY, raw) },
    });
    expect(res.status).toBe(400);
  });
});

describe("us-prices door", () => {
  it("stores years of closes in batches, and a rerun with a changed close updates only that row", async () => {
    const { app, db, signed } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/money/rsu");
    const day = (i: number) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
    const rows = Array.from({ length: 250 }, (_, i) => ({ date: day(i), close: 100 + i }));
    const first = await signed("POST", "/api/money/us-prices", { symbol: "usx", rows });
    expect(((await first.json()) as { stored: number }).stored).toBe(250);
    rows[7] = { date: day(7), close: 5 };
    await signed("POST", "/api/money/us-prices", { symbol: "usx", rows });
    const got = (await db
      .prepare("select count(*) as n, min(close) as lo from us_prices")
      .first()) as {
      n: number;
      lo: number;
    };
    expect(got).toEqual({ n: 250, lo: 5 });
  });
});

describe("money calendar route", () => {
  it("says plainly that the market calendar is not published, instead of showing no actions", async () => {
    const { app, db } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/ping");
    await db.exec(trade("b", "buy", "2024-01-01", 10, 100));
    const j = (await (await app.request("/api/money/calendar")).json()) as {
      actions: unknown[];
      warnings: string[];
    };
    expect(j.actions).toEqual([]);
    expect(j.warnings.join(" ")).toMatch(/calendar.*not.*published/i);
  });

  it("lists actions and expected dividend cash for stocks held only", async () => {
    const { app, db, signed } = await makeApp({ now: () => new Date("2026-06-01T00:00:00Z") });
    await app.request("/api/ping");
    await db.exec(trade("b", "buy", "2024-01-01", 10, 100));
    const blank = {
      reason: null,
      symbol: null,
      old_shares: null,
      new_shares: null,
      new_symbol: null,
    };
    const cal = [
      {
        ...blank,
        id: "a",
        kind: "split",
        date: "2026-07-01",
        symbol: "AAA",
        old_shares: 1,
        new_shares: 2,
      },
      {
        ...blank,
        id: "b",
        kind: "split",
        date: "2026-07-01",
        symbol: "ZZZ",
        old_shares: 1,
        new_shares: 2,
      },
      { ...blank, id: "c", kind: "holiday", date: "2026-07-02", reason: "Holiday" },
    ];
    await publishPartsTo(db, "calendar", "c1", smallParts(cal), { asOf: "2026-05-29", rows: 3 });
    const p = await signed("POST", "/api/money/dividends", {
      symbol: "AAA",
      rows: [
        { ex_date: "2025-07-15", per_share: 3.5 },
        { ex_date: "2025-03-01", per_share: 9 },
      ],
    });
    expect(p.status).toBe(200);
    const j = (await (await app.request("/api/money/calendar")).json()) as {
      actions: { symbol: string; detail: string }[];
      dividends: { date: string; cash: number }[];
      expectedCash: number;
    };
    expect(j.actions).toEqual([expect.objectContaining({ symbol: "AAA", detail: "1 to 2" })]);
    expect(j.dividends).toEqual([expect.objectContaining({ date: "2026-07-15", cash: 35 })]);
    expect(j.expectedCash).toBe(35);
  });
});

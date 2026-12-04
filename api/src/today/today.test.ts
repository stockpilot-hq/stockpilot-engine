// GET /api/today: the day's calls from the stock Parts, the latest Kite sync's holdings, the filings that touch held or
// watched stocks and the market line from the indices. Holdings are invented; the call, head, events and market Parts
// are shaped like the Jobs' output.
import { payloadDataset, stockPart, type TodayResponse } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { makeApp } from "../testkit";

const NOW = () => new Date("2026-12-04T05:00:00Z");

type D1 = { prepare(sql: string): { bind(...v: unknown[]): { run(): Promise<unknown> } } };

const head = (symbol: string, close: number, isin = `IN${symbol}`) => ({
  as_of: "2026-12-03",
  symbol,
  name: `${symbol} Limited`,
  isin,
  exchange: "NSE",
  close,
  prev_close: close - 1,
});
const call = (symbol: string, verdict: string, chance: number | null, stop: number | null) => ({
  as_of: "2026-12-03",
  symbol,
  verdict,
  chance,
  sell_at_once_at: stop,
});

async function world(opts: {
  stocks: {
    symbol: string;
    close: number;
    verdict?: string;
    chance?: number | null;
    stop?: number | null;
  }[];
  held?: { symbol: string; quantity: number }[];
  watched?: string[];
  events?: unknown[];
  market?: unknown;
  moneyLeft?: number;
}) {
  const t = await makeApp({ now: NOW });
  await t.app.request("/api/ping");
  const db = t.db as unknown as D1;
  const run = (sql: string, ...v: unknown[]) =>
    db
      .prepare(sql)
      .bind(...v)
      .run();
  const publish = async (dataset: string, parts: [string, unknown][]) => {
    await run(
      "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,'r1',null,'2026-12-03','2026-12-03T20:00:00+05:30',1,null,'{}')",
      dataset,
    );
    for (const [part, body] of parts)
      await run(
        "insert into parts (dataset, run_id, part, body) values (?,'r1',?,?)",
        dataset,
        part,
        JSON.stringify(body),
      );
  };
  const envelope = (section: string, symbol: string, body: unknown) => ({
    key: "stock",
    symbol,
    section,
    as_of: "2026-12-03",
    hash: "e".repeat(64),
    body,
  });
  await publish(
    "payload_stock",
    opts.stocks.flatMap((s) => [
      [stockPart(s.symbol, "head"), envelope("head", s.symbol, head(s.symbol, s.close))] as [
        string,
        unknown,
      ],
      [
        stockPart(s.symbol, "call"),
        envelope(
          "call",
          s.symbol,
          call(s.symbol, s.verdict ?? "Hold", s.chance ?? 0.45, s.stop ?? null),
        ),
      ] as [string, unknown],
    ]),
  );
  if (opts.events)
    await publish(payloadDataset("events"), [
      [
        "body",
        {
          key: "events",
          as_of: "2026-12-03",
          hash: "f".repeat(64),
          body: {
            version: 1,
            sections: {
              events: {
                as_of: "2026-12-03",
                since: "2026-12-01",
                missing_sources: [],
                events: opts.events,
              },
            },
          },
        },
      ],
    ]);
  if (opts.market)
    await publish(payloadDataset("market"), [
      [
        "body",
        {
          key: "market",
          as_of: "2026-12-03",
          hash: "b".repeat(64),
          body: { version: 1, sections: opts.market },
        },
      ],
    ]);
  for (const h of opts.held ?? [])
    await run(
      "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values ('a','kite','2026-12-02T16:00:00+05:30','stock',?,null,?,50)",
      h.symbol,
      h.quantity,
    );
  for (const s of opts.watched ?? [])
    await run(
      "insert into watchlist (id, kind, name, added_at) values (?, 'stock', null, '2026-12-01T10:00:00+05:30')",
      s,
    );
  if (opts.moneyLeft !== undefined)
    await run(
      "insert into money_budgets (month, amount_inr, updated_at) values ('2026-12', ?, '2026-12-01T10:00:00+05:30')",
      opts.moneyLeft,
    );
  const get = async () => (await (await t.app.request("/api/today")).json()) as TodayResponse;
  return { get };
}

const filing = (id: string, isin: string, headline: string) => ({
  id,
  isin,
  source: "nse",
  kind: "orders",
  headline,
  summary: "",
  url: "https://example.invalid/f.pdf",
  disclosed_at: "2026-12-03T10:00:00+05:30",
});

describe("GET /api/today", () => {
  it("is calm with nothing published and nothing held", async () => {
    const { get } = await world({ stocks: [] });
    expect(await get()).toEqual({
      line: { kind: "nothing", en: "Nothing to do today.", bn: "আজ কিছু করার নেই।" },
      calls: [],
      as_of: null,
      holdings_as_of: null,
      events: { as_of: null, rows: [] },
      market: null,
    });
  });

  it("says Sell on a broken stop and Trim above the cap, with the holdings day and why each row is there", async () => {
    const { get } = await world({
      stocks: [
        { symbol: "AAA", close: 79, stop: 80 },
        { symbol: "BBB", close: 100 },
        { symbol: "CCC", close: 100 },
        { symbol: "DDD", close: 100 },
        { symbol: "EEE", close: 100 },
        { symbol: "FFF", close: 100 },
        { symbol: "GGG", close: 100 },
      ],
      held: [
        { symbol: "AAA", quantity: 1 },
        { symbol: "BBB", quantity: 10 },
        { symbol: "CCC", quantity: 2 },
        { symbol: "DDD", quantity: 2 },
        { symbol: "EEE", quantity: 2 },
        { symbol: "FFF", quantity: 2 },
        { symbol: "GGG", quantity: 2 },
      ],
    });
    const d = await get();
    expect(d.holdings_as_of).toBe("2026-12-02");
    expect(d.as_of).toBe("2026-12-03");
    expect(d.calls.map((c) => [c.symbol, c.action, c.held, c.name])).toEqual([
      ["AAA", "sell", true, "AAA Limited"],
      ["BBB", "trim", true, "BBB Limited"],
    ]);
    expect(d.calls[0]?.why[0]?.en).toMatch(/stop of ₹80/);
    expect(d.calls[1]?.why[0]?.en).toMatch(/of what you hold/);
    expect(d.line.en).toBe("Sell AAA. Trim BBB.");
  });

  it("offers a Buy on a watched stock, and not when the month's money is spent", async () => {
    const stocks = [{ symbol: "WWW", close: 250, verdict: "Buy", chance: 0.62 }];
    expect(
      (await (await world({ stocks, watched: ["WWW"] })).get()).calls.map((c) => c.action),
    ).toEqual(["buy"]);
    expect((await (await world({ stocks, watched: ["WWW"], moneyLeft: 0 })).get()).calls).toEqual(
      [],
    );
  });

  it("leaves out a stock nobody holds or watches, and a stock with no call Part is not a call", async () => {
    const { get } = await world({
      stocks: [{ symbol: "OTH", close: 10, verdict: "Buy", chance: 0.7 }],
      held: [{ symbol: "NOPARTS", quantity: 5 }],
    });
    expect((await get()).calls).toEqual([]);
  });

  it("lists only the filings of held or watched stocks, newest first", async () => {
    const mine = filing("e1", "INAAA", "AAA Limited: Orders");
    const other = filing("e2", "INZZZ", "ZZZ Limited: Orders");
    const later = {
      ...filing("e3", "INWWW", "WWW Limited: Orders"),
      disclosed_at: "2026-12-03T18:00:00+05:30",
    };
    const { get } = await world({
      stocks: [
        { symbol: "AAA", close: 100 },
        { symbol: "WWW", close: 100 },
      ],
      held: [{ symbol: "AAA", quantity: 1 }],
      watched: ["WWW"],
      events: [mine, other, later],
    });
    const d = await get();
    expect(d.events.rows.map((e) => e.id)).toEqual(["e3", "e1"]);
    expect(d.events.as_of).toBe("2026-12-03");
  });

  it("draws the market line from the Nifty 50 and the breadth", async () => {
    const { get } = await world({
      stocks: [],
      market: {
        indices: {
          as_of: "2026-12-03",
          missing_days: [],
          breadth: { advances: 1234, declines: 800, unchanged: 66 },
          indices: [
            {
              name: "Nifty 50",
              close: 25648.5,
              change_pct: 1.33,
              pe: null,
              pb: null,
              div_yield: null,
            },
          ],
        },
      },
    });
    const m = (await get()).market;
    expect(m?.as_of).toBe("2026-12-03");
    expect(m?.en).toBe("Nifty 50 closed at 25,648.50, up 1.33%. 1,234 stocks rose and 800 fell.");
    expect(m?.bn).toMatch(/25,648\.50.*1\.33%/);
  });
});

// GET /api/today: the day's calls from the stock Parts, the latest Kite sync's holdings, the filings that touch held or
// watched stocks and the market line from the indices. Holdings are invented; the call, head, events and market Parts
// are shaped like the Jobs' output.
import { describe, expect, it } from "vitest";
import { world } from "./world";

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

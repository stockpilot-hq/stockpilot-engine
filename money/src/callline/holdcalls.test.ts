// The holding-aware calls on Today: Sell on a broken stop or thesis, Trim above the single-stock cap, Buy. Cases are
// invented holdings and invented calls; each row of the table is one stock's day.
import { describe, expect, it } from "vitest";
import { type StockDay, todayCalls } from "./holdcalls";

const day = (over: Partial<StockDay> & { symbol: string }): StockDay => ({
  verdict: "Hold",
  chance: 0.45,
  price: 100,
  stopAt: 80,
  held: null,
  ...over,
});
const held = (quantity: number) => ({ quantity });

type Case = {
  name: string;
  stocks: StockDay[];
  moneyLeft?: number | null;
  notNow?: string[];
  cap?: number;
  expect: { symbol: string; action: "sell" | "trim" | "buy"; why: RegExp }[];
};

const CASES: Case[] = [
  {
    name: "a held stock at its stop level is a Sell",
    stocks: [day({ symbol: "AAA", price: 79, stopAt: 80, held: held(10) })],
    expect: [{ symbol: "AAA", action: "sell", why: /stop of ₹80/ }],
  },
  {
    name: "a held stock above its stop is left alone",
    stocks: [day({ symbol: "AAA", price: 81, stopAt: 80, held: held(10) })],
    cap: 1,
    expect: [],
  },
  {
    name: "a held stock the model says Sell on is a Sell, with the chance as the reason",
    stocks: [day({ symbol: "AAA", verdict: "Sell", chance: 0.25, held: held(10) })],
    expect: [{ symbol: "AAA", action: "sell", why: /25 in 100/ }],
  },
  {
    name: "a Sell on a stock we do not hold is not a call",
    stocks: [day({ symbol: "AAA", verdict: "Sell", chance: 0.25 })],
    expect: [],
  },
  {
    name: "a stock with no view and no stop is never sold",
    stocks: [
      day({ symbol: "AAA", verdict: "No view yet", chance: null, stopAt: null, held: held(10) }),
    ],
    cap: 1,
    expect: [],
  },
  {
    name: "one stock above the 15% cap is a Trim that says how many shares bring it back",
    stocks: [
      day({ symbol: "AAA", held: held(30) }), // 3,000 of 10,000
      day({ symbol: "BBB", held: held(70) }),
    ],
    expect: [
      { symbol: "BBB", action: "trim", why: /70% of what you hold.*Sell about 65 shares/ },
      { symbol: "AAA", action: "trim", why: /30% of what you hold.*Sell about 18 shares/ },
    ],
  },
  {
    name: "a stock exactly at the cap is not trimmed",
    stocks: [day({ symbol: "AAA", held: held(5) }), day({ symbol: "BBB", held: held(5) })],
    cap: 0.5,
    expect: [],
  },
  {
    name: "a sell wins over a trim on the same stock",
    stocks: [
      day({ symbol: "AAA", verdict: "Sell", chance: 0.2, held: held(90) }),
      day({ symbol: "BBB", held: held(10) }),
    ],
    expect: [{ symbol: "AAA", action: "sell", why: /20 in 100/ }],
  },
  {
    name: "a broken stop and a broken thesis give both reasons on one Sell",
    stocks: [
      day({ symbol: "AAA", verdict: "Sell", chance: 0.2, price: 70, stopAt: 80, held: held(1) }),
      day({ symbol: "BBB", held: held(1) }),
      day({ symbol: "CCC", held: held(1) }),
      day({ symbol: "DDD", held: held(1) }),
      day({ symbol: "EEE", held: held(1) }),
      day({ symbol: "FFF", held: held(1) }),
      day({ symbol: "GGG", held: held(1) }),
    ],
    expect: [{ symbol: "AAA", action: "sell", why: /stop of ₹80.*20 in 100/ }],
  },
  {
    name: "a Buy needs a chance, and money left (or no budget set)",
    stocks: [day({ symbol: "AAA", verdict: "Buy", chance: 0.6 })],
    moneyLeft: 5000,
    expect: [{ symbol: "AAA", action: "buy", why: /60 in 100/ }],
  },
  {
    name: "no money left means no Buy",
    stocks: [day({ symbol: "AAA", verdict: "Buy", chance: 0.6 })],
    moneyLeft: 0,
    expect: [],
  },
  {
    name: "no budget set still shows a Buy",
    stocks: [day({ symbol: "AAA", verdict: "Buy", chance: 0.6 })],
    moneyLeft: null,
    expect: [{ symbol: "AAA", action: "buy", why: /60 in 100/ }],
  },
  {
    name: "a Watch is not a Buy",
    stocks: [day({ symbol: "AAA", verdict: "Watch", chance: 0.54 })],
    expect: [],
  },
  {
    name: "a held Buy above the cap is a Trim, not a Buy",
    stocks: [
      day({ symbol: "AAA", verdict: "Buy", chance: 0.6, held: held(50) }),
      day({ symbol: "BBB", held: held(50) }),
    ],
    expect: [
      { symbol: "AAA", action: "trim", why: /50% of what you hold/ },
      { symbol: "BBB", action: "trim", why: /50% of what you hold/ },
    ],
  },
  {
    name: "Not now hides a stock from every group",
    stocks: [
      day({ symbol: "AAA", verdict: "Sell", chance: 0.2, held: held(10) }),
      day({ symbol: "BBB", verdict: "Buy", chance: 0.7 }),
    ],
    notNow: ["AAA", "BBB"],
    expect: [],
  },
  {
    name: "a holding with no price is left out of the weights and never trimmed",
    stocks: [
      day({ symbol: "AAA", price: null, stopAt: null, held: held(1000) }),
      day({ symbol: "BBB", held: held(10) }),
    ],
    expect: [{ symbol: "BBB", action: "trim", why: /100% of what you hold/ }],
  },
  {
    name: "groups come Sell, Trim, Buy; sells worst chance first, buys best chance first",
    stocks: [
      day({ symbol: "BUY1", verdict: "Buy", chance: 0.6 }),
      day({ symbol: "BUY2", verdict: "Buy", chance: 0.7 }),
      day({ symbol: "SEL1", verdict: "Sell", chance: 0.3, held: held(1) }),
      day({ symbol: "SEL2", verdict: "Sell", chance: 0.1, held: held(1) }),
      day({ symbol: "OK1", held: held(1) }),
      day({ symbol: "OK2", held: held(1) }),
      day({ symbol: "OK3", held: held(1) }),
      day({ symbol: "OK4", held: held(1) }),
      day({ symbol: "OK5", held: held(1) }),
      day({ symbol: "OK6", held: held(1) }),
    ],
    expect: [
      { symbol: "SEL2", action: "sell", why: /10 in 100/ },
      { symbol: "SEL1", action: "sell", why: /30 in 100/ },
      { symbol: "BUY2", action: "buy", why: /70 in 100/ },
      { symbol: "BUY1", action: "buy", why: /60 in 100/ },
    ],
  },
];

describe("todayCalls", () => {
  for (const c of CASES)
    it(c.name, () => {
      const { calls } = todayCalls({
        stocks: c.stocks,
        moneyLeft: c.moneyLeft === undefined ? 1000 : c.moneyLeft,
        notNow: new Set(c.notNow ?? []),
        cap: c.cap,
      });
      expect(calls.map((x) => [x.symbol, x.action])).toEqual(
        c.expect.map((x) => [x.symbol, x.action]),
      );
      calls.forEach((x, i) => {
        expect(x.why.map((w) => w.en).join(" ")).toMatch(c.expect[i]?.why as RegExp);
        // Every reason has a Bengali form.
        for (const w of x.why) expect(w.bn).toMatch(/[ঀ-৿]/);
      });
    });
});

describe("the headline", () => {
  const sell = day({ symbol: "AAA", verdict: "Sell", chance: 0.2, held: held(1) });
  const sell2 = day({ symbol: "ZZZ", verdict: "Sell", chance: 0.3, held: held(1) });
  const buy = day({ symbol: "BBB", verdict: "Buy", chance: 0.7 });
  const quiet = [
    day({ symbol: "Q1", held: held(1) }),
    day({ symbol: "Q2", held: held(1) }),
    day({ symbol: "Q3", held: held(1) }),
    day({ symbol: "Q4", held: held(1) }),
    day({ symbol: "Q5", held: held(1) }),
    day({ symbol: "Q6", held: held(1) }),
    day({ symbol: "Q7", held: held(1) }),
  ];
  const line = (stocks: StockDay[]) => todayCalls({ stocks, moneyLeft: null }).line;

  it("says nothing to do today when no call qualifies", () => {
    expect(line(quiet)).toMatchObject({
      kind: "nothing",
      en: "Nothing to do today.",
      bn: "আজ কিছু করার নেই।",
    });
    expect(line([])).toMatchObject({ kind: "nothing" });
  });

  it("names each group that has a call, first stock and the count of the rest", () => {
    expect(line([sell, sell2, buy, ...quiet])).toMatchObject({
      kind: "act",
      en: "Sell AAA and 1 more. Consider buying BBB.",
    });
    expect(line([buy, ...quiet]).en).toBe("Consider buying BBB.");
    const trimmed = line([day({ symbol: "TTT", held: held(1) })]);
    expect(trimmed.en).toBe("Trim TTT.");
    expect(trimmed.bn).toMatch(/TTT/);
  });
});

describe("Keep and Closest to a buy", () => {
  const run = (stocks: StockDay[], moneyLeft: number | null = 1000) =>
    todayCalls({ stocks, moneyLeft, cap: 1 });
  const syms = (xs: { symbol: string }[]) => xs.map((x) => x.symbol);

  it("a held stock with no Sell, Trim or Buy is a Keep, weakest chance first, with a reason in both languages", () => {
    const { keeps, calls, line } = run([
      day({ symbol: "AAA", chance: 0.6, held: held(1) }),
      day({ symbol: "BBB", chance: 0.4, held: held(1) }),
      day({ symbol: "CCC", verdict: "No view yet", chance: null, held: held(1) }),
      day({ symbol: "DDD", chance: 0.5 }), // not held: not a Keep
    ]);
    expect(syms(keeps)).toEqual(["BBB", "AAA", "CCC"]);
    expect(keeps.every((k) => k.action === "keep")).toBe(true);
    expect(keeps[0]?.why[0]?.en).toMatch(/40 in 100/);
    expect(keeps[2]?.why[0]?.en).toMatch(/No view yet/);
    for (const k of keeps) for (const w of k.why) expect(w.bn).toMatch(/[ঀ-৿]/);
    // A Keep is never an action: the headline still says there is nothing to do.
    expect(calls).toEqual([]);
    expect(line.kind).toBe("nothing");
  });

  it("a sold or hidden stock is not also a Keep", () => {
    const { keeps } = todayCalls({
      stocks: [
        day({ symbol: "SEL", verdict: "Sell", chance: 0.2, held: held(1) }),
        day({ symbol: "HID", held: held(1) }),
        day({ symbol: "OK", held: held(1) }),
      ],
      moneyLeft: 1000,
      notNow: new Set(["HID"]),
      cap: 1,
    });
    expect(syms(keeps)).toEqual(["OK"]);
  });

  it("Closest to a buy: stocks not held and not already a Buy, best chance first, at most 5", () => {
    const stocks = [0.58, 0.57, 0.56, 0.55, 0.54, 0.53, 0.52].map((c, i) =>
      day({ symbol: `W${i}`, verdict: "Watch", chance: c }),
    );
    const { closest } = run([
      ...stocks,
      day({ symbol: "BUY", verdict: "Buy", chance: 0.7 }),
      day({ symbol: "OWN", verdict: "Watch", chance: 0.59, held: held(1) }),
      day({ symbol: "BAD", verdict: "Sell", chance: 0.9 }),
      day({ symbol: "NOV", verdict: "No view yet", chance: null }),
    ]);
    expect(syms(closest)).toEqual(["W0", "W1", "W2", "W3", "W4"]);
    expect(closest[0]).toMatchObject({ action: "closest", chance: 0.58 });
    expect(closest[0]?.why[0]?.en).toMatch(/58 in 100/);
    expect(closest[0]?.why[0]?.bn).toMatch(/[ঀ-৿]/);
  });

  it("with no money left a Buy-rated stock waits in Closest and says why", () => {
    const { closest, calls } = run([day({ symbol: "AAA", verdict: "Buy", chance: 0.6 })], 0);
    expect(calls).toEqual([]);
    expect(closest[0]?.why[0]?.en).toMatch(/no money left/i);
  });
});

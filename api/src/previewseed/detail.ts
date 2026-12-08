// The invented stock pane sections (chart, call, numbers, results, news, filings, promoters, the model's read) and the invented market
// screen (indices, sectors, flows, movers, news), so every part of the stock pane and Market & News draws on a laptop the way it does on a
// real day. Every name, figure and headline is made up; the same every run.
import {
  CALL_VERDICTS,
  type MarketPayload,
  type NewsStory,
  type StockEntry,
  screenKey,
} from "@stockpilot/contract";
import { DEMO_RUN } from "./shards";

type Bar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type DetailCo = {
  symbol: string;
  name: string;
  sector: string;
  isin: string;
  verdict: string;
  chance: number | null;
};
export type Sections = Omit<StockEntry, "head" | "calls">;
/** A headline the seed tells about one of its stocks. */
export type SeedNews = {
  id: string;
  title: string;
  source: string;
  weight: number;
  symbol: string;
  direction: "good" | "bad" | null;
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const avg = (xs: number[], i: number, n: number) =>
  i + 1 < n ? null : r2(xs.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n);

/** A moment `h` hours before 4 pm IST on `day`, in the India offset. */
function at(day: string, h: number): string {
  const ms = Date.parse(`${day}T16:00:00+05:30`) - h * 3_600_000;
  const ist = new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 19);
  return `${ist}+05:30`;
}

/** The made-up stories of a run: the seed's headlines about its stocks, then India and World stories that name none. */
export function seedStories(news: SeedNews[], cos: DetailCo[], day: string): NewsStory[] {
  const bySym = new Map(cos.map((c) => [c.symbol, c]));
  const own = news.map((n, i): NewsStory => {
    const c = bySym.get(n.symbol);
    const direction = n.direction ?? "mixed";
    return {
      id: n.id,
      title: n.title,
      link: `https://example.invalid/news/${n.id}`,
      source: n.source,
      source_count: 1 + (i % 3),
      published_at: at(day, (i * 5) % 40),
      thumbnail: "",
      kind: n.weight === 3 ? "filing" : n.weight === 2 ? "wire" : "blog",
      region: "india",
      weight: Math.min(3, Math.max(1, n.weight)) as 1 | 2 | 3,
      fade: r2(1 / (1 + i / 6)),
      slow_fade: 0.8,
      size: "medium",
      sector: null,
      stocks: c
        ? [
            {
              symbol: c.symbol,
              isin: c.isin,
              name: c.name,
              sector: c.sector,
              direction,
              size: "medium",
              why_en:
                direction === "good"
                  ? "More orders or profit usually lift the price."
                  : direction === "bad"
                    ? "Fewer orders or lower profit usually weigh on the price."
                    : "It could go either way for the company.",
              why_bn: "এটি কোম্পানির নিজের খবর।",
            },
          ]
        : [],
    };
  });
  const FEED: [string, "india" | "world", string | null][] = [
    ["Central bank keeps its lending rate unchanged for now", "india", "Banks"],
    ["Monsoon rain ends the season above normal", "india", "Food"],
    ["Steel makers raise prices for the second month", "india", "Metals"],
    ["Car sales rise ahead of the festive season", "india", "Autos"],
    ["Oil prices fall as supply grows", "world", null],
    ["Chip makers report strong demand from data centres", "world", null],
    ["Bond yields ease after a weaker jobs report", "world", null],
    ["Shipping costs climb on a busy trade route", "world", null],
  ];
  const feed = FEED.map(
    ([title, region, sector], i): NewsStory => ({
      id: `demo-f${i}`,
      title,
      link: `https://example.invalid/feed/${i}`,
      source: ["Demo Wire", "Demo Daily", "Demo Markets"][i % 3] as string,
      source_count: 1 + (i % 4),
      published_at: at(day, i * 3),
      thumbnail: "",
      kind: "wire",
      region,
      weight: (i % 3 === 0 ? 2 : 1) as 1 | 2,
      fade: r2(1 / (1 + i / 4)),
      slow_fade: 0.7,
      size: null,
      sector,
      stocks: [],
    }),
  );
  return [...own, ...feed].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
}

const verdictOf = (v: string) =>
  (CALL_VERDICTS as readonly string[]).includes(v) ? (v as (typeof CALL_VERDICTS)[number]) : "Weak";

/** Every pane section of one company, from its price history. `k` varies what each stock has, so some sections are missing as on a real day. */
export function stockSections(
  c: DetailCo,
  k: number,
  hist: Bar[],
  day: string,
  stories: NewsStory[],
): Sections {
  const close = hist.map((b) => b.close);
  const last = close.at(-1) ?? 100;
  const year = close.slice(-250);
  const lo = Math.min(...year);
  const hi = Math.max(...year);
  const chart = {
    as_of: day,
    symbol: c.symbol,
    d: hist.map((b) => b.date),
    o: hist.map((b) => b.open),
    h: hist.map((b) => b.high),
    l: hist.map((b) => b.low),
    c: close,
    v: hist.map((b) => b.volume),
    ma50: close.map((_, i) => avg(close, i, 50)),
    ma200: close.map((_, i) => avg(close, i, 200)),
  };
  const out: Sections = { chart };
  if (c.chance !== null) {
    const v = verdictOf(c.verdict);
    out.call = {
      as_of: day,
      symbol: c.symbol,
      verdict: v,
      chance: c.chance,
      horizon_days: 63,
      months: 3,
      low: r2(last * 0.86),
      likely: r2(last * (1 + (c.chance - 0.5) / 4)),
      high: r2(last * 1.18),
      could_rise_to: r2(last * 1.18),
      sell_at_once_at: r2(last * 0.88),
      up_at: v === "Buy" ? null : r2(last * 1.07),
      down_at: v === "Sell" ? null : r2(last * 0.93),
      base_rate: 0.52,
      base_cases: 180 + k,
      limited: false,
      sentences: [
        {
          key: "why",
          en: `Our model gives it a ${Math.round(c.chance * 100)} in 100 chance of beating the Nifty over three months.`,
          bn: "আমাদের মডেলের হিসেব।",
        },
      ],
    };
  }
  out.rank = {
    as_of: day,
    symbol: c.symbol,
    rank: 1 + ((k * 37) % 1800),
    of: 2400,
    score: 0.5,
    flags: [],
  };
  out.facts = {
    as_of: day,
    symbol: c.symbol,
    kind: "stock",
    sector: c.sector,
    industry: c.sector,
    about: `${c.name} is a made-up company in ${c.sector.toLowerCase()}.`,
    insiders_pct: null,
    stale: false,
  };
  out.numbers = {
    as_of: day,
    symbol: c.symbol,
    market_cap_cr: k % 5 === 4 ? null : r2(2000 + ((k * 977) % 90000)),
    week52: { low: r2(lo), high: r2(hi) },
    pb: k % 4 === 3 ? null : r2(1 + (k % 9) * 0.6),
    book_value: r2(last / (1.5 + (k % 5))),
    profit_margin_pct: r2(4 + (k % 14)),
    operating_margin_pct: r2(9 + (k % 18)),
    debt_to_equity: r2((k % 7) * 0.18),
    dividend_yield_pct: k % 3 === 0 ? null : r2(0.2 + (k % 6) * 0.3),
    filings_as_of: day,
    stale: false,
  };
  if (k % 6 !== 5) {
    const ends = ["2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31"];
    const eps = r2(last / (18 + (k % 20)) / 4);
    out.results = {
      as_of: day,
      symbol: c.symbol,
      quarters: ends.map((period_end, q) => ({
        period_end,
        filed_on: period_end.replace(/-\d\d$/, "-28"),
        basis: "consolidated" as const,
        revenue_cr: r2(800 + ((k * 131) % 9000) * (1 - q * 0.03)),
        revenue_yoy: r2(((k * 7 + q * 3) % 30) - 8),
        profit_cr: r2(60 + ((k * 53) % 900) * (1 - q * 0.04)),
        profit_yoy: r2(((k * 11 + q * 5) % 40) - 15),
        eps,
      })),
      valuation: {
        price: last,
        price_on: day,
        eps_ttm: r2(eps * 4),
        pe: r2(last / (eps * 4)),
        through: "2026-09-30",
      },
      sentences: [],
    };
    out.promoters = {
      as_of: "2026-09-30",
      symbol: c.symbol,
      quarters: ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"].map((period_end, q) => ({
        period_end,
        promoter_pct: r2(45 + (k % 25) - (k % 2 ? q * 0.4 : 0)),
      })),
      change_pp: k % 2 ? -0.4 : 0,
    };
  }
  if (k % 4 !== 2)
    out.filings = {
      as_of: day,
      symbol: c.symbol,
      filings: [0, 1].map((n) => ({
        id: `demo-${c.symbol}-f${n}`,
        kind: n ? "board_meeting" : "results",
        headline: n
          ? `${c.name} tells the exchange its board will meet next week`
          : `${c.name} files its results for the quarter`,
        url: `https://example.invalid/filing/${c.symbol}-${n}.pdf`,
        disclosed_at: at(day, 30 + n * 50),
        source: n ? "bse" : "nse",
      })),
    };
  const mine = stories.filter((s) => s.stocks.some((x) => x.symbol === c.symbol));
  if (mine.length) out.news = { as_of: day, symbol: c.symbol, stories: mine.slice(0, 40) };
  if (c.chance !== null && k % 3 === 0) {
    const pct = Math.round(c.chance * 100);
    const word = (p: number) => (p >= 60 ? "buy" : p >= 45 ? "watch" : "avoid") as "buy";
    const mpct = Math.min(95, pct + (k % 2 ? 12 : -10));
    out.view = {
      as_of: day,
      symbol: c.symbol,
      call: word(mpct),
      chance_pct: mpct,
      code_call: word(pct),
      code_chance_pct: pct,
      summary_en: `${c.name} has steady orders, but its costs are rising.`,
      summary_bn: "অর্ডার স্থির, কিন্তু খরচ বাড়ছে।",
      reasons: [
        { text_en: "Orders grew for three quarters.", text_bn: "তিন ত্রৈমাসিক অর্ডার বেড়েছে।" },
      ],
      risks: [{ text_en: "Raw material costs are rising.", text_bn: "কাঁচামালের দাম বাড়ছে।" }],
      two_views: word(mpct) !== word(pct),
      model: "demo",
    };
  }
  return out;
}

/** The market screen of the demo run: five indices with a month of closes, the day's breadth, sector moods, 20 days of flows, movers and the news. */
export function marketWrite(
  stories: NewsStory[],
  cos: (DetailCo & { close: number; prev: number | null })[],
  days: string[],
  day: string,
): [string, string] {
  const trend = (base: number, k: number) =>
    Array.from({ length: 30 }, (_, i) => r2(base * (1 + Math.sin(i / 5 + k) * 0.02 + i * 0.0006)));
  const idx = (name: string, base: number, k: number) => {
    const tr = trend(base, k);
    const c = tr.at(-1) as number;
    const p = tr.at(-2) as number;
    return {
      name,
      close: c,
      change_pct: r2(((c - p) / p) * 100),
      pe: 21.4,
      pb: 3.5,
      div_yield: 1.2,
      trend: tr,
    };
  };
  const moves = cos
    .filter((c) => c.prev)
    .map((c) => ({
      symbol: c.symbol,
      name: c.name,
      close: c.close,
      change_pct: r2(((c.close - (c.prev as number)) / (c.prev as number)) * 100),
      turnover_cr: r2(20 + (c.close % 300)),
    }))
    .sort((a, b) => b.change_pct - a.change_pct);
  const sectors = [...new Set(cos.map((c) => c.sector))].slice(0, 10);
  const flowDays = days.slice(-20).reverse();
  const screen: MarketPayload = {
    key: "market",
    as_of: day,
    built_at: `${day}T20:00:00+05:30`,
    hash: "0".repeat(8),
    body: {
      version: 1,
      sections: {
        indices: {
          as_of: day,
          missing_days: [],
          breadth: { advances: 1420, declines: 1180, unchanged: 96 },
          week52: { highs: 64, lows: 22 },
          indices: [
            idx("Nifty 50", 24300, 1),
            idx("Nifty Bank", 52100, 2),
            idx("Nifty IT", 41200, 3),
            idx("Nifty Smallcap 100", 17800, 4),
            { ...idx("India VIX", 13.8, 5), trend: [] },
          ],
        },
        sector: {
          as_of: day,
          sectors: sectors.map((name, i) => ({
            name,
            d1: r2(((i * 37) % 30) / 10 - 1.4),
            m1: r2(((i * 53) % 90) / 10 - 4),
            m3: r2(((i * 71) % 160) / 10 - 7),
            mood: (["strong", "flat", "weak"] as const)[i % 3] ?? null,
          })),
        },
        flows: {
          as_of: day,
          since: days[0] ?? null,
          missing_days: [],
          days: flowDays.map((date, i) => {
            const f = (b: number, s: number) => ({ buy: b, sell: s, net: r2(b - s) });
            return {
              date,
              fii: f(11000 + ((i * 410) % 3000), 12000 + ((i * 290) % 2600)),
              dii: f(13000 + ((i * 350) % 2800), 11500 + ((i * 230) % 2200)),
            };
          }),
        },
        movers: {
          as_of: day,
          floor_cr: 10,
          gainers: moves.slice(0, 10),
          losers: moves.slice(-10).reverse(),
          unnamed: 0,
        },
        news: { as_of: day, ranked_at: `${day}T16:00:00+05:30`, stories, sectors: {} },
      },
    },
  };
  return [screenKey(DEMO_RUN, "market"), JSON.stringify(screen)];
}

/** The What changed screen of the demo run: a few calls, chances, results and news that moved on the seed's companies over the last two runs. */
export function marksWrite(cos: DetailCo[], day: string): [string, string] {
  type Mark = {
    isin: string;
    symbol: string;
    name: string;
    run: string;
    kind: "verdict" | "chance" | "result" | "news";
    from: string | null;
    to: string;
  };
  const items = cos.slice(0, 12).flatMap((c, i): Mark[] => {
    const run = i % 3 === 0 ? "demo-r1" : "demo-r2";
    const base = { isin: c.isin, symbol: c.symbol, name: c.name, run };
    if (i % 4 === 0)
      return [
        {
          ...base,
          kind: "verdict" as const,
          from: c.verdict === "Hold" ? "Watch" : "Hold",
          to: c.verdict,
        },
      ];
    if (i % 4 === 1)
      return [
        {
          ...base,
          kind: "chance" as const,
          from: "48",
          to: String(Math.round((c.chance ?? 0.5) * 100)),
        },
      ];
    if (i % 4 === 2)
      return [{ ...base, kind: "result" as const, from: null, to: "Results for the quarter" }];
    return [{ ...base, kind: "news" as const, from: null, to: `${c.name} wins a large order` }];
  });
  const screen = {
    key: "marks",
    as_of: day,
    built_at: `${day}T20:00:00+05:30`,
    hash: "0".repeat(8),
    body: { version: 1, sections: { changes: { as_of: day, items } } },
  };
  return [screenKey(DEMO_RUN, "marks"), JSON.stringify(screen)];
}

// Invented rows so every release screen has something to show on a preview and on a laptop: a dozen made-up
// companies with a year of made-up prices, calls, facts, news, a small watchlist and made-up holdings. Nothing in
// here is real: the names, prices, quantities and codes are all invented, and the codes are not ISINs.
// Run after `seedPreview`; running it again replaces its own rows. `now` is the clock (the seed is the same each day).

import { istDay, istText } from "../app";
import { crc32 } from "../publish/read";
import { HELD_FUNDS, madeUpFunds } from "./funds";

type D1 = {
  prepare(sql: string): { bind(...v: unknown[]): unknown };
  batch(s: never[]): Promise<unknown>;
};

type Co = {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  /** drift per day, to make some rise and some fall */
  drift: number;
  verdict: "Sell" | "Weak" | "Hold" | "Watch" | "Buy" | "Trim" | "No view yet";
  chance: number | null;
};

export const COMPANIES: Co[] = [
  {
    symbol: "ARTX",
    name: "Aranya Textiles",
    sector: "Textiles",
    price: 412.5,
    drift: -0.0016,
    verdict: "Sell",
    chance: 0.24,
  },
  {
    symbol: "BHCM",
    name: "Bhoomi Cement",
    sector: "Cement",
    price: 1285,
    drift: 0.0004,
    verdict: "Hold",
    chance: 0.52,
  },
  {
    symbol: "CHPH",
    name: "Chandra Pharma",
    sector: "Pharma",
    price: 864.2,
    drift: 0.0011,
    verdict: "Buy",
    chance: 0.71,
  },
  {
    symbol: "DHLG",
    name: "Dhruv Logistics",
    sector: "Transport",
    price: 236.8,
    drift: -0.0009,
    verdict: "Weak",
    chance: 0.36,
  },
  {
    symbol: "EKFD",
    name: "Ekta Foods",
    sector: "Food",
    price: 3120,
    drift: 0.0006,
    verdict: "Hold",
    chance: 0.55,
  },
  {
    symbol: "FACH",
    name: "Falguni Chemicals",
    sector: "Chemicals",
    price: 598.4,
    drift: 0.0009,
    verdict: "Watch",
    chance: 0.58,
  },
  {
    symbol: "GGPW",
    name: "Gagan Power",
    sector: "Power",
    price: 189.65,
    drift: 0.0013,
    verdict: "Buy",
    chance: 0.66,
  },
  {
    symbol: "HIMO",
    name: "Himani Motors",
    sector: "Autos",
    price: 2210,
    drift: -0.0003,
    verdict: "Hold",
    chance: 0.49,
  },
  {
    symbol: "INST",
    name: "Indrani Steel",
    sector: "Metals",
    price: 97.3,
    drift: -0.0012,
    verdict: "Weak",
    chance: 0.33,
  },
  {
    symbol: "JLPP",
    name: "Jalaj Paper",
    sector: "Paper",
    price: 342.1,
    drift: 0.0002,
    verdict: "No view yet",
    chance: null,
  },
  {
    symbol: "KRPL",
    name: "Kiran Plastics",
    sector: "Chemicals",
    price: 721.9,
    drift: 0.0005,
    verdict: "Watch",
    chance: 0.57,
  },
  {
    symbol: "LVRT",
    name: "Lavanya Retail",
    sector: "Retail",
    price: 1544.3,
    drift: 0.0007,
    verdict: "Hold",
    chance: 0.54,
  },
];

const FIRST = [
  "Alder",
  "Birch",
  "Cobalt",
  "Dune",
  "Ember",
  "Fjord",
  "Glade",
  "Harbor",
  "Iris",
  "Juniper",
  "Kestrel",
  "Larch",
  "Maple",
  "Nimbus",
  "Onyx",
  "Pebble",
  "Quartz",
  "Reed",
  "Sable",
  "Tundra",
];
const LAST = [
  ["Steel", "Metals"],
  ["Motors", "Autos"],
  ["Pharma", "Pharma"],
  ["Power", "Power"],
  ["Foods", "Food"],
  ["Cement", "Cement"],
  ["Bank", "Banks"],
  ["Telecom", "Telecom"],
  ["Textiles", "Textiles"],
  ["Retail", "Retail"],
] as const;
const VERDICTS = [
  "Hold",
  "Hold",
  "Hold",
  "Weak",
  "Watch",
  "Buy",
  "Sell",
  "Trim",
  "Hold",
  "No view yet",
  "Watch",
  "Weak",
] as const;

const CHANCE: Record<string, [number, number]> = {
  Sell: [0.2, 0],
  Weak: [0.34, 0],
  Trim: [0.37, 0],
  Hold: [0.47, 0],
  Watch: [0.52, 0],
  Buy: [0.64, 0],
};

/** How many invented companies `large` adds to the twelve: about 200 stocks in all. */
export const LARGE_EXTRA = 188;

/** A real-size invented set: the twelve above plus made-up companies, so a list has about 75 held and 40 watched. */
export function bulkCompanies(extra: number): Co[] {
  const out: Co[] = [];
  for (let i = 0; i < extra; i++) {
    const [word, sector] = LAST[(i * 7 + Math.floor(i / 20)) % LAST.length] as readonly [
      string,
      string,
    ];
    const name = `${FIRST[i % FIRST.length]} ${word}`;
    const verdict = VERDICTS[i % VERDICTS.length] as Co["verdict"];
    out.push({
      symbol: `${(FIRST[i % FIRST.length] as string).slice(0, 3).toUpperCase()}${word.slice(0, 1).toUpperCase()}${String.fromCharCode(65 + Math.floor(i / 20))}`,
      name:
        i >= 20
          ? `${name} ${["Ltd", "Co", "India", "Group", "Works"][Math.floor(i / 20) % 5]}`
          : name,
      sector,
      price: r2(80 + ((i * 137) % 2400) + (i % 7) * 0.35),
      drift: ((i % 9) - 4) * 0.0004,
      verdict,
      chance:
        verdict === "No view yet"
          ? null
          : r2((CHANCE[verdict]?.[0] ?? 0.5) + ((i * 11) % 10) / 100),
    });
  }
  return out;
}

/** Held, watched and the broker lists, by symbol. */
const HELD: { symbol: string; source: "kite" | "other"; qty: number; avg: number }[] = [
  { symbol: "ARTX", source: "kite", qty: 120, avg: 468.2 },
  { symbol: "BHCM", source: "kite", qty: 40, avg: 1190.5 },
  { symbol: "DHLG", source: "kite", qty: 300, avg: 251.75 },
  { symbol: "EKFD", source: "other", qty: 15, avg: 2890 },
  { symbol: "HIMO", source: "kite", qty: 25, avg: 2305.4 },
];
const WATCHED = ["CHPH", "FACH", "GGPW", "KRPL", "INST"];

/** Small datasets the seed also publishes as one part `all`. */
const SMALL_PARTS = new Set(["market"]);
/** Per-stock datasets the seed also publishes as `meta` plus slices (the layout the data Jobs write). */
const STOCK_PARTS = new Set(["universe", "facts"]);
const pad = (n: number) => String(n).padStart(2, "0");
const dayText = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** The newest weekday on or before this IST day. */
function lastTradingDay(day: string): string {
  let ms = Date.parse(`${day}T00:00:00Z`);
  while ([0, 6].includes(new Date(ms).getUTCDay())) ms -= 86400000;
  return dayText(ms);
}
function tradingDays(last: string, n: number): string[] {
  const out: string[] = [];
  let ms = Date.parse(`${last}T00:00:00Z`);
  while (out.length < n) {
    if (![0, 6].includes(new Date(ms).getUTCDay())) out.unshift(dayText(ms));
    ms -= 86400000;
  }
  return out;
}
/** A small repeatable wobble so prices are not a straight line. */
const wobble = (i: number, k: number) =>
  Math.sin(i * 0.37 + k) * 0.012 + Math.sin(i * 0.11 + k * 2) * 0.008;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function historyOf(c: Co, k: number, days: string[]) {
  // Walk backwards from today's price so the last close is exactly `price`.
  const closes: number[] = [];
  let p = c.price;
  for (let i = days.length - 1; i >= 0; i--) {
    closes[i] = r2(p);
    p = p / (1 + c.drift + wobble(i, k) * 0.5);
  }
  return days.map((date, i) => {
    const close = closes[i] as number;
    const prev = i > 0 ? (closes[i - 1] as number) : null;
    return {
      date,
      open: r2((prev ?? close) * (1 + wobble(i, k + 1) * 0.2)),
      high: r2(Math.max(close, prev ?? close) * 1.008),
      low: r2(Math.min(close, prev ?? close) * 0.992),
      close,
      prev_close: prev,
      volume: 80000 + Math.round(Math.abs(wobble(i, k + 3)) * 4_000_000),
    };
  });
}

export async function seedScreens(
  d1: D1,
  opts: { now?: () => Date; large?: boolean } = {},
): Promise<{ stocks: number }> {
  const now = (opts.now ?? (() => new Date()))();
  const today = istDay(now);
  const last = lastTradingDay(today);
  const prevDay = lastTradingDay(new Date(Date.parse(last) - 86400000).toISOString().slice(0, 10));
  const days = tradingDays(last, 320);
  const _at = `${last}T15:30:00+05:30`;
  const stamp = istText(now);
  const q = (sql: string, ...v: unknown[]) => d1.prepare(sql).bind(...v);
  const out: unknown[] = [];
  // `large`: about 75 held and 40 watched, to see a list at the size of a real portfolio.
  const cos = opts.large ? [...COMPANIES, ...bulkCompanies(LARGE_EXTRA)] : COMPANIES;
  const held = opts.large
    ? [
        ...HELD,
        ...cos.slice(12, 82).map((c, i) => ({
          symbol: c.symbol,
          source: (i % 4 === 3 ? "other" : "kite") as "kite" | "other",
          qty: 5 + ((i * 13) % 200),
          avg: r2(c.price * (0.8 + ((i * 7) % 40) / 100)),
        })),
      ]
    : HELD;
  const watched = opts.large ? [...WATCHED, ...cos.slice(60, 95).map((c) => c.symbol)] : WATCHED;

  // Replace every table this seed owns.
  for (const t of [
    "stock_history",
    "stock_series",
    "quote_cache",
    "calls",
    "holdings",
    "trades",
    "watchlist",
    "not_now",
    "money_budgets",
    "news_judged",
    "funds",
  ])
    out.push(q(`delete from ${t}`));
  for (const ds of ["universe", "facts", "market", "news_items", "funds"]) {
    out.push(q("delete from dataset_rows where dataset = ?", ds));
    out.push(q("delete from parts where dataset = ?", ds));
    out.push(q("delete from pointers where dataset = ?", ds));
  }
  out.push(q("delete from news_impact where id like 'demo-%'"));
  const point = (dataset: string, rows: unknown[], asOf: string) => {
    const run = `demo-${dataset}`;
    // Small datasets are also published as the one part `all` (the layout the data Jobs write; brief D4, D10).
    if (SMALL_PARTS.has(dataset))
      out.push(
        q(
          "insert into parts (dataset, run_id, part, body) values (?,?,?,?)",
          dataset,
          run,
          "all",
          JSON.stringify({ rows }),
        ),
      );
    if (STOCK_PARTS.has(dataset)) {
      const n = Math.max(1, Math.ceil(rows.length / 500));
      const slices: unknown[][] = Array.from({ length: n }, () => []);
      for (const r of rows) slices[crc32(String((r as { symbol: string }).symbol)) % n]?.push(r);
      out.push(
        q(
          "insert into parts (dataset, run_id, part, body) values (?,?,?,?)",
          dataset,
          run,
          "meta",
          JSON.stringify({ n, rows: rows.length, as_of: asOf }),
        ),
      );
      slices.forEach((rs, i) =>
        out.push(
          q(
            "insert into parts (dataset, run_id, part, body) values (?,?,?,?)",
            dataset,
            run,
            `s${String(i).padStart(4, "0")}`,
            JSON.stringify({ rows: rs }),
          ),
        ),
      );
    }
    rows.forEach((r, i) =>
      out.push(
        q(
          "insert into dataset_rows (dataset, run_id, seq, body) values (?,?,?,?)",
          dataset,
          run,
          i,
          JSON.stringify(r),
        ),
      ),
    );
    out.push(
      q(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,?,?,?,?,?,?)",
        dataset,
        run,
        null,
        `${asOf}T15:30:00+05:30`,
        stamp,
        rows.length,
        null,
        "{}",
      ),
    );
  };

  point(
    "universe",
    cos.map((c, i) => ({
      id: `NSE:${c.symbol}`,
      symbol: c.symbol,
      exchange: "NSE",
      segment: "NSE",
      name: c.name,
      isin: `DEMO${pad(i)}000000`,
      aliases: `${c.name.toLowerCase()}|${c.symbol.toLowerCase()}`,
      status: "listed",
    })),
    last,
  );

  const heldSymbols = new Set(held.map((h) => h.symbol));
  const watchedSymbols = new Set(watched);
  // The history dataset's parts (S1's layout): the last 50 days of closes per stock, `meta` plus slices of 100 stocks.
  const histRows: { symbol: string; exchange: string; c: (number | null)[]; p: number | null }[] =
    [];
  let histDates: string[] = [];
  const callRows: Record<string, unknown>[] = [];
  cos.forEach((c, k) => {
    const series = historyOf(c, k, days);
    const tail = series.slice(-50);
    if (!histDates.length) histDates = tail.map((h) => h.date);
    histRows.push({
      symbol: c.symbol,
      exchange: "NSE",
      c: histDates.map((d) => tail.find((h) => h.date === d)?.close ?? null),
      p: tail.at(-1)?.prev_close ?? null,
    });
    // Held and watched stocks also carry the long series as one blob (what the history Job's `series` subject stores),
    // ending five days before the newest day; the newer days come from stock_history.
    if (heldSymbols.has(c.symbol) || watchedSymbols.has(c.symbol)) {
      const cut = series.at(-6)?.date ?? "";
      out.push(
        q(
          "insert into stock_series (symbol, exchange, as_of, body) values (?,?,?,?)",
          c.symbol,
          "NSE",
          cut,
          JSON.stringify(
            series
              .filter((h) => h.date <= cut)
              .map((h) => [h.date, h.open, h.high, h.low, h.close, h.prev_close, h.volume]),
          ),
        ),
      );
    }
    for (const h of series)
      out.push(
        q(
          "insert into stock_history (symbol, exchange, date, open, high, low, close, prev_close, volume) values (?,?,?,?,?,?,?,?,?)",
          c.symbol,
          "NSE",
          h.date,
          h.open,
          h.high,
          h.low,
          h.close,
          h.prev_close,
          h.volume,
        ),
      );
    if (c.chance !== null) {
      const base = c.price;
      const row = {
        id: `NSE:${c.symbol}:${last}:63`,
        symbol: c.symbol,
        exchange: "NSE",
        made_on: last,
        verdict: c.verdict,
        chance: c.chance,
        horizon_days: 63,
        base_cases: 240,
        base_rate: 0.5,
        sell_line: 0.4,
        buy_line: 0.6,
        could_rise_to: r2(base * 1.12),
        would_buy_at: r2(base * 0.93),
        sell_at_once_at: r2(base * 0.88),
        limited: k % 5 === 4,
        sentences_json: JSON.stringify([
          {
            key: "why",
            en: `${c.name} has been ${c.drift >= 0 ? "rising" : "slipping"} against the market, and its profits are ${c.drift >= 0 ? "growing" : "shrinking"}.`,
            bn: "এই শেয়ারটি বাজারের তুলনায় নিজের চালে চলছে।",
          },
          {
            key: "risk",
            en: "A weak quarter or a fall in the whole market could change this.",
            bn: "একটি দুর্বল ত্রৈমাসিক ফল বা পুরো বাজারের পতন এটি বদলে দিতে পারে।",
          },
        ]),
        similar_n: 60 + k * 7,
        similar_beat: 30 + k * 3,
        model_version: "demo-1",
      };
      // The night's part carries the full call, a row for each horizon (63 and 126 trading days: the chart's forecast
      // range needs both); the table keeps the same rows (stored where shown). The 6-month levels are wider.
      const row126 = {
        ...row,
        id: `NSE:${c.symbol}:${last}:126`,
        horizon_days: 126,
        could_rise_to: r2(base * 1.2),
        would_buy_at: r2(base * 0.9),
        sell_at_once_at: r2(base * 0.82),
      };
      // A few stocks changed their call since the day before: the lists mark them (what the baseline shows).
      const before =
        k % 11 === 3
          ? {
              ...row,
              id: `NSE:${c.symbol}:${prevDay}:63`,
              made_on: prevDay,
              verdict: c.verdict === "Hold" ? "Watch" : "Hold",
              chance: r2(Math.max(0.06, c.chance - 0.1)),
            }
          : null;
      callRows.push(row, row126);
      for (const x of before ? [before, row, row126] : [row, row126])
        out.push(
          q(
            `insert into calls (id, symbol, exchange, made_on, verdict, chance, horizon_days, base_cases, base_rate, sell_line, buy_line, could_rise_to, would_buy_at, sell_at_once_at, limited, sentences_json, similar_n, similar_beat, model_version) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            x.id,
            x.symbol,
            x.exchange,
            x.made_on,
            x.verdict,
            x.chance,
            x.horizon_days,
            x.base_cases,
            x.base_rate,
            x.sell_line,
            x.buy_line,
            x.could_rise_to,
            x.would_buy_at,
            x.sell_at_once_at,
            x.limited ? 1 : 0,
            x.sentences_json,
            x.similar_n,
            x.similar_beat,
            x.model_version,
          ),
        );
    }
  });

  // The first three stocks have a live price now: a quote a few minutes old.
  for (const c of cos.slice(0, 3)) {
    out.push(
      q(
        "insert into quote_cache (symbol, price, prev_close, at, at_ms) values (?,?,?,?,?)",
        c.symbol,
        r2(c.price * 1.004),
        c.price,
        stamp,
        now.getTime(),
      ),
    );
  }

  point(
    "facts",
    cos.map((c, k) => ({
      id: `NSE:${c.symbol}`,
      symbol: c.symbol,
      exchange: "NSE",
      name: c.name,
      sector: c.sector,
      as_of: last,
      pe: 12 + k * 2.3,
      pe_sector: 18,
      pb: 1.2 + k * 0.3,
      dividend_yield_pct: 0.4 + (k % 4) * 0.5,
      market_cap_cr: 4000 + k * 3100,
      sales_growth_yoy_pct: -4 + k * 2.1,
      profit_growth_yoy_pct: -9 + k * 3.2,
      roe_pct: 8 + k * 1.4,
      roce_pct: 10 + k * 1.3,
      debt_to_equity: 0.1 + (k % 5) * 0.2,
      promoter_pct: 40 + k * 2.5,
      pledge_pct: k % 4 === 0 ? 6.5 : 0,
      sentences_json: JSON.stringify([
        {
          key: "pe",
          en: `It trades at ${(12 + k * 2.3).toFixed(1)} times its yearly profit; companies in ${c.sector} trade near 18 times.`,
          bn: "এর দাম বছরের মুনাফার কয়েক গুণ।",
        },
      ]),
      figures_json: JSON.stringify([
        { metric: "net_profit_cr", value: 120 + k * 40, period: "2026-09-30", source: "nse" },
      ]),
      similar_json: JSON.stringify(
        cos.filter((o) => o.sector === c.sector && o.symbol !== c.symbol).map((o) => o.symbol),
      ),
      not_available: "",
    })),
    last,
  );

  {
    const per = 100;
    const n = Math.max(1, Math.ceil(histRows.length / per));
    const slices: (typeof histRows)[] = Array.from({ length: n }, () => []);
    for (const r of histRows) slices[crc32(r.symbol) % n]?.push(r);
    const names = slices.map((_, i) => `s${String(i).padStart(4, "0")}`);
    out.push(q("delete from parts where dataset = 'history'"));
    out.push(q("delete from pointers where dataset = 'history'"));
    const put = (part: string, body: unknown) =>
      out.push(
        q(
          "insert into parts (dataset, run_id, part, body) values (?,?,?,?)",
          "history",
          "demo-history",
          part,
          JSON.stringify(body),
        ),
      );
    put("meta", { n, rows: histRows.length, as_of: last, parts: names });
    slices.forEach((rs, i) =>
      put(names[i] as string, {
        dates: histDates,
        rows: rs.sort((a, b) => a.symbol.localeCompare(b.symbol)),
      }),
    );
    out.push(
      q(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,?,?,?,?,?,?)",
        "history",
        "demo-history",
        null,
        `${last}T15:30:00+05:30`,
        stamp,
        histRows.length,
        null,
        "{}",
      ),
    );
  }

  {
    // The calls_runs dataset's parts (S1's layout): one full call row per stock for the night, `meta` plus slices.
    const n = Math.max(1, Math.ceil(callRows.length / 100));
    const slices: Record<string, unknown>[][] = Array.from({ length: n }, () => []);
    for (const r of callRows) slices[crc32(String(r.symbol)) % n]?.push(r);
    const names = slices.map((_, i) => `s${String(i).padStart(4, "0")}`);
    out.push(q("delete from parts where dataset = 'calls_runs'"));
    out.push(q("delete from pointers where dataset = 'calls_runs'"));
    const put = (part: string, body: unknown) =>
      out.push(
        q(
          "insert into parts (dataset, run_id, part, body) values (?,?,?,?)",
          "calls_runs",
          "demo-calls_runs",
          part,
          JSON.stringify(body),
        ),
      );
    put("meta", { n, rows: callRows.length, as_of: last, parts: names });
    slices.forEach((rs, i) => put(names[i] as string, { rows: rs }));
    out.push(
      q(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,?,?,?,?,?,?,?)",
        "calls_runs",
        "demo-calls_runs",
        null,
        `${last}T15:30:00+05:30`,
        stamp,
        callRows.length,
        null,
        "{}",
      ),
    );
  }

  point(
    "market",
    [
      {
        id: last,
        day: last,
        nifty_close: 24850.35,
        nifty_prev_close: 24751.2,
        nifty_trend_pct: 3.2,
        nifty_trend: "up",
        breadth_pct: 58,
        breadth_n: 480,
        median_pe: 21.4,
        value_band: "fair",
        sentences_json: JSON.stringify([
          {
            key: "trend",
            en: "The market is a little above its 10-month average: a calm, rising stretch.",
            bn: "বাজার গড়ের একটু উপরে: শান্ত, ঊর্ধ্বমুখী সময়।",
          },
        ]),
      },
    ],
    last,
  );

  const items = [
    {
      id: "demo-n1",
      title: "Chandra Pharma wins approval to sell a new tablet abroad",
      source: "Demo Wire",
      weight: 2,
      symbol: "CHPH",
      direction: "good",
    },
    {
      id: "demo-n2",
      title: "Aranya Textiles reports a fall in orders for the quarter",
      source: "Demo Filing",
      weight: 3,
      symbol: "ARTX",
      direction: "bad",
    },
    {
      id: "demo-n3",
      title: "Cement prices expected to stay firm after the monsoon",
      source: "Demo Blog",
      weight: 1,
      symbol: "BHCM",
      direction: null,
    },
  ] as {
    id: string;
    title: string;
    source: string;
    weight: number;
    symbol: string;
    direction: "good" | "bad" | null;
  }[];
  // `large`: a news feed of about a day and a half for the held and watched stocks (invented headlines).
  if (opts.large) {
    const HEADS: [string, "good" | "bad" | null][] = [
      ["reports a rise in profit for the quarter", "good"],
      ["reports a fall in orders for the quarter", "bad"],
      ["announces a new plant to open next year", "good"],
      ["faces a delay in a large order", "bad"],
      ["says costs stay firm this season", null],
      ["names a new head of sales", null],
    ];
    const pool = [...held.map((h) => h.symbol), ...watched];
    for (let n = 0; n < 24; n++) {
      const sym = pool[(n * 7) % pool.length] as string;
      const co = cos.find((c) => c.symbol === sym) as Co;
      const [text, direction] = HEADS[n % HEADS.length] as [string, "good" | "bad" | null];
      items.push({
        id: `demo-g${n}`,
        title: `${co.name} ${text}`,
        source: ["Demo Wire", "Demo Filing", "Demo Blog"][n % 3] as string,
        weight: 1 + (n % 3),
        symbol: sym,
        direction,
      });
    }
  }

  point(
    "news_items",
    items.map((n) => ({
      id: n.id,
      link: `https://example.invalid/news/${n.id}`,
      title: n.title,
      source: n.source,
      published_at: `${last}T09:30:00+05:30`,
      source_count: 1 + n.weight,
      weight: n.weight,
    })),
    last,
  );
  for (const n of items)
    out.push(
      q(
        "insert or ignore into news_impact (id, item_id, symbol, exchange, relation, direction, size, sector_only, why_en, why_bn, weight, judged_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
        `demo-${n.id}:${n.symbol}`,
        n.id,
        n.symbol,
        "NSE",
        n.direction ? "self" : "sector",
        n.direction,
        "medium",
        n.direction ? 0 : 1,
        n.direction ? "This is news about the company itself." : "",
        n.direction ? "এটি কোম্পানির নিজের খবর।" : "",
        n.weight,
        stamp,
      ),
    );

  const funds = madeUpFunds(last);
  point("funds", funds, last);
  for (const f of funds) {
    const cols = Object.keys(f);
    out.push(
      q(
        `insert into funds (${cols.join(",")}) values (${cols.map(() => "?").join(",")})`,
        ...cols.map((c) => (f as Record<string, unknown>)[c] ?? null),
      ),
    );
  }
  for (const h of HELD_FUNDS) {
    const f = funds[h.index] as (typeof funds)[number];
    out.push(
      q(
        "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values (?,?,?,?,?,?,?,?)",
        "demo",
        "coin",
        `${last}T15:45:00+05:30`,
        "mf",
        f.id,
        null,
        h.units,
        h.avg,
      ),
    );
  }

  const snap = `${last}T15:45:00+05:30`;
  for (const h of held)
    out.push(
      q(
        "insert into holdings (account, source, snapshot_at, kind, symbol, isin, quantity, avg_price) values (?,?,?,?,?,?,?,?)",
        "demo",
        h.source,
        snap,
        "stock",
        h.symbol,
        null,
        h.qty,
        h.avg,
      ),
    );
  watched.forEach((s, i) =>
    out.push(
      q(
        "insert into watchlist (id, kind, name, added_at) values (?,?,?,?)",
        s,
        "stock",
        null,
        `${days[Math.max(0, days.length - 60 + i)]}T10:00:00+05:30`,
      ),
    ),
  );
  out.push(
    q(
      "insert into money_budgets (month, amount_inr, updated_at) values (?,?,?)",
      last.slice(0, 7),
      50000,
      stamp,
    ),
  );

  for (let i = 0; i < out.length; i += 200) await d1.batch(out.slice(i, i + 200) as never[]);
  return { stocks: cos.length };
}

// Invented rows so every release screen has something to show on a preview and on a laptop: a dozen made-up
// companies with a year of made-up prices, calls, facts, news, a small watchlist and made-up holdings. Nothing in
// here is real: the names, prices, quantities and codes are all invented, and the codes are not ISINs.
// Run after `seedPreview`; running it again replaces its own rows. `now` is the clock (the seed is the same each day).

import type { StockListRow } from "@stockpilot/contract";
import { istDay, istText } from "../../src/app";
import { marketWrite, marksWrite, type SeedNews, seedStories, stockSections } from "./detail";
import { HELD_FUNDS, madeUpFunds } from "./funds";
import { companyRow, ideasWrite, listWrites } from "./lists";
import { type ShardStock, shardWrites } from "./shards";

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

const pad = (n: number) => String(n).padStart(2, "0");
/** A made-up company code in the shape of a company's share code (built at run time, so no code-shaped text sits in the repo). */
const demoIsin = (k: number) => ["IN", "E", "DM", pad(k).padStart(3, "0"), "0000"].join("");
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
  const days = tradingDays(last, 320);
  const stamp = istText(now);
  const q = (sql: string, ...v: unknown[]) => d1.prepare(sql).bind(...v);
  const out: unknown[] = [];
  // `large`: about 75 held and 40 watched, to see a list at the size of a real portfolio.
  const cos = opts.large ? [...COMPANIES, ...bulkCompanies(LARGE_EXTRA)] : COMPANIES;
  // A watched stock with a name as long as the longest real ones, so a list row is seen with it (it also has a model read and every meta field).
  if (opts.large && cos[61])
    cos[61] = {
      ...cos[61],
      name: "Nimbus Integrated Telecom Infrastructure and Allied Services Holdings Limited",
    };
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
    "holdings",
    "trades",
    "watchlist",
    "not_now",
    "money_budgets",
    "news_judged",
    "fidelity_holdings",
    "fidelity_lots",
  ])
    out.push(q(`delete from ${t}`));
  out.push(q("delete from news_impact where id like 'demo-%'"));
  const shardStocks: ShardStock[] = [];
  const listRows: StockListRow[] = [];
  const hists: ReturnType<typeof historyOf>[] = [];
  cos.forEach((c, k) => {
    const hist = historyOf(c, k, days);
    hists.push(hist);
    const tail = hist.slice(-2);
    listRows.push(
      companyRow(
        {
          symbol: c.symbol,
          name: c.name,
          isin: demoIsin(k),
          sector: c.sector,
          price: tail.at(-1)?.close ?? c.price,
          prev_close: tail.at(-1)?.prev_close ?? null,
          verdict: c.verdict,
          chance: c.chance,
          closes: hist.slice(-30).map((d) => d.close),
        },
        k,
        last,
      ),
    );
    shardStocks.push({
      symbol: c.symbol,
      name: c.name,
      isin: demoIsin(k),
      close: tail.at(-1)?.close ?? c.price,
      prev_close: tail.at(-1)?.prev_close ?? null,
      call:
        c.chance === null
          ? null
          : {
              verdict: c.verdict,
              chance: c.chance,
              could_rise_to: r2(c.price * 1.12),
              sell_at_once_at: r2(c.price * 0.88),
            },
    });
  });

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
  ] as SeedNews[];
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

  // One made-up holding outside India (an invented company, made-up figures) with two lots, so Holdings and Money show one.
  out.push(
    q(
      "insert into fidelity_holdings (as_of, symbol, isin, quantity, cost_basis_inr, value_inr, price_usd) values (?,?,?,?,?,?,?)",
      last,
      "ZZUSX",
      "ZZ0000000001",
      10,
      50000,
      70000,
      84,
    ),
    q(
      "insert into fidelity_lots (as_of, symbol, isin, acquired_on, quantity, cost_basis_inr, cost_per_share_inr, value_inr, gain_inr, sale_available, grant_date, term) values (?,?,?,?,?,?,?,?,?,?,?,?)",
      last,
      "ZZUSX",
      "ZZ0000000001",
      days[Math.max(0, days.length - 300)],
      4,
      20000,
      5000,
      28000,
      8000,
      null,
      null,
      "long",
    ),
    q(
      "insert into fidelity_lots (as_of, symbol, isin, acquired_on, quantity, cost_basis_inr, cost_per_share_inr, value_inr, gain_inr, sale_available, grant_date, term) values (?,?,?,?,?,?,?,?,?,?,?,?)",
      last,
      "ZZUSX",
      "ZZ0000000001",
      days[Math.max(0, days.length - 100)],
      6,
      30000,
      5000,
      42000,
      12000,
      null,
      null,
      "short",
    ),
  );

  // Every pane section of the seed's companies, and the market screen with the same news.
  const detailCos = cos.map((c, k) => ({ ...c, isin: demoIsin(k) }));
  const stories = seedStories(items, detailCos, last);
  shardStocks.forEach((s, k) => {
    s.sections = stockSections(
      detailCos[k] as (typeof detailCos)[number],
      k,
      hists[k] ?? [],
      last,
      stories,
    );
  });
  const market = marketWrite(
    stories,
    shardStocks.map((s, k) => ({
      ...(detailCos[k] as (typeof detailCos)[number]),
      close: s.close,
      prev: s.prev_close,
    })),
    days,
    last,
  );

  // The stocks' shard screens of one demo run, in the screen store's D1 fallback table.
  out.push(q("delete from screen_store"));
  for (const [key, body] of [
    ...shardWrites(shardStocks, last),
    ...listWrites(listRows, last),
    ideasWrite(listRows.slice(100), last),
    market,
    marksWrite(detailCos, last),
  ])
    out.push(
      q(
        "insert into screen_store (key, body) values (?, ?) on conflict(key) do update set body = excluded.body",
        key,
        body,
      ),
    );

  for (let i = 0; i < out.length; i += 200) await d1.batch(out.slice(i, i + 200) as never[]);
  return { stocks: cos.length };
}

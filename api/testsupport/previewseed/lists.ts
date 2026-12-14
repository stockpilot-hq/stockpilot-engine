// The invented `today` and `watchlist` screens of the demo run, at the size of a real day: every stock the price day priced (about 5,900) in
// one list, and a few hundred filings. Built from the demo companies and padded with invented stocks, so a screen test or a laptop sees what
// a list costs at scale. Invented names only; the codes are not ISINs.
import { type EventRow, type StockListRow, screenKey } from "@stockpilot/contract";
import { DEMO_RUN } from "./shards";

/** About what a real price day lists. */
export const FULL_LIST = 5900;

/** A short made-up symbol that cannot be a real one: `ZZ` plus a base-26 counter. */
export function listSymbol(i: number): string {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `ZZ${s.padStart(3, "A")}`;
}

/** The name of an invented stock, in the shard screens and the list alike. */
export const inventedName = (symbol: string) => `Invented Company ${symbol}`;

const r2 = (x: number) => Math.round(x * 100) / 100;

/** A row for a stock nobody tracks: the cheapest a list row gets, as most of the 5,900 are (a call on every fourth). */
export function inventedRow(i: number, day: string, isin: string): StockListRow {
  const symbol = listSymbol(i);
  const price = 100 + (i % 900);
  const called = i % 4 === 0;
  return {
    symbol,
    isin,
    name: inventedName(symbol),
    sector: ["Metals", "Autos", "Banks", "Pharma", "Power", "Retail"][i % 6] as string,
    price,
    prev_close: price - 1,
    price_on: day,
    delivery_pct: 20 + (i % 55),
    spark: Array.from({ length: 30 }, (_, d) => r2(price * (1 + Math.sin(d / 4 + i) * 0.03))),
    rank: i % 3 === 0 ? 1 + (i % 2000) : null,
    verdict: called ? (["Hold", "Watch", "Weak", "Buy"][i % 4] as "Hold") : null,
    chance: called ? r2(0.3 + (i % 40) / 100) : null,
    stop_at: called ? r2(price * 0.88) : null,
    up_at: called ? r2(price * 1.08) : null,
    down_at: called ? r2(price * 0.92) : null,
    call_on: called ? day : null,
    change: null,
    model_view:
      i % 5 === 0 ? { on: day, call: "watch", chance_pct: 40 + (i % 30), two_views: false } : null,
  };
}

/** What the seed knows of one of its own companies (the held and watched ones). */
export type SeededCompany = {
  symbol: string;
  name: string;
  isin: string;
  sector: string;
  price: number;
  prev_close: number | null;
  verdict: string;
  chance: number | null;
  /** The last 30 closes, oldest first. */
  closes: number[];
};

/** A row for a company the seed lets a person hold or watch: every field a list row can carry, so a list is seen at its fullest (a model read on
 * most, two views on some, a change since the last call on some, a delivery share, a rank). */
export function companyRow(c: SeededCompany, k: number, day: string): StockListRow {
  const called = c.chance !== null && c.verdict !== "No view yet";
  return {
    symbol: c.symbol,
    isin: c.isin,
    name: c.name,
    sector: c.sector,
    price: c.price,
    prev_close: c.prev_close,
    price_on: day,
    delivery_pct: 28 + ((k * 7) % 45),
    spark: c.closes,
    rank: k % 2 === 0 ? 1 + k : null,
    verdict: called ? ((c.verdict === "Trim" ? "Weak" : c.verdict) as "Hold") : null, // a list's word is the call's; Trim is a portfolio rule's
    chance: called ? c.chance : null,
    stop_at: called ? r2(c.price * 0.88) : null,
    up_at: called ? r2(c.price * 1.08) : null,
    down_at: called ? r2(c.price * 0.92) : null,
    call_on: called ? day : null,
    change:
      called && k % 5 === 0
        ? { since: day, from_verdict: "Watch", from_chance: r2((c.chance ?? 0.5) - 0.12) }
        : null,
    model_view:
      k % 3 === 2
        ? null
        : {
            on: day,
            call: (["buy", "watch", "avoid"] as const)[k % 3] as "buy",
            chance_pct: 35 + ((k * 3) % 50),
            two_views: k % 4 === 0,
          },
  };
}

/** The Ideas screen of the demo run: the first `rows` as candidates, best first (their names as the list gives them). */
export function ideasWrite(rows: readonly StockListRow[], day: string): [string, string] {
  const top = rows.slice(0, 40).map((s, i) => ({
    symbol: s.symbol,
    isin: s.isin,
    name: s.name,
    sector: s.sector ?? "Metals",
    close: s.price,
    day: r2(((i % 9) - 4) * 0.6),
    m6: 12 + i,
    m12: 20 + i,
    gap: 3 + i,
    shadow: i + 1,
    why: {
      key: "momentum",
      en: "Its price has climbed steadily for six months and is still near its high.",
      bn: "গত ছয় মাসে এর দাম ধীরে ধীরে বেড়েছে এবং এখনও উচ্চতার কাছেই আছে।",
    },
  }));
  return [
    screenKey(DEMO_RUN, "ideas"),
    envelope("ideas", day, {
      ranking: {
        as_of: day,
        universe: FULL_LIST,
        ranked: 2400,
        families: [],
        sector_strength: { dates: [], series: [] },
        top,
      },
    }),
  ];
}

/** The filings of the last days, most of them for stocks nobody tracks. */
export function inventedEvents(
  rows: readonly StockListRow[],
  count: number,
  day: string,
): EventRow[] {
  return Array.from({ length: count }, (_, n) => {
    const s = rows[(n * 17) % rows.length] as StockListRow;
    return {
      id: `demo-e${n}`,
      isin: s.isin,
      source: n % 2 ? "bse" : "nse",
      kind: n % 3 ? "board_meeting" : "results",
      headline: `${s.name} informs the exchange about an update on the board meeting held on the day`,
      summary: `${s.name} told the exchange that its board met, took up the items on its agenda and approved the matters put before it, as set out in the filing.`,
      url: `https://example.invalid/filing/${n}.pdf`,
      disclosed_at: `${day}T${String(9 + (n % 8)).padStart(2, "0")}:15:00+05:30`,
    } as EventRow;
  });
}

const envelope = (key: string, day: string, sections: object) =>
  JSON.stringify({
    key,
    as_of: day,
    built_at: `${day}T20:00:00+05:30`,
    hash: "0".repeat(8),
    body: { version: 1, sections },
  });

/** The store writes of the two list screens at the demo run (the run pointer is the shard seed's). */
export function listWrites(
  rows: readonly StockListRow[],
  day: string,
  events: readonly EventRow[] = [],
): [key: string, body: string][] {
  const stocks = { as_of: day, stocks: rows };
  return [
    [
      screenKey(DEMO_RUN, "today"),
      envelope("today", day, {
        stocks,
        events: { as_of: day, since: null, missing_sources: [], events },
      }),
    ],
    [screenKey(DEMO_RUN, "watchlist"), envelope("watchlist", day, { stocks })],
  ];
}

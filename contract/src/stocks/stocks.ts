import { z } from "zod";
import { IsoDate, IstTime } from "../core/time";

/** The stock pages' data shapes (v3 STOCKDATA). Public market data only. */

export const EXCHANGES = ["NSE", "BSE"] as const;
export const SEGMENTS = ["NSE", "NSE_SME", "BSE", "BSE_SME"] as const;

/** One row of the `universe` dataset: a listed (or once-listed) stock. Delisted and renamed stocks stay. */
export const UniverseRow = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  exchange: z.enum(EXCHANGES),
  segment: z.enum(SEGMENTS),
  name: z.string().min(1),
  isin: z.string(),
  /** Lower-case search words joined by `|`. */
  aliases: z.string(),
  status: z.enum(["listed", "delisted"]),
});
export type UniverseRow = z.infer<typeof UniverseRow>;

/** One day's prices for one stock, as the exchange printed them. */
export const CloseRow = z.object({
  date: IsoDate,
  open: z.number().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  close: z.number(),
  prev_close: z.number().nullable(),
  volume: z.number().nullable(),
});
export type CloseRow = z.infer<typeof CloseRow>;

/** What a Job posts to `POST /api/stocks/history`: days for one stock. */
export const HistoryPost = z.object({
  symbol: z.string().min(1),
  exchange: z.enum(EXCHANGES),
  rows: z.array(CloseRow).max(5000),
});
export type HistoryPost = z.infer<typeof HistoryPost>;

/** A price move this big in one day (40%) must be explained by a corporate action, or the series is held back. */
export const MOVE_LIMIT = 0.4;
/** Share of stocks that may be held back for an unexplained move before the run fails. */
export const HELD_BACK_LIMIT = 0.02;

/** The first day whose close is more than `limit` away from the day before, ignoring `explained` dates. */
export function unexplainedMove(
  rows: { date: string; close: number }[],
  explained: ReadonlySet<string> = new Set(),
  limit = MOVE_LIMIT,
): { date: string; from: number; to: number } | null {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (!a || !b || a.close <= 0 || explained.has(b.date)) continue;
    if (Math.abs(b.close / a.close - 1) > limit)
      return { date: b.date, from: a.close, to: b.close };
  }
  return null;
}

export const SearchHit = z.object({
  symbol: z.string(),
  exchange: z.enum(EXCHANGES),
  segment: z.enum(SEGMENTS),
  name: z.string(),
  status: z.enum(["listed", "delisted"]),
});
export const SearchResponse = z.object({ hits: z.array(SearchHit) });
export type SearchResponse = z.infer<typeof SearchResponse>;

/** How old a cached quote may be and still be shown, and the cut-off for "market hours". */
export const QUOTE_MAX_AGE_SECONDS = 600;

export const Quote = z.object({
  symbol: z.string(),
  price: z.number(),
  prev_close: z.number().nullable(),
  at: IstTime,
  /** Seconds since `at`, so the screen can show the age. */
  age_seconds: z.number().int().min(0),
});
export type Quote = z.infer<typeof Quote>;
export const QuotesResponse = z.object({
  quotes: z.array(Quote),
  /** Symbols asked for that have no quote within the age limit. */
  stale: z.array(z.string()),
  max_age_seconds: z.number().int(),
});

/** What a list row needs to name a stock and price it: the name from the universe, and the newest price we hold
 * (a live quote if one is fresh, else the last close) with its day. Each is null when we hold nothing. */
export const StockInfo = z.object({
  name: z.string().nullable(),
  /** The company's sector from its facts row; null when we hold none. */
  sector: z.string().nullable(),
  /** The last closes, oldest first (about a month), for the row's small chart; empty when we hold none. */
  spark: z.array(z.number()),
  price: z.number().nullable(),
  prev_close: z.number().nullable(),
  price_on: IsoDate.nullable(),
});
export type StockInfo = z.infer<typeof StockInfo>;
export const StockInfoResponse = z.object({
  stocks: z.array(StockInfo.extend({ symbol: z.string() })),
});
export type StockInfoResponse = z.infer<typeof StockInfoResponse>;

/** A Job's life, as the page shows it. */
export const LoadJob = z.object({
  state: z.enum(["queued", "running", "done", "failed"]),
  key: z.string(),
  error: z.string().nullable(),
});
export const StockResponse = z.object({
  symbol: z.string(),
  known: z.boolean(),
  entry: SearchHit.extend({ isin: z.string() }).nullable(),
  last: CloseRow.nullable(),
  /** Days of history held, first and last day. */
  history: z.object({
    days: z.number().int(),
    first: IsoDate.nullable(),
    last: IsoDate.nullable(),
  }),
  quote: Quote.nullable(),
  /** A load Job in flight or just finished, if any. */
  load: LoadJob.nullable(),
});
export type StockResponse = z.infer<typeof StockResponse>;
export const HistoryResponse = z.object({ symbol: z.string(), rows: z.array(CloseRow) });

/** The chart file of one stock: split- and bonus-adjusted prices (no cliff on the ex-date; the latest candle is the real
 * price), volume as traded, and the 2- and 10-month averages of the adjusted close. Columns, oldest first, one row a day. */
export const CHART_MA_DAYS = { ma2: 42, ma10: 210 } as const;
export const ChartResponse = z.object({
  symbol: z.string(),
  d: z.array(IsoDate),
  o: z.array(z.number().nullable()),
  h: z.array(z.number().nullable()),
  l: z.array(z.number().nullable()),
  c: z.array(z.number()),
  v: z.array(z.number().nullable()),
  ma2: z.array(z.number().nullable()),
  ma10: z.array(z.number().nullable()),
});
export type ChartResponse = z.infer<typeof ChartResponse>;

/** The stock routes. The web client and the Python Jobs read this table. */
export const stockRoutes = {
  stock_search: {
    method: "GET",
    path: "/api/stocks/search?q=",
    auth: "person",
    response: SearchResponse,
  },
  stock_info: {
    method: "GET",
    path: "/api/stocks/info?symbols=",
    auth: "person",
    response: StockInfoResponse,
  },
  stock_get: {
    method: "GET",
    path: "/api/stocks/:symbol",
    auth: "person",
    response: StockResponse,
  },
  stock_history: {
    method: "GET",
    path: "/api/stocks/:symbol/history?from=",
    auth: "person",
    response: HistoryResponse,
  },
  stock_chart: {
    method: "GET",
    path: "/api/stocks/:symbol/chart",
    auth: "person",
    response: ChartResponse,
  },
  stock_load: {
    method: "POST",
    path: "/api/stocks/:symbol/load",
    auth: "person",
    response: LoadJob,
  },
  stock_quotes: {
    method: "GET",
    path: "/api/quotes?symbols=",
    auth: "person",
    response: QuotesResponse,
  },
  stock_history_post: {
    method: "POST",
    path: "/api/stocks/history",
    auth: "ingest",
    request: HistoryPost,
  },
  stock_universe: {
    method: "GET",
    path: "/api/stocks/universe",
    auth: "ingest",
    response: z.object({ rows: z.array(UniverseRow) }),
  },
} as const;

export function universeRowCheck(r: Record<string, unknown>): string | null {
  return typeof r.symbol === "string" &&
    r.symbol.trim() &&
    typeof r.name === "string" &&
    r.name.trim()
    ? null
    : "symbol and name are required";
}
export type LoadJob = z.infer<typeof LoadJob>;

/** One row a day for the `history` dataset: what the daily run did. The prices themselves go to `POST /api/stocks/history`. */
export const HistoryRun = z.object({
  id: z.string().min(1),
  day: IsoDate,
  stocks: z.number().int().min(0),
  held_back: z.number().int().min(0),
});
export type HistoryRun = z.infer<typeof HistoryRun>;

/** One row a day for the `mechanical` dataset: the nightly forecast file the Job put on the release (the file itself is not stored here). */
export const MechanicalRun = z.object({
  id: z.string().min(1),
  day: IsoDate,
  stocks: z.number().int().min(0),
  coverage: z.number().min(0).max(1),
});
export type MechanicalRun = z.infer<typeof MechanicalRun>;

/** One line of the published stock list (the file the browser searches). A slim `universe` row: no ISIN, no id. */
export const StockListRow = z.object({
  symbol: z.string().min(1),
  name: z.string().min(1),
  exchange: z.enum(EXCHANGES),
  segment: z.enum(SEGMENTS),
  /** Lower-case search words joined by `|`. */
  aliases: z.string(),
  status: z.enum(["listed", "delisted"]),
});
export type StockListRow = z.infer<typeof StockListRow>;

/** The stock list file's body: the run it came from and its rows, in symbol order. */
export const StockListFile = z.object({
  run_id: z.string().min(1),
  as_of: z.string(),
  rows: z.array(StockListRow),
});
export type StockListFile = z.infer<typeof StockListFile>;

/** The most rows the stock list holds, and the fewest NSE main-board stocks a good one has. */
export const STOCKLIST_NSE_MIN = 1500;

/**
 * Search by symbol or name: exact symbol first, then an exact alias, symbol prefix, alias prefix, then a name
 * containing the text; delisted stocks last, BSE just after NSE. Pure over the rows: the Worker's old search
 * endpoint and the browser's search over the published file both run this one function.
 */
export function searchStocks<
  T extends Pick<StockListRow, "symbol" | "name" | "aliases" | "exchange" | "status">,
>(rows: readonly T[], q: string, limit = 20): T[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const score = (u: T) => {
    const sym = u.symbol.toLowerCase();
    const aliases = u.aliases.split("|");
    let s: number | null = null;
    if (sym === needle) s = 0;
    else if (aliases.includes(needle)) s = 1;
    else if (sym.startsWith(needle)) s = 2;
    else if (aliases.some((a) => a.startsWith(needle))) s = 3;
    else if (u.name.toLowerCase().includes(needle)) s = 4;
    return s === null
      ? null
      : s + (u.status === "delisted" ? 10 : 0) + (u.exchange === "BSE" ? 0.5 : 0);
  };
  return rows
    .map((u) => ({ u, s: score(u) }))
    .filter((x): x is { u: T; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.u.symbol.localeCompare(b.u.symbol))
    .slice(0, limit)
    .map((x) => x.u);
}

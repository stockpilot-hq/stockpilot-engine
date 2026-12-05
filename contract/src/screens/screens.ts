import { z } from "zod";
import { AnalyseResponse } from "../analyse/analyse";
import { IsoDate, IstTime } from "../core/time";
import { WatchlistResponse } from "../lists/lists";
import {
  EventsPayload,
  IdeasPayload,
  MarketPayload,
  PayloadEnvelope,
  StockCall,
  StockChart,
  StockHead,
  StockNews,
  StockRank,
  StockResults,
} from "../payload/payload";
import { HoldingsResponse, OverviewResponse, TradesResponse } from "../portfolio/portfolio";
import { StockInfoResponse } from "../stocks/stocks";
import { TodayResponse } from "../today/today";

/** One market index (the broad ones Market and news shows at the top). A figure the source did not give is null. */
export const IndexRow = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  close: z.number().nullable(),
  change_pct: z.number().nullable(),
});
export const IndicesResponse = z.object({
  /** When the figures were taken (IST text); null while nothing has been loaded. */
  as_of: IstTime.nullable(),
  indices: z.array(IndexRow),
});
export type IndicesResponse = z.infer<typeof IndicesResponse>;

/** The one read each live screen's pane makes. `:name` in a path is filled by `routePath`. A pane reads
 * through `<Pane route=...>` (web/src/panekit), which checks the answer against `response`. */
export const screenRoutes = {
  today: { path: "/api/today", response: TodayResponse },
  holdings: { path: "/api/portfolio/holdings", response: HoldingsResponse },
  overview: { path: "/api/portfolio/overview", response: OverviewResponse },
  stockTrades: { path: "/api/portfolio/trades", response: TradesResponse },
  watchlist: { path: "/api/watchlist", response: WatchlistResponse },
  stockInfo: { path: "/api/stocks/info", response: StockInfoResponse },
  /** The stock pane's Analyse section: the newest stored answer and today's run (the Analyse Job, started by its button). */
  stockAnalyse: { path: "/api/analyse/:symbol", response: AnalyseResponse },
  indices: { path: "/api/market/indices", response: IndicesResponse },
  /** Today's Events section: company filings of the last three days (#337). */
  eventsPayload: { path: "/api/payload/events", response: EventsPayload },
  /** Ideas: the momentum ranking, its list and screener table (#379). */
  ideasPayload: { path: "/api/payload/ideas", response: IdeasPayload },
} as const;
export type ScreenRouteId = keyof typeof screenRoutes;
export type ScreenRoute = { path: string; response: z.ZodType };

export function routePath(route: Pick<ScreenRoute, "path">, params: Record<string, string> = {}) {
  return route.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(params[k] ?? ""));
}

/** The screens a run holds (ADR 0020), each with the shape a client checks it against. A screen is stored at `screenPath(run, name)`;
 *  the run it belongs to is named by the run pointer. `readScreen(name, run?)` (web/src/panekit) is the one typed read. */
export const SCREENS = { market: MarketPayload } as const satisfies Record<string, z.ZodType>;
export type ScreenName = keyof typeof SCREENS;
/** Every screen a client can read: the named ones and the stock shards. */
export type AnyScreenName = ScreenName | StockScreenName;
export type ScreenOf<N extends AnyScreenName> = N extends ScreenName
  ? z.infer<(typeof SCREENS)[N]>
  : StockShardScreen;
/** What a screen is checked against. */
export const screenShape = (name: AnyScreenName): z.ZodType =>
  name.startsWith("stock-") ? StockShardScreen : SCREENS[name as ScreenName];

/** How many bundles the stocks are hash-sharded into (spec #394; the production measurement may change it). The Job's
 *  `STOCK_SHARDS` (py/stockpilot/platform/publish.py) is the same number. */
export const STOCK_SHARDS = 32;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (text: string) => {
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(text))
    c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** The shard a stock's screen lives in: crc32 of its upper-case symbol, modulo the shard count (as Python's `zlib.crc32`). */
export const stockShard = (symbol: string) => crc32(symbol.toUpperCase()) % STOCK_SHARDS;
/** The screen holding a stock: `stock-07`. */
export const stockScreenName = (symbol: string) =>
  `stock-${String(stockShard(symbol)).padStart(2, "0")}` as StockScreenName;
export type StockScreenName = `stock-${string}`;

/** One call as the stock pane reads it from the history: the newest days' calls of the stock, NSE first, every horizon. */
export const CallLine = z.object({
  made_on: IsoDate,
  exchange: z.string().min(1),
  horizon_days: z.number().int().min(0),
  verdict: z.string(),
  chance: z.number().nullable(),
  could_rise_to: z.number().nullable(),
  sell_at_once_at: z.number().nullable(),
});
export type CallLine = z.infer<typeof CallLine>;

/** Everything the stock pane shows of one stock, from one shard: each section as its Job built it (absent while the stock has
 *  none) and the recent calls. Owner data (holding) never enters it. */
export const StockEntry = z.object({
  head: StockHead.optional(),
  chart: StockChart.optional(),
  call: StockCall.optional(),
  rank: StockRank.optional(),
  news: StockNews.optional(),
  results: StockResults.optional(),
  calls: z.array(CallLine),
});
export type StockEntry = z.infer<typeof StockEntry>;

/** The screen `stock-NN`: the envelope with the shard's stocks by symbol. */
export const StockShardScreen = PayloadEnvelope.omit({
  key: true,
  built_at: true,
  body: true,
}).extend({
  key: z.string().regex(/^stock-\d\d$/),
  body: z.object({ version: z.literal(1), stocks: z.record(z.string(), StockEntry) }),
});
export type StockShardScreen = z.infer<typeof StockShardScreen>;

export const RunPointer = z.object({ run: z.string().min(1) });
export type RunPointer = z.infer<typeof RunPointer>;
export const RUN_POINTER_PATH = "/api/pointer/run";
export const screenPath = (run: string, name: AnyScreenName) =>
  `/api/screen/${encodeURIComponent(run)}/${name}`;

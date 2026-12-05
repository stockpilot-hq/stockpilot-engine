import { z } from "zod";
import { AnalyseResponse } from "../analyse/analyse";
import { IsoDate, IstTime } from "../core/time";
import {
  IdeasPayload,
  MarketPayload,
  PayloadEnvelope,
  StockCall,
  StockChart,
  StockHead,
  StockNews,
  StockRank,
  StockResults,
  TodayScreen,
  WatchlistScreen,
} from "../payload/payload";
import { HoldingsResponse, OverviewResponse, TradesResponse } from "../portfolio/portfolio";
import { StockInfoResponse } from "../stocks/stocks";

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
  holdings: { path: "/api/portfolio/holdings", response: HoldingsResponse },
  overview: { path: "/api/portfolio/overview", response: OverviewResponse },
  stockTrades: { path: "/api/portfolio/trades", response: TradesResponse },
  stockInfo: { path: "/api/stocks/info", response: StockInfoResponse },
  /** The stock pane's Analyse section: the newest stored answer and today's run (the Analyse Job, started by its button). */
  stockAnalyse: { path: "/api/analyse/:symbol", response: AnalyseResponse },
  indices: { path: "/api/market/indices", response: IndicesResponse },
} as const;
export type ScreenRouteId = keyof typeof screenRoutes;
export type ScreenRoute = { path: string; response: z.ZodType };

export function routePath(route: Pick<ScreenRoute, "path">, params: Record<string, string> = {}) {
  return route.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(params[k] ?? ""));
}

/** The screens a run holds (ADR 0020), each with the shape a client checks it against. A screen is stored at `screenPath(run, name)`;
 *  the run it belongs to is named by the run pointer. `readScreen(name, run?)` (web/src/panekit) is the one typed read. */
export const SCREENS = {
  today: TodayScreen,
  watchlist: WatchlistScreen,
  ideas: IdeasPayload,
  market: MarketPayload,
} as const satisfies Record<string, z.ZodType>;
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

/** An overlay (ADR 0023) is one bundle at its own pointer, `pointer:overlay:<name>`, read at `overlayPath(name)`. The Jobs'
 *  `overlay_key` and `analyse_overlay_name` (py/stockpilot/platform/publish.py) make the same names. */
export const overlayPath = (name: string) => `/api/pointer/overlay/${encodeURIComponent(name)}`;

/** The latest price of every stock, laid over the screens by the client. */
export const PRICES_OVERLAY = "prices";
export const PricesOverlay = z.object({
  as_of: IsoDate,
  prices: z.record(z.string(), z.object({ close: z.number(), prev_close: z.number().nullable() })),
});
export type PricesOverlay = z.infer<typeof PricesOverlay>;

/** The Analyse overlay of one stock: the answer the run just stored, the same shape the pane reads from `/api/analyse/:symbol`. */
export const analyseOverlayName = (symbol: string) =>
  `analyse.${symbol.toUpperCase().replace(/&/g, "-and-")}`;
export const AnalyseOverlay = AnalyseResponse.shape.call.unwrap();
export type AnalyseOverlay = z.infer<typeof AnalyseOverlay>;

export const RunPointer = z.object({ run: z.string().min(1) });
export type RunPointer = z.infer<typeof RunPointer>;
export const RUN_POINTER_PATH = "/api/pointer/run";

/** What the browser needs to turn a shared screen into this owner's view: the watchlist, the stocks held now (summed over accounts), the
 *  stocks hidden for a while, and the rupees left to invest this month. A screen holds none of it; the client joins it to the screen by
 *  ISIN, falling back to the symbol for a row saved without one. */
export const OwnerData = z.object({
  watch: z.array(
    z.object({
      id: z.string().min(1),
      kind: z.enum(["stock", "fund"]),
      name: z.string().nullable(),
      isin: z.string().nullable(),
      added_at: IstTime,
    }),
  ),
  held: z.array(
    z.object({ symbol: z.string().min(1), isin: z.string().nullable(), quantity: z.number() }),
  ),
  /** The day of the latest Kite sync the holdings come from; null with none. */
  held_as_of: z.string().nullable(),
  not_now: z.array(
    z.object({
      symbol: z.string().min(1),
      isin: z.string().nullable(),
      until: IstTime,
      created_at: IstTime,
    }),
  ),
  /** Stocks whose 30-day snooze ended within the last week and that are not hidden again. */
  back_from_snooze: z.array(z.string()),
  /** The month's budget less what was bought this month; null when no budget is set. */
  money_left: z.number().nullable(),
});
export type OwnerData = z.infer<typeof OwnerData>;
export const OWNER_DATA_PATH = "/api/owner-data";
export const screenPath = (run: string, name: AnyScreenName) =>
  `/api/screen/${encodeURIComponent(run)}/${name}`;

import { z } from "zod";
import { AnalyseResponse } from "../analyse/analyse";
import { CallHistoryResponse } from "../calls/calls";
import { IstTime } from "../core/time";
import { FactsResponse } from "../facts/facts";
import { WatchlistResponse } from "../lists/lists";
import {
  EventsPayload,
  IdeasPayload,
  MarketPayload,
  StockCallPayload,
  StockChartPayload,
  StockHeadPayload,
  StockNewsPayload,
  StockResultsPayload,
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
  /** One section of one stock's payload (ADR 0019): the stock pane's header, price chart and call. The web client turns a 404 (no
   * payload for the stock) into `null`, so a stock we hold no prices for shows an empty section, not a failed one. */
  stockHead: { path: "/api/payload/stock/:symbol/head", response: StockHeadPayload.nullable() },
  stockChart: { path: "/api/payload/stock/:symbol/chart", response: StockChartPayload.nullable() },
  stockCall: { path: "/api/payload/stock/:symbol/call", response: StockCallPayload.nullable() },
  stockCalls: { path: "/api/calls/:symbol", response: CallHistoryResponse },
  stockFacts: { path: "/api/facts/:symbol", response: FactsResponse },
  stockNews: { path: "/api/payload/stock/:symbol/news", response: StockNewsPayload.nullable() },
  stockResults: {
    path: "/api/payload/stock/:symbol/results",
    response: StockResultsPayload.nullable(),
  },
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
export type ScreenOf<N extends ScreenName> = z.infer<(typeof SCREENS)[N]>;

export const RunPointer = z.object({ run: z.string().min(1) });
export type RunPointer = z.infer<typeof RunPointer>;
export const RUN_POINTER_PATH = "/api/pointer/run";
export const screenPath = (run: string, name: ScreenName) =>
  `/api/screen/${encodeURIComponent(run)}/${name}`;

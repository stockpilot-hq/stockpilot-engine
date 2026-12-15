import { z } from "zod";
import { AnalyseStored } from "../analyse/analyse";
import { IsoDate, IstTime } from "../core/time";
import type { StockScreenName } from "../keys/keys";
import { MarksSeen } from "../marks/marks";
import { HoldingsResponse, OverviewResponse, TradesResponse } from "../portfolio/portfolio";
import { BUNDLE_SCREEN, EveryStockBundle } from "./bundle";
import { PayloadEnvelope } from "./envelope";
import { IdeasPayload } from "./ideas";
import { MarksScreen, SearchScreen, TodayScreen, WatchlistScreen } from "./list-screens";
import { MarketNews, MarketPayload, NewsStory } from "./market";
import { RecordPayload } from "./record";
import {
  StockCall,
  StockChart,
  StockFacts,
  StockFilings,
  StockHead,
  StockModelView,
  StockNews,
  StockNumbers,
  StockPromoters,
  StockRank,
  StockResults,
  StockShardCall,
  StockShardHead,
  StockValuation,
} from "./stock-sections";

/** The one read each live screen's pane makes. `:name` in a path is filled by `routePath`. A pane reads
 * through `<Pane route=...>` (web/src/panekit), which checks the answer against `response`. */
export const screenRoutes = {
  holdings: { path: "/api/portfolio/holdings", response: HoldingsResponse },
  overview: { path: "/api/portfolio/overview", response: OverviewResponse },
  stockTrades: { path: "/api/portfolio/trades", response: TradesResponse },
} as const;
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
  marks: MarksScreen,
  search: SearchScreen,
  record: RecordPayload,
  [BUNDLE_SCREEN]: EveryStockBundle,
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

/** Everything the stock pane shows of one stock: each section as its Job built it (absent while the stock has none), the head and the call
 *  joined from the every-stock bundle (`joinStock`). Owner data (holding) never enters it. */
export const StockEntry = z.object({
  head: StockHead.optional(),
  chart: StockChart.optional(),
  call: StockCall.optional(),
  rank: StockRank.optional(),
  news: StockNews.optional(),
  results: StockResults.optional(),
  numbers: StockNumbers.optional(),
  facts: StockFacts.optional(),
  filings: StockFilings.optional(),
  promoters: StockPromoters.optional(),
  valuation: StockValuation.optional(),
  view: StockModelView.optional(),
});
export type StockEntry = z.infer<typeof StockEntry>;

/** A stock as its shard holds it: the slow content only (ADR 0029). */
export const StockShardEntry = StockEntry.extend({
  head: StockShardHead.optional(),
  call: StockShardCall.optional(),
});
export type StockShardEntry = z.infer<typeof StockShardEntry>;

/** The screen `stock-NN`: the envelope with the shard's stocks by symbol. */
export const StockShardScreen = PayloadEnvelope.omit({
  key: true,
  built_at: true,
  body: true,
}).extend({
  key: z.string().regex(/^stock-\d{2,3}$/),
  body: z.object({ version: z.literal(1), stocks: z.record(z.string(), StockShardEntry) }),
});
export type StockShardScreen = z.infer<typeof StockShardScreen>;

/** An overlay (ADR 0023) is one bundle at its own pointer, `pointer:overlay:<name>`, read at `overlayPath(name)`. The key
 *  formats are in `keys/keys.ts`. */
export const overlayPath = (name: string) => `/api/pointer/overlay/${encodeURIComponent(name)}`;

/** The latest price of every stock, laid over the screens by the client. The morning run writes the last close; from #449 the 15-minute
 *  quotes job rewrites it with delayed quotes and `at`, the IST time they were read, so the screen can say how old a price is. */
export const PRICES_OVERLAY = "prices";
export const PricesOverlay = z.object({
  as_of: IsoDate,
  at: IstTime.optional(),
  prices: z.record(z.string(), z.object({ close: z.number(), prev_close: z.number().nullable() })),
});
export type PricesOverlay = z.infer<typeof PricesOverlay>;

/** The news archive (#458): `news-days` lists the days that hold news, newest first, with how many stories each holds. */
export const NewsDays = z.object({
  days: z.array(z.object({ day: IsoDate, count: z.number().int().min(1) })),
});
export type NewsDays = z.infer<typeof NewsDays>;

/** One day of the archive (inside a `NewsMonth`): the market section's shape, every story of that day (a busy day holds
 *  more than the market's 100 tiles), faded as at the day's end so the bundle never changes once the day is over. */
export const NewsDay = MarketNews.extend({ stories: z.array(NewsStory).max(500) });
export type NewsDay = z.infer<typeof NewsDay>;

/** One month of the archive (named by `newsMonthOverlayName`): its days that hold news, newest first. A finished month's key is written once, so a catch-up
 *  over a long archive costs one write a month (ADR 0029). */
export const NewsMonth = z.object({ days: z.array(NewsDay) });
export type NewsMonth = z.infer<typeof NewsMonth>;

/** The latest news (#446, named `NEWS_LATEST_OVERLAY`): the market section's shape, rewritten every 15 minutes in market hours when a story
 *  arrives. `ranked_at` is when the list was made: Market & News shows it as "updated hh:mm" and takes this bundle over the screen's
 *  own news section when it is the newer. */
export const NewsLatest = MarketNews;
export type NewsLatest = z.infer<typeof NewsLatest>;

/** A stock's call recomputed during market hours (#527): the `stock.call` section's shape with `at`, the IST time of the quote it was made at. */
export const CallOverlay = StockCall.extend({ at: IstTime });
export type CallOverlay = z.infer<typeof CallOverlay>;

/** Every call recomputed on the day, keyed by stock symbol, named `CALLS_OVERLAY`: one overlay, one KV write a run, whatever the number of stocks (ADR 0029). The stock
 *  pane lays its stock's entry over the shard's call when its `as_of` is a later day than the shard's. */
export const CallsOverlay = z.object({ calls: z.record(z.string(), CallOverlay) });
export type CallsOverlay = z.infer<typeof CallsOverlay>;

/** The shapes the Jobs' overlays are checked against in Python (`pnpm gen` writes each as `overlay.<name>.schema.json`). */
export const OVERLAY_SHAPES = {
  prices: PricesOverlay,
  news_days: NewsDays,
  news_day: NewsDay,
  news_month: NewsMonth,
  news_latest: NewsLatest,
  calls: CallsOverlay,
} as const satisfies Record<string, z.ZodType>;

/** The Analyse overlay of one stock (named by `analyseOverlayName`): the answer the run stored. The stock pane reads it from here and nowhere else (#448). */
export const AnalyseOverlay = AnalyseStored;
export type AnalyseOverlay = AnalyseStored;

/** The run pointer: the newest publish, and per screen the run whose address holds its content now. A publish writes only the screens that
 *  changed (#502), so an unchanged one stays where an older run put it; a pointer without the list (before #502) holds every screen at `run`. */
export const RunPointer = z.object({
  run: z.string().min(1),
  screens: z.record(z.string(), z.string().min(1)).optional(),
});
export type RunPointer = z.infer<typeof RunPointer>;
/** The run to ask for screen `name`: the one the pointer lists for it, else the pointer's own run. */
export const screenRun = (pointer: RunPointer, name: string): string =>
  pointer.screens?.[name] ?? pointer.run;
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
  /** The stocks the owner chose "Never show" for; they stay off every list until taken back. */
  never_show: z.array(
    z.object({ symbol: z.string().min(1), isin: z.string().nullable(), created_at: IstTime }),
  ),
  /** Stocks whose 30-day snooze ended within the last week and that are not hidden again. */
  back_from_snooze: z.array(z.string()),
  /** What this person has opened of the marks: per ISIN the newest run seen, and `*` the run of "mark all seen". */
  marks_seen: MarksSeen.default({}),
  /** The month's budget less what was bought this month; null when no budget is set. */
  money_left: z.number().nullable(),
});
export type OwnerData = z.infer<typeof OwnerData>;
export const OWNER_DATA_PATH = "/api/owner-data";
export const screenPath = (run: string, name: AnyScreenName) =>
  `/api/screen/${encodeURIComponent(run)}/${name}`;

// What the stock pane reads: one schema per section of a stock (`stock.<section>`).
import { z } from "zod";
import { Verdict } from "../calls/calls";
import { IsoDate } from "../core/time";
import { ChartResponse } from "../stocks/stocks";
import { RedFlag } from "./ideas";
import { NewsStory } from "./market";

/** The sections of a stock's payload, one body each in its stock's shard. */
export const STOCK_SECTIONS = [
  "head",
  "chart",
  "call",
  "rank",
  "news",
  "results",
  "numbers",
  "facts",
  "filings",
  "promoters",
  "valuation",
  "view",
] as const;

/** `stock.head`: who the stock is, its last two closes and the share of the day's volume taken for delivery (percent; null
 *  when the exchange's file gave none). */
export const StockHead = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  name: z.string().min(1),
  isin: z.string().min(1),
  exchange: z.string().min(1),
  close: z.number(),
  prev_close: z.number().nullable(),
  delivery_pct: z.number().nullable(),
});
export type StockHead = z.infer<typeof StockHead>;

/** The head as its shard keeps it: who the stock is. Its price, its two closes and the delivery share are fast content, in the every-stock bundle. */
export const StockShardHead = StockHead.omit({
  as_of: true,
  close: true,
  prev_close: true,
  delivery_pct: true,
});
export type StockShardHead = z.infer<typeof StockShardHead>;

/** `stock.chart`: the chart columns with the day they end on. */
export const StockChart = ChartResponse.extend({ as_of: IsoDate });
export type StockChart = z.infer<typeof StockChart>;

/** `stock.call`: the Forecast of one stock (the forecast Job): the verdict with its chance for the horizon, the out-of-sample cases behind the
 * base rate, the reasons in both languages, and the score with each counting family's share of it and the facts behind them. The price range and
 * the levels are null: the Forecast says no price. A stock the history is too thin for says "No view yet" with no chance; one traded under the
 * liquidity floor also has `thin` ("Too thinly traded to forecast"). */
export const StockCall = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  verdict: Verdict,
  chance: z.number().min(0).max(1).nullable(),
  horizon_days: z.number().int().positive(),
  months: z.number().int().positive(),
  low: z.number().nullable(),
  likely: z.number().nullable(),
  high: z.number().nullable(),
  could_rise_to: z.number().nullable(),
  sell_at_once_at: z.number().nullable(),
  /** The price at which the verdict moves up (down) one step; null at that end of the scale or when no price within half to double moves it. */
  up_at: z.number().nullable(),
  down_at: z.number().nullable(),
  base_rate: z.number().min(0).max(1).nullable(),
  base_cases: z.number().int().min(0),
  limited: z.boolean(),
  sentences: z.array(
    z.object({ key: z.string().min(1), en: z.string().min(1), bn: z.string().min(1) }),
  ),
  /** The score from 0 to 1 the chance comes from; null with no view. */
  score: z.number().min(0).max(1).nullable().optional(),
  /** Traded under the liquidity floor: no score, no chance. */
  thin: z.boolean().optional(),
  /** Each counting family's share of the score (they add up to it), and the numbers behind the families. */
  contributions: z.record(z.string(), z.number()).optional(),
  facts: z.record(z.string(), z.number().nullable()).optional(),
});
export type StockCall = z.infer<typeof StockCall>;

/** The call as its shard keeps it: the range, the levels, the base rate and the reasons. The verdict, the chance and the day are fast content,
 *  in the every-stock bundle. */
export const StockShardCall = StockCall.omit({ as_of: true, verdict: true, chance: true });
export type StockShardCall = z.infer<typeof StockShardCall>;

/** The model's word on a stock, in the same three words Analyse uses: the mechanical verdicts read as one of them (ADR 0028). */
const MODEL_CALLS = ["buy", "watch", "avoid"] as const;
export const ModelCall = z.enum(MODEL_CALLS);
export type ModelCall = z.infer<typeof ModelCall>;

/** `stock.view` (the model_read Job, ADR 0028): the model's newest read of the stock, dated by `as_of` (a stock with no trigger keeps its
 *  last read), beside the mechanical `call`. `two_views` is true when the model's word is not the mechanical verdict's word and the read is
 *  recent; it raises the stock on Today. The view never moves rank, the calls or Ideas. */
const Said = z.object({ text_en: z.string().min(1), text_bn: z.string().min(1) });
export const StockModelView = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  call: ModelCall,
  chance_pct: z.number().int().min(0).max(100),
  /** What the mechanical call said when the model read it, in the same words. */
  code_call: ModelCall,
  code_chance_pct: z.number().int().min(0).max(100),
  summary_en: z.string().min(1),
  summary_bn: z.string().min(1),
  reasons: z.array(Said),
  risks: z.array(Said),
  two_views: z.boolean(),
  model: z.string().min(1),
});
export type StockModelView = z.infer<typeof StockModelView>;

/** `stock.news`: the newest 40 stories of the last 180 days that name this stock (older ones are in the news archive, by day), newest first. `as_of` is the price day the Part
 *  joins (every stock Part of a run shares it); each story carries its own time. */
export const StockNews = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  stories: z.array(NewsStory).min(1).max(40),
});
export type StockNews = z.infer<typeof StockNews>;

/** `stock.rank`: the stock's place in the momentum ranking (the rank Job): 1 is the best of `of` ranked stocks; `score` is the
 * Family's vote from 0 to 1; `flags` are its red flags (a flagged stock's place is capped, whatever its score). A stock that is not ranked has no rank Part. */
export const StockRank = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  rank: z.number().int().min(1),
  of: z.number().int().min(1),
  score: z.number().min(0).max(1),
  flags: z.array(RedFlag),
});
export type StockRank = z.infer<typeof StockRank>;

/** `stock.results` (the results Job): the stock's filed quarters newest first, each with its rise or fall in percent on the same
 *  quarter a year earlier (null when that quarter was not filed), the price-to-earnings figure from the close over the last four
 *  quarters' EPS (null when there are not four quarters in a row or the year was a loss), and the plain sentences. Money is in rupees
 *  crore, as filed. `as_of` is the price day the Part joins; each quarter carries its own end and filing day. A stock with no filing
 *  has no results Part. */
export const StockResults = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  quarters: z
    .array(
      z.object({
        period_end: IsoDate,
        filed_on: IsoDate,
        basis: z.enum(["consolidated", "standalone"]),
        revenue_cr: z.number().nullable(),
        revenue_yoy: z.number().nullable(),
        profit_cr: z.number().nullable(),
        profit_yoy: z.number().nullable(),
        eps: z.number().nullable(),
      }),
    )
    .min(1)
    .max(8),
  valuation: z
    .object({
      price: z.number(),
      price_on: IsoDate,
      eps_ttm: z.number(),
      pe: z.number(),
      through: IsoDate,
    })
    .nullable(),
  sentences: z.array(
    z.object({ key: z.string().min(1), en: z.string().min(1), bn: z.string().min(1) }),
  ),
});
export type StockResults = z.infer<typeof StockResults>;

/** `stock.numbers` (the fundamentals Job, weekly): the market value in rupees crore and the 52-week low and high, each null when the
 *  source gave none, and the ratios below. `as_of` is the day the oldest of the price figures was read; `stale` when any was kept from an earlier
 *  read. A stock with none of its figures has no numbers section. */
export const StockNumbers = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  market_cap_cr: z.number().nullable(),
  week52: z.object({ low: z.number(), high: z.number() }).nullable(),
  /** The ratios from the filings and the last close (#549), each absent in a screen stored before they were built and null when the stock has none: price
   *  over book value, book value per share in rupees, profit and operating margin in percent, debt over equity as a ratio, the year's dividend in percent of the price.
   *  `filings_as_of` is the day of the oldest filing among them (the margins, debt and book value); `as_of` stays the price day of the rest. */
  pb: z.number().nullable().optional(),
  book_value: z.number().nullable().optional(),
  profit_margin_pct: z.number().nullable().optional(),
  operating_margin_pct: z.number().nullable().optional(),
  debt_to_equity: z.number().nullable().optional(),
  dividend_yield_pct: z.number().nullable().optional(),
  filings_as_of: IsoDate.nullable().optional(),
  stale: z.boolean(),
});
export type StockNumbers = z.infer<typeof StockNumbers>;

/** `stock.facts` (the fundamentals Job): what the company is: sector, industry, one sentence about it and the percent held by
 *  promoters and insiders. Each null when the source gave none; `as_of` and `stale` as in `numbers`. `kind` says whether the instrument is a
 *  company or an ETF: the stock page leaves out the sections that are about a company (results, promoters, valuation, growth) for an ETF. */
export const StockFacts = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  kind: z.enum(["stock", "etf"]),
  sector: z.string().nullable(),
  industry: z.string().nullable(),
  about: z.string().nullable(),
  insiders_pct: z.number().nullable(),
  stale: z.boolean(),
});
export type StockFacts = z.infer<typeof StockFacts>;

/** `stock.filings` (the events Job): the stock's own exchange announcements, newest first, at most 10. `as_of` is the day of the newest. */
export const StockFilings = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  filings: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.string(),
        headline: z.string().min(1),
        url: z.string(),
        disclosed_at: z.string().min(1),
        source: z.string().min(1),
      }),
    )
    .min(1)
    .max(10),
});
export type StockFilings = z.infer<typeof StockFilings>;

/** `stock.promoters` (the shareholding Job, weekly): the percent of the company held by its promoters at the end of each of the last
 *  (up to 8) quarters the exchange has, oldest first, and the change since the quarter before in percentage points. `as_of` is the
 *  newest quarter's end. A stock the exchange has no filing for has no promoters section. */
export const StockPromoters = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  quarters: z
    .array(z.object({ period_end: IsoDate, promoter_pct: z.number().min(0).max(100) }))
    .min(1)
    .max(8),
  change_pp: z.number().nullable(),
});
export type StockPromoters = z.infer<typeof StockPromoters>;

/** `stock.valuation` (the fundamentals Job, weekly): the price-to-earnings figure against the stock's own quarter-end history and against
 *  its sector's middle figure (Yahoo, the stock's peers). Each comparison is null when its source gave too little; a stock with neither
 *  has no valuation section. `vs_own` and `vs_sector` say where the stock stands: `below` (cheaper), `near` or `above` (dearer). */
const Standing = z.enum(["below", "near", "above"]);
export const StockValuation = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  pe: z.number(),
  own: z.object({ median: z.number(), years: z.number(), points: z.number().int() }).nullable(),
  sector: z
    .object({ name: z.string().min(1), median: z.number(), peers: z.number().int() })
    .nullable(),
  vs_own: Standing.nullable(),
  vs_sector: Standing.nullable(),
  stale: z.boolean(),
});
export type StockValuation = z.infer<typeof StockValuation>;

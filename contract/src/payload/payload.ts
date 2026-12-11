// Screen payloads (ADR 0019): what a screen reads, built by the Jobs that feed it and published only when its content
// hash changed. One payload per key; each key is one published dataset `payload_<key>` holding one Part, `body`.
// Per-person data (watchlist, holdings, marks) never enters a payload.
import { z } from "zod";
import type { CallChange } from "../calls/calls";
import { IsoDate } from "../core/time";
import { MarkChange } from "../marks/marks";
import { SearchRows } from "../search/search";
import { ChartResponse } from "../stocks/stocks";

/** The payload keys. A later ticket adds its screen's key here and a section schema below. */
export const PAYLOAD_KEYS = ["market", "events", "ideas", "today", "watchlist", "search"] as const;
export const PayloadKey = z.enum(PAYLOAD_KEYS);
export type PayloadKey = z.infer<typeof PayloadKey>;

/** The dataset a payload is published as (ADR 0011 Parts). */
export const payloadDataset = (key: PayloadKey) => `payload_${key}` as const;
/** The one Part of a payload dataset. */
export const PAYLOAD_PART = "body";

/** One index row of the Indices section; a figure the source did not give is null. */
export const IndexLevel = z.object({
  name: z.string().min(1),
  close: z.number().nullable(),
  change_pct: z.number().nullable(),
  pe: z.number().nullable(),
  pb: z.number().nullable(),
  div_yield: z.number().nullable(),
  /** The closes of the last 30 days, oldest first, for the market card's trend line; empty for an index the card does not draw. */
  trend: z.array(z.number()).default([]),
});
export type IndexLevel = z.infer<typeof IndexLevel>;

/** `market.indices`: the newest day's indices, that day's breadth, and recent days that have prices but no index close. */
export const MarketIndices = z.object({
  as_of: IsoDate.nullable(),
  missing_days: z.array(IsoDate),
  breadth: z.object({
    advances: z.number().int().min(0),
    declines: z.number().int().min(0),
    unchanged: z.number().int().min(0),
  }),
  /** How many stocks made their highest high or lowest low of the last 52 weeks on `as_of`; null when no stock has a year of prices. */
  week52: z
    .object({ highs: z.number().int().min(0), lows: z.number().int().min(0) })
    .nullable()
    .default(null),
  indices: z.array(IndexLevel),
});
export type MarketIndices = z.infer<typeof MarketIndices>;

/** One category's cash figures for a day, in rupees crore. */
export const FlowAmounts = z.object({ buy: z.number(), sell: z.number(), net: z.number() });
export type FlowAmounts = z.infer<typeof FlowAmounts>;

/** `market.flows`: FII and DII cash buy, sell and net, the last 20 saved days newest first (the first is the latest day), the
 *  first day ever saved, and trading days with prices but no saved file (named, never a zero row). */
export const MarketFlows = z.object({
  as_of: IsoDate.nullable(),
  since: IsoDate.nullable(),
  missing_days: z.array(IsoDate),
  days: z.array(z.object({ date: IsoDate, fii: FlowAmounts, dii: FlowAmounts })),
});
export type MarketFlows = z.infer<typeof MarketFlows>;

/** One stock in the movers lists; `name` is null when the master list does not know the stock. */
export const Mover = z.object({
  symbol: z.string().min(1),
  name: z.string().nullable(),
  close: z.number(),
  change_pct: z.number(),
  turnover_cr: z.number(),
});
export type Mover = z.infer<typeof Mover>;

/** `market.movers`: the day's top gainers and losers among stocks that traded at least `floor_cr` crore rupees. */
export const MarketMovers = z.object({
  as_of: IsoDate.nullable(),
  floor_cr: z.number(),
  gainers: z.array(Mover),
  losers: z.array(Mover),
  unnamed: z.number().int().min(0),
});
export type MarketMovers = z.infer<typeof MarketMovers>;

/** `market.sector`: each sector index's 1-day, 1-month and 3-month change in percent and a mood from its 3 months against the
 *  Nifty 50, strongest first. A move or a mood is null when the index lacks the closes to say it. */
export const SectorMood = z.object({
  name: z.string().min(1),
  d1: z.number().nullable(),
  m1: z.number().nullable(),
  m3: z.number().nullable(),
  mood: z.enum(["strong", "flat", "weak"]).nullable(),
});
export type SectorMood = z.infer<typeof SectorMood>;

export const MarketSector = z.object({ as_of: IsoDate.nullable(), sectors: z.array(SectorMood) });
export type MarketSector = z.infer<typeof MarketSector>;

/** A stock a story affects, as Haiku tagged it (the news_tag Job): which way it moves the stock and the one-line impact in both languages. */
export const StoryStock = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  /** The stock's industry on the master list, so the browser can tell a story reaches a sector the owner holds. */
  sector: z.string().nullable(),
  direction: z.enum(["good", "bad", "mixed"]),
  size: z.enum(["small", "medium", "large"]),
  why_en: z.string().min(1),
  why_bn: z.string().min(1),
});
export type StoryStock = z.infer<typeof StoryStock>;

/** One news story: its best report's link and thumbnail ("" when no source gave a picture), how many sources told it, the time
 *  of its first report (India offset) and the stocks it affects. The rest is what a Job can say of the story for ranking
 *  (`rankNews` adds closeness in the browser): `kind` and `weight` (filing 3, wire 2, blog 1), `region`, `fade` (halves in 12 hours),
 *  `slow_fade` (a straight line over 7 days, for a large story close to us), `size` (its largest tag, null when it names no stock) and
 *  `sector` (an industry the model named for a story that moves no stock; null when none). */
export const NewsStory = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  link: z.string().startsWith("https://"),
  source: z.string().min(1),
  source_count: z.number().int().min(1),
  published_at: z.string(),
  thumbnail: z.string(),
  kind: z.enum(["filing", "wire", "blog"]),
  region: z.enum(["india", "world"]),
  weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  fade: z.number().min(0).max(1),
  slow_fade: z.number().min(0).max(1),
  size: z.enum(["small", "medium", "large"]).nullable(),
  sector: z.string().nullable(),
  stocks: z.array(StoryStock),
});
export type NewsStory = z.infer<typeof NewsStory>;

/** `market.news`: the stories of the newest story's day and the two before it, newest first, India's and the world's: every one that names a stock (up to 300) and the newest 100 others.
 *  `as_of` is that newest story's day; null when no story is held. `ranked_at` is the moment `fade` was read at. `sectors` lists the
 *  stocks of every sector a story names. `today.news` is the same shape: only the stories that name a stock, with no sectors. */
export const MarketNews = z.object({
  as_of: IsoDate.nullable(),
  ranked_at: z.string(),
  stories: z.array(NewsStory).max(400),
  sectors: z.record(z.string(), z.array(z.string())),
  /** The last close of every stock a story names, so a card for a stock we do not hold or watch shows a price. Absent on older sections. */
  prices: z
    .record(
      z.string(),
      z.object({ close: z.number(), prev_close: z.number().nullable(), as_of: IsoDate }),
    )
    .optional(),
});
export type MarketNews = z.infer<typeof MarketNews>;

export const MarketPayloadBody = z.object({
  version: z.literal(1),
  sections: z.object({
    indices: MarketIndices.optional(),
    sector: MarketSector.optional(),
    flows: MarketFlows.optional(),
    movers: MarketMovers.optional(),
    news: MarketNews.optional(),
  }),
});
export type MarketPayloadBody = z.infer<typeof MarketPayloadBody>;

export const PayloadEnvelope = z.object({
  key: PayloadKey,
  as_of: IsoDate.nullable(),
  built_at: z.string(),
  /** sha256 of the canonical body: the response's ETag. */
  hash: z.string().min(8),
  body: z.object({ version: z.literal(1), sections: z.object({}).catchall(z.unknown()) }),
});
export type PayloadEnvelope = z.infer<typeof PayloadEnvelope>;

/** What `GET /api/payload/market` answers: the envelope with the market sections typed. */
export const MarketPayload = PayloadEnvelope.extend({
  key: z.literal("market"),
  body: MarketPayloadBody,
});
export type MarketPayload = z.infer<typeof MarketPayload>;

/** The kinds of filing that become an event (the Job's `ALLOWED_SUBJECTS` names the subjects behind each). */
export const EVENT_KINDS = [
  "results",
  "board_meeting",
  "orders",
  "management",
  "analyst_meet",
  "dividend",
  "buy_back",
] as const;
export const EventKind = z.enum(EVENT_KINDS);
export type EventKind = z.infer<typeof EventKind>;

/** One filing in the Events section: what a company told the exchange that matters. */
export const EventRow = z.object({
  id: z.string().min(1),
  isin: z.string().min(1),
  source: z.enum(["nse", "bse"]),
  kind: EventKind,
  headline: z.string().min(1),
  summary: z.string(),
  /** The filing itself (a PDF on the exchange's site). */
  url: z.string(),
  /** When the exchange published it, with the Indian offset. */
  disclosed_at: z.string(),
});
export type EventRow = z.infer<typeof EventRow>;

/** `events.events`: the last three filing days, newest first, at most 300 rows; the sources that gave nothing in that window are named. */
export const EventsSection = z.object({
  as_of: IsoDate.nullable(),
  since: IsoDate.nullable(),
  missing_sources: z.array(z.enum(["nse", "bse"])),
  events: z.array(EventRow).max(300),
});
export type EventsSection = z.infer<typeof EventsSection>;

export const EventsPayloadBody = z.object({
  version: z.literal(1),
  sections: z.object({ events: EventsSection.optional() }),
});

/** What `GET /api/payload/events` answers: the envelope with the Events section typed. Today's Events section reads it. */
export const EventsPayload = PayloadEnvelope.extend({
  key: z.literal("events"),
  body: EventsPayloadBody,
});
export type EventsPayload = z.infer<typeof EventsPayload>;

/** The reason a stock is on the Ideas list: one plain sentence in both languages. */
export const IdeaWhy = z.object({
  key: z.string().min(1),
  en: z.string().min(1),
  bn: z.string().min(1),
});
export type IdeaWhy = z.infer<typeof IdeaWhy>;

/** A rank Family's past-data result (ADR 0016): `counted` when it has an evidence grade and has not failed; `status` "untested" is too little
 * history to say. `ic` is the mean rank correlation of its score with the next three months' return, `hit` the share of months it was positive,
 * `spread` the best fifth of stocks minus the worst fifth in percent, `t` the IC over its standard error. */
export const RankFamily = z.object({
  name: z.string().min(1),
  grade: z.string(),
  status: z.enum(["passed", "failed", "untested"]),
  counted: z.boolean(),
  months: z.number().int().min(0),
  ic: z.number().nullable(),
  hit: z.number().nullable(),
  spread: z.number().nullable(),
  t: z.number().nullable(),
});
export type RankFamily = z.infer<typeof RankFamily>;

/** The sector indices against the Nifty 50, a point a week: `rs` is the index over the Nifty 50, 100 at the first day (null before the index
 * began), `m6` the six-month rise past the Nifty 50's in percentage points. Strongest first. */
export const SectorStrength = z.object({
  dates: z.array(IsoDate),
  series: z.array(
    z.object({
      name: z.string().min(1),
      m6: z.number().nullable(),
      rs: z.array(z.number().nullable()),
    }),
  ),
});
export type SectorStrength = z.infer<typeof SectorStrength>;

/** The red flags that cap a stock's rank (the rank Job's `flags`): little traded, on the exchange's surveillance list, a volume spike, an extreme
 * share of the day's volume taken for delivery. */
export const RED_FLAGS = ["thin", "surveillance", "volume", "delivery"] as const;
export const RedFlag = z.enum(RED_FLAGS);
export type RedFlag = z.infer<typeof RedFlag>;

/** One Ideas candidate: the stock, its figures (percent) and the one plain sentence on why. `m6` and `m12` are the rise from six and twelve
 * months ago to a month ago, `gap` the distance below the 1-year high; `shadow` is the stock's place in the shadow rank (every Family, counted
 * or not; 0: none). `isin` joins the owner's holdings. */
export const IdeaCandidate = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  sector: z.string(),
  close: z.number(),
  day: z.number().nullable(),
  m6: z.number().nullable(),
  m12: z.number().nullable(),
  gap: z.number().nullable(),
  shadow: z.number().int(),
  why: IdeaWhy,
});
export type IdeaCandidate = z.infer<typeof IdeaCandidate>;

/** `ideas.ranking`: the top candidates of the night's rank, best first, with `ranked` of `universe` stocks ranked. A red-flagged stock is
 * capped below them. Public Jobs never see what the owner holds, so the browser removes held stocks and shows 20 to 30 (`ideasFor`).
 * `families` is each Family's past-data result. */
export const IdeasRanking = z.object({
  as_of: IsoDate.nullable(),
  universe: z.number().int().min(0),
  ranked: z.number().int().min(0),
  families: z.array(RankFamily),
  sector_strength: SectorStrength,
  top: z.array(IdeaCandidate),
});
export type IdeasRanking = z.infer<typeof IdeasRanking>;

/** What `GET /api/payload/ideas` answers: the envelope with the Ideas ranking typed. */
export const IdeasPayload = PayloadEnvelope.extend({
  key: z.literal("ideas"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({ ranking: IdeasRanking.optional() }),
  }),
});
export type IdeasPayload = z.infer<typeof IdeasPayload>;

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
export const StockSection = z.enum(STOCK_SECTIONS);
export type StockSection = z.infer<typeof StockSection>;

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

/** `stock.chart`: the chart columns with the day they end on. */
export const StockChart = ChartResponse.extend({ as_of: IsoDate });
export type StockChart = z.infer<typeof StockChart>;

/** `stock.call`: the mechanical forecast of one stock (the stock_call Job): the verdict with its chance and price range for the
 * horizon, the two levels (the range's edges), the walk-forward cases behind the base rate, and the reasons in both languages.
 * A stock the history is too thin for says "No view yet" with no chance and no range. */
export const CALL_VERDICTS = ["Buy", "Watch", "Hold", "Weak", "Sell", "No view yet"] as const;
export const StockCall = z.object({
  as_of: IsoDate,
  symbol: z.string().min(1),
  verdict: z.enum(CALL_VERDICTS),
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
});
export type StockCall = z.infer<typeof StockCall>;

/** The model's word on a stock, in the same three words Analyse uses: the mechanical verdicts read as one of them (ADR 0028). */
export const MODEL_CALLS = ["buy", "watch", "avoid"] as const;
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

/** The model's read as a list row carries it: its word and chance, the day it was read and the "two views" mark. */
export const ListModelView = z.object({
  on: IsoDate,
  call: ModelCall,
  chance_pct: z.number().int().min(0).max(100),
  two_views: z.boolean(),
});
export type ListModelView = z.infer<typeof ListModelView>;

/** The prices at which a call's view moves up or down one step (`StockCall.up_at`, `down_at`), as list rows carry them so the browser can
 *  mark a stock whose live price has crossed one (#450). Null when the call has no such level; absent on an older screen. */
export const LevelFields = {
  up_at: z.number().nullable().optional(),
  down_at: z.number().nullable().optional(),
};

/** One stock on the shared stock list: who it is, its last two closes and the day, the share of the day's volume taken for delivery,
 * the month of closes behind the row's small chart, its momentum rank and its latest call. Public data only; the client picks the
 * held and watched stocks out of it by ISIN. A stock with no call has a null `verdict`. */
export const StockListRow = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  sector: z.string().nullable(),
  price: z.number(),
  prev_close: z.number().nullable(),
  price_on: IsoDate,
  delivery_pct: z.number().nullable(),
  spark: z.array(z.number()),
  rank: z.number().int().min(1).nullable(),
  verdict: z.enum(CALL_VERDICTS).nullable(),
  chance: z.number().min(0).max(1).nullable(),
  /** The call's stop: where it says to sell at once; null with no view. */
  stop_at: z.number().nullable(),
  ...LevelFields,
  call_on: IsoDate.nullable(),
  /** What moved since the call before this one (R29): the earlier call's day, word and chance. Null or absent when nothing moved. */
  change: z
    .object({
      since: IsoDate,
      from_verdict: z.enum(CALL_VERDICTS),
      from_chance: z.number().nullable(),
    })
    .nullable()
    .optional(),
  /** The model's newest read (#459), null or absent when it has read none. */
  model_view: ListModelView.nullable().optional(),
});
export type StockListRow = z.infer<typeof StockListRow>;

/** The row's change as the list marks it (the word and chance now, and what they were), or null. */
export function listChange(s: StockListRow): CallChange | null {
  if (!s.change || !s.verdict) return null;
  return {
    since: s.change.since,
    from_verdict: s.change.from_verdict,
    verdict: s.verdict,
    from_chance: s.change.from_chance,
    chance: s.chance,
  };
}

/** `today.stocks` and `watchlist.stocks`: every stock the newest price day priced, best known first by symbol. */
export const StockList = z.object({
  as_of: IsoDate.nullable(),
  stocks: z.array(StockListRow),
});
export type StockList = z.infer<typeof StockList>;

/** The Today screen: the stock list, the last filing days (public) and the indices the market line is built from. Today's calls are
 * made in the browser from these and the owner-data call. */
export const TodayScreen = PayloadEnvelope.extend({
  key: z.literal("today"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({
      stocks: StockList.optional(),
      events: EventsSection.optional(),
      indices: MarketIndices.optional(),
      news: MarketNews.optional(),
    }),
  }),
});
export type TodayScreen = z.infer<typeof TodayScreen>;

/** The Watchlist screen: the same stock list; the browser keeps the starred stocks. */
export const WatchlistScreen = PayloadEnvelope.extend({
  key: z.literal("watchlist"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({ stocks: StockList.optional() }),
  }),
});
export type WatchlistScreen = z.infer<typeof WatchlistScreen>;

/** The search screen: every instrument on the master list, one row each (`search.rows`), read once per run by the top-bar search. */
export const SearchScreen = PayloadEnvelope.extend({
  key: z.literal("search"),
  body: z.object({ version: z.literal(1), sections: z.object({ rows: SearchRows.optional() }) }),
});
export type SearchScreen = z.infer<typeof SearchScreen>;

/** The marks screen: what changed per stock since the previous published run, the last runs' marks newest first. It holds no
 * person's data; which marks a person has opened is the owner-data call's `marks_seen`. */
export const MarksScreen = PayloadEnvelope.extend({
  key: z.literal("marks"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({
      changes: z.object({ as_of: IsoDate.nullable(), items: z.array(MarkChange) }),
    }),
  }),
});
export type MarksScreen = z.infer<typeof MarksScreen>;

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
  /** Price over earnings and earnings per share over the last twelve months: the filings' where the stock has them, else Yahoo's quote (a stock that files
   *  no quarterly result, as an SME stock). The Key numbers grid uses the results and valuation sections first and these when they have none. */
  pe: z.number().nullable().optional(),
  eps: z.number().nullable().optional(),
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

const stockEnvelope = <S extends StockSection, B extends z.ZodType>(section: S, body: B) =>
  z.object({
    key: z.literal("stock"),
    symbol: z.string().min(1),
    section: z.literal(section),
    as_of: IsoDate,
    hash: z.string().min(8),
    body,
  });
/** What `GET /api/payload/stock/:symbol/head` and `.../chart` answer: one stock's section with its hash (the ETag). */
export const StockHeadPayload = stockEnvelope("head", StockHead);
export type StockHeadPayload = z.infer<typeof StockHeadPayload>;
export const StockChartPayload = stockEnvelope("chart", StockChart);
export type StockChartPayload = z.infer<typeof StockChartPayload>;
export const StockCallPayload = stockEnvelope("call", StockCall);
export type StockCallPayload = z.infer<typeof StockCallPayload>;
export const StockNewsPayload = stockEnvelope("news", StockNews);
export type StockNewsPayload = z.infer<typeof StockNewsPayload>;
export const StockResultsPayload = stockEnvelope("results", StockResults);
export type StockResultsPayload = z.infer<typeof StockResultsPayload>;
export const StockNumbersPayload = stockEnvelope("numbers", StockNumbers);
export type StockNumbersPayload = z.infer<typeof StockNumbersPayload>;
export const StockFactsPayload = stockEnvelope("facts", StockFacts);
export type StockFactsPayload = z.infer<typeof StockFactsPayload>;
export const StockFilingsPayload = stockEnvelope("filings", StockFilings);
export type StockFilingsPayload = z.infer<typeof StockFilingsPayload>;
export const StockPromotersPayload = stockEnvelope("promoters", StockPromoters);
export type StockPromotersPayload = z.infer<typeof StockPromotersPayload>;
export const StockValuationPayload = stockEnvelope("valuation", StockValuation);
export type StockValuationPayload = z.infer<typeof StockValuationPayload>;
export const StockViewPayload = stockEnvelope("view", StockModelView);
export type StockViewPayload = z.infer<typeof StockViewPayload>;
export const StockRankPayload = stockEnvelope("rank", StockRank);
export type StockRankPayload = z.infer<typeof StockRankPayload>;
/** Every payload section's shape, once, keyed `<payload key>.<section>` (ADR 0026, design C1). `pnpm gen` writes each as
 *  `section.<key>.schema.json`; a Job that declares a section with no entry here fails to load, and publish checks every body. */
export const PAYLOAD_SECTIONS = {
  "market.indices": MarketIndices,
  "market.sector": MarketSector,
  "market.flows": MarketFlows,
  "market.movers": MarketMovers,
  "market.news": MarketNews,
  "events.events": EventsSection,
  "ideas.ranking": IdeasRanking,
  "today.stocks": StockList,
  "today.events": EventsSection,
  "today.indices": MarketIndices,
  "today.news": MarketNews,
  "watchlist.stocks": StockList,
  "search.rows": SearchRows,
  "stock.head": StockHead,
  "stock.chart": StockChart,
  "stock.call": StockCall,
  "stock.rank": StockRank,
  "stock.news": StockNews,
  "stock.results": StockResults,
  "stock.numbers": StockNumbers,
  "stock.facts": StockFacts,
  "stock.filings": StockFilings,
  "stock.promoters": StockPromoters,
  "stock.valuation": StockValuation,
  "stock.view": StockModelView,
} as const satisfies Record<string, z.ZodType>;

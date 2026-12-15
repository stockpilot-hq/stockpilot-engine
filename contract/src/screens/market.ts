// What the Market screen reads: its five sections (indices, sector, flows, movers, news).
import { z } from "zod";
import { IsoDate } from "../core/time";
import { PayloadEnvelope } from "./envelope";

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
const Mover = z.object({
  symbol: z.string().min(1),
  name: z.string().nullable(),
  close: z.number(),
  change_pct: z.number(),
  turnover_cr: z.number(),
});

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

const MarketPayloadBody = z.object({
  version: z.literal(1),
  sections: z.object({
    indices: MarketIndices.optional(),
    sector: MarketSector.optional(),
    flows: MarketFlows.optional(),
    movers: MarketMovers.optional(),
    news: MarketNews.optional(),
  }),
});

/** What `GET /api/payload/market` answers: the envelope with the market sections typed. */
export const MarketPayload = PayloadEnvelope.extend({
  key: z.literal("market"),
  body: MarketPayloadBody,
});
export type MarketPayload = z.infer<typeof MarketPayload>;

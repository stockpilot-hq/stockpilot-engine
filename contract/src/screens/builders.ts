// Typed builders for the rows and screens a pane test feeds a pane. Each returns the contract's own type, so a change to a row
// type breaks the builder when the contract is compiled, not a test when it runs. A test overrides only the fields it is about.
import type { MarkChange } from "../marks/marks";
import type { EventRow } from "./events";
import type { IdeaCandidate, IdeasPayload, IdeasRanking } from "./ideas";
import type { MarksScreen, TodayScreen, WatchlistScreen } from "./list-screens";
import type { MarketNews, MarketPayload, NewsStory, StoryStock } from "./market";
import type { RecordPayload, RecordScores } from "./record";
import type { StockList, StockListRow } from "./stock-list";

const isinOf = (symbol: string) => `INE000${symbol}000`;

/** One priced stock with no call, keyed to its symbol (`INE000<symbol>000`). */
export const stockListRow = (symbol: string, over: Partial<StockListRow> = {}): StockListRow => ({
  symbol,
  isin: isinOf(symbol),
  name: `${symbol} Mills`,
  sector: null,
  price: 123.4,
  prev_close: 120,
  price_on: "2026-11-27",
  delivery_pct: null,
  spark: [],
  rank: null,
  verdict: null,
  chance: null,
  stop_at: null,
  call_on: null,
  ...over,
});

/** A stock a story names, moving it for the good. */
export const storyStock = (symbol: string, over: Partial<StoryStock> = {}): StoryStock => ({
  symbol,
  isin: isinOf(symbol),
  name: `${symbol} Mills`,
  sector: null,
  direction: "good",
  size: "small",
  why_en: "Orders rise.",
  why_bn: "অর্ডার বাড়ছে।",
  ...over,
});

/** A wire story that names no stock. */
export const newsStory = (id: string, over: Partial<NewsStory> = {}): NewsStory => ({
  id,
  title: `Story ${id}`,
  link: `https://news.example/${id}`,
  source: "Wire",
  source_count: 1,
  published_at: "2026-12-04T13:00:00+05:30",
  thumbnail: "",
  kind: "wire",
  region: "india",
  weight: 2,
  fade: 0.5,
  slow_fade: 0.9,
  size: null,
  sector: null,
  stocks: [],
  ...over,
});

/** The News section holding these stories, in the order given. */
export const marketNews = (stories: NewsStory[], over: Partial<MarketNews> = {}): MarketNews => ({
  as_of: "2026-12-04",
  ranked_at: "2026-12-04T22:00:00+05:30",
  stories,
  sectors: {},
  ...over,
});

/** An order filing for a stock, keyed to its symbol. */
export const eventRow = (symbol: string, over: Partial<EventRow> = {}): EventRow => ({
  id: `e-${symbol}`,
  isin: isinOf(symbol),
  source: "nse",
  kind: "orders",
  headline: `${symbol} Mills: Orders`,
  summary: "",
  url: "https://example.test/f.pdf",
  disclosed_at: "2026-11-27T10:00:00+05:30",
  ...over,
});

/** The nth Ideas candidate; its stock is `S<n>`. */
export const ideaCandidate = (n: number, over: Partial<IdeaCandidate> = {}): IdeaCandidate => ({
  symbol: `S${n}`,
  isin: `INE${String(n).padStart(6, "0")}01`,
  name: `Stock ${n}`,
  sector: "",
  close: 100 + n,
  prev_close: null,
  m6: 5,
  m12: 10,
  gap: 3,
  shadow: n,
  why: { key: "up", en: `Stock ${n} is up.`, bn: "ক" },
  ...over,
});

/** One change of a stock between two runs; the symbol is read from the ISIN (`INE000<symbol>000`). */
export const markChange = (
  isin: string,
  kind: MarkChange["kind"],
  run: string,
  over: Partial<MarkChange> = {},
): MarkChange => ({
  isin,
  symbol: isin.slice(6, 9),
  name: `${isin.slice(6, 9)} Mills`,
  kind,
  from: null,
  to: null,
  run,
  ...over,
});

const envelope = <K extends string, S>(key: K, as_of: string, hash: string, sections: S) => ({
  key,
  as_of,
  built_at: `${as_of}T20:00:00+05:30`,
  hash: hash.repeat(64),
  body: { version: 1 as const, sections },
});

export const todayScreen = (sections: TodayScreen["body"]["sections"]): TodayScreen =>
  envelope("today", "2026-11-27", "t", sections);

export const watchlistScreen = (stocks: StockList): WatchlistScreen =>
  envelope("watchlist", "2026-11-27", "w", { stocks });

export const marksScreen = (items: MarkChange[]): MarksScreen =>
  envelope("marks", "2026-12-05", "m", { changes: { as_of: "2026-12-05", items } });

export const marketScreen = (sections: MarketPayload["body"]["sections"]): MarketPayload =>
  envelope("market", "2026-12-04", "d", sections);

/** The Ideas screen; null is a run that built no ranking. */
export const ideasScreen = (ranking: IdeasRanking | null): IdeasPayload =>
  envelope("ideas", ranking?.as_of ?? "2026-12-03", "i", ranking ? { ranking } : {});

/** The record screen; null is a run with no scores section. */
export const recordScreen = (scores: RecordScores | null): RecordPayload =>
  envelope("record", scores?.as_of ?? "2026-12-03", "r", scores ? { scores } : {});

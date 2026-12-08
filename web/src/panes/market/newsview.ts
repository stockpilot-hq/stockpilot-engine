// Market & News, the list rules as pure functions (the owner-approved design): the archive cut-off, one card per stock
// we hold or watch with its stories, the India and World feeds, the "Big story" tag and the archive search.
import {
  type NewsStory,
  type OwnerData,
  type RankedStory,
  rankNews,
  ruleCalls,
  type StockListRow,
  type StoryStock,
} from "@stockpilot/contract";

export type Order = "ranked" | "latest";
/** Stories older than this many trading days leave the main list for the Archive. */
export const FRESH_TRADING_DAYS = 2;

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The oldest day the main list still shows: `n` weekdays before `asOf` (exchange holidays are not known here, so they count as days). */
export function archiveCutoff(asOf: string, n = FRESH_TRADING_DAYS): string {
  let ms = Date.parse(`${asOf}T00:00:00Z`);
  let left = n;
  while (left > 0) {
    ms -= DAY_MS;
    const wd = new Date(ms).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return isoDay(ms);
}

/** The story's own day (its first report's date in the India offset it carries). */
export const storyDay = (s: NewsStory) => s.published_at.slice(0, 10);

/** True when the story is older than 2 trading days before the newest day: it belongs to the Archive. */
export const isArchived = (s: NewsStory, asOf: string) => storyDay(s) < archiveCutoff(asOf);

const time = (s: NewsStory) => Date.parse(s.published_at);
const byTime = (a: NewsStory, b: NewsStory) => time(b) - time(a);
const byWeightThenTime = (a: NewsStory, b: NewsStory) => b.weight - a.weight || byTime(a, b);

export type CardStory = { story: NewsStory; direction: StoryStock["direction"]; stock: StoryStock };
export type StockCard = {
  symbol: string;
  isin: string | null;
  name: string;
  role: "hold" | "watch";
  row: StockListRow | null;
  /** The portfolio rule's call word for the stock (Sell, Trim, Buy) where one acts on it: the word its pane shows. */
  rule?: { word: string };
  /** Every story that names the stock, in the order the toggle asks for. */
  stories: CardStory[];
};

/** One card per stock we hold or watch, with the stories that name it. Strongest first: cards by their top story (weight, then
 *  freshness), stocks with no story after them A-Z. Latest: cards by their newest story, stories newest first. */
export function stockCards(
  stories: readonly NewsStory[],
  owner: OwnerData,
  rows: readonly StockListRow[],
  order: Order,
): StockCard[] {
  const byIsin = new Map(rows.map((r) => [r.isin, r]));
  const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
  const rules = ruleCalls(rows, owner);
  const own = new Map<string, StockCard>();
  const add = (
    symbol: string,
    isin: string | null,
    saved: string | null,
    role: "hold" | "watch",
  ) => {
    const row = (isin ? byIsin.get(isin) : undefined) ?? bySymbol.get(symbol) ?? null;
    const key = row?.isin ?? isin ?? symbol;
    if (own.has(key)) return;
    own.set(key, {
      symbol: row?.symbol ?? symbol,
      isin: row?.isin ?? isin,
      name: row?.name ?? saved ?? symbol,
      role,
      row,
      rule: row ? rules.get(row.symbol) : undefined,
      stories: [],
    });
  };
  for (const h of owner.held) add(h.symbol, h.isin, null, "hold");
  for (const w of owner.watch) if (w.kind === "stock") add(w.id, w.isin ?? null, w.name, "watch");
  const hidden = new Set(owner.not_now.map((n) => n.isin ?? n.symbol));
  for (const s of stories)
    for (const x of s.stocks) {
      const card = own.get(x.isin) ?? [...own.values()].find((c) => c.symbol === x.symbol);
      if (card) card.stories.push({ story: s, direction: x.direction, stock: x });
    }
  const cards = [...own.values()].filter(
    (c) => !hidden.has(c.isin ?? c.symbol) || c.stories.length > 0,
  );
  const cmp = order === "latest" ? byTime : byWeightThenTime;
  for (const c of cards) c.stories.sort((a, b) => cmp(a.story, b.story));
  const withNews = cards.filter((c) => c.stories.length > 0);
  const without = cards
    .filter((c) => c.stories.length === 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  withNews.sort((a, b) => {
    const x = a.stories[0]?.story;
    const y = b.stories[0]?.story;
    return x && y ? cmp(x, y) : 0;
  });
  return [...withNews, ...without];
}

/** One region's stories for the India or World section: strongest first by the shared ranking, or newest first. */
export function feedStories(
  stories: readonly NewsStory[],
  region: "india" | "world",
  owner: OwnerData,
  sectors: Record<string, string[]>,
  order: Order,
): RankedStory[] {
  const ranked = rankNews(
    stories.filter((s) => s.region === region),
    owner,
    sectors,
  );
  return order === "latest" ? ranked.sort((a, b) => byTime(a.story, b.story)) : ranked;
}

/** The story that carries the "Big story" tag: the first of the list, and only when it has the top weight (filing, 3). */
export function bigStoryId(list: readonly NewsStory[]): string | null {
  const first = list[0];
  return first && first.weight === 3 && list.every((s) => s.weight <= first.weight)
    ? first.id
    : null;
}

/** The stories whose title, source or named stocks hold every word of the query. An empty query keeps all. */
export function searchStories(stories: readonly NewsStory[], query: string): NewsStory[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...stories];
  return stories.filter((s) => {
    const hay = [s.title, s.source, ...s.stocks.flatMap((x) => [x.name, x.symbol])]
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

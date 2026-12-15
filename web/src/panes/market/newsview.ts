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
  severity,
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

export type CardStory = { story: NewsStory; direction: StoryStock["direction"]; stock: StoryStock };
export type StockCard = {
  symbol: string;
  isin: string | null;
  name: string;
  /** hold or watch: ours; other: a stock the news names that we neither hold nor watch. */
  role: "hold" | "watch" | "other";
  row: StockListRow | null;
  /** The portfolio rule's call word for the stock (Sell, Trim, Buy) where one acts on it: the word its pane shows. */
  rule?: { word: string };
  /** Every story that names the stock, in the order the toggle asks for. */
  stories: CardStory[];
  /** The last close the news section carries for a stock we have no list row for. */
  quote?: { close: number; prev_close: number | null; as_of: string };
};

const ROLE_RANK = { hold: 0, watch: 1, other: 2 } as const;
const topSeverity = (c: StockCard) => {
  const x = c.stories[0];
  return x ? severity(x.story, x.stock) : 0;
};

/** One card per stock a story names, and one per stock we hold or watch (those with no story last, A-Z). Strongest first: stories within a
 *  card and cards themselves by severity (`severity`: size x source weight x sources x fade), then freshness; ties go to a holding, then a
 *  watched stock. Latest: cards by their newest story, stories newest first. A stock we hid is kept only while a story names it. */
export function stockCards(
  stories: readonly NewsStory[],
  owner: OwnerData,
  rows: readonly StockListRow[],
  order: Order,
): StockCard[] {
  const byIsin = new Map(rows.map((r) => [r.isin, r]));
  const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
  const rules = ruleCalls(rows, owner);
  const cards = new Map<string, StockCard>();
  const bySym = new Map<string, StockCard>();
  const add = (
    symbol: string,
    isin: string | null,
    name: string | null,
    role: StockCard["role"],
  ): StockCard => {
    const row = (isin ? byIsin.get(isin) : undefined) ?? bySymbol.get(symbol) ?? null;
    const key = row?.isin ?? isin ?? symbol;
    const have = cards.get(key) ?? bySym.get(row?.symbol ?? symbol);
    if (have) return have;
    const card: StockCard = {
      symbol: row?.symbol ?? symbol,
      isin: row?.isin ?? isin,
      name: row?.name ?? name ?? symbol,
      role,
      row,
      rule: row ? rules.get(row.symbol) : undefined,
      stories: [],
    };
    cards.set(key, card);
    bySym.set(card.symbol, card);
    return card;
  };
  for (const h of owner.held) add(h.symbol, h.isin, null, "hold");
  for (const w of owner.watch) if (w.kind === "stock") add(w.id, w.isin ?? null, w.name, "watch");
  const hidden = new Set([...owner.not_now, ...owner.never_show].map((n) => n.isin ?? n.symbol));
  for (const s of stories)
    for (const x of s.stocks) {
      const card =
        bySym.get(x.symbol) ?? cards.get(x.isin) ?? add(x.symbol, x.isin, x.name, "other");
      card.stories.push({ story: s, direction: x.direction, stock: x });
    }
  const list = [...cards.values()].filter(
    (c) => !hidden.has(c.isin ?? c.symbol) || c.stories.length > 0,
  );
  const latest = order === "latest";
  const bySeverity = (a: CardStory, b: CardStory) =>
    severity(b.story, b.stock) - severity(a.story, a.stock) || byTime(a.story, b.story);
  for (const c of list) c.stories.sort(latest ? (a, b) => byTime(a.story, b.story) : bySeverity);
  const withNews = list.filter((c) => c.stories.length > 0);
  const without = list
    .filter((c) => c.stories.length === 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  withNews.sort((a, b) => {
    const x = a.stories[0]?.story;
    const y = b.stories[0]?.story;
    if (latest) return x && y ? byTime(x, y) : 0;
    return (
      topSeverity(b) - topSeverity(a) ||
      ROLE_RANK[a.role] - ROLE_RANK[b.role] ||
      (x && y ? byTime(x, y) : 0)
    );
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

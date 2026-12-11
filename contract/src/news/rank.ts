// News ranking, the browser's half (v2's ranking, ported; #445). A story's score is
//   source weight (filing 3, wire 2, blog 1)  x  closeness (holding 4, watchlist 3, sector 2, otherwise 1)  x  fade  x  agreement.
// The news_tag Job publishes the weight, the agreement (`source_count`) and two fades on each story; it never sees the owner's stocks,
// so closeness is added here from the owner's data. Most news halves in 12 hours (`fade`). A large story close to a holding or a
// watched stock fades in a straight line over 7 days (`slow_fade`) and so stays up for a week. A story that only touches a sector
// has no direction and no stock: the screen marks it grey.
import type { MarketNews, NewsStory, StoryStock } from "../payload/payload";
import type { OwnerData } from "../screens/screens";
import { ownerLens } from "../today/view";

export type Closeness = "holding" | "watchlist" | "sector";
const CLOSENESS = { holding: 4, watchlist: 3, sector: 2 } as const satisfies Record<
  Closeness,
  number
>;
const NOT_CLOSE = 1;

export type RankedStory = { story: NewsStory; closeness: Closeness | null; score: number };

/** The owner's way of looking at a stock named in a story and at a sector (by the stocks the Job lists under it). */
function lookup(owner: OwnerData, sectors: Record<string, string[]>) {
  const lens = ownerLens(owner);
  const ours = (symbol: string) =>
    lens.heldQuantity({ symbol, isin: null }) !== null || lens.isWatched({ symbol, isin: null });
  const ourSectors = new Set(
    Object.entries(sectors)
      .filter(([, symbols]) => symbols.some(ours))
      .map(([sector]) => sector),
  );
  /** How close the owner is to one stock: holding, watchlist, or null. */
  const stockCloseness = (x: StoryStock): "holding" | "watchlist" | null =>
    lens.heldQuantity(x) !== null ? "holding" : lens.isWatched(x) ? "watchlist" : null;
  return { stockCloseness, ourSectors };
}

const best = (a: Closeness | null, b: Closeness | null): Closeness | null =>
  (a ? CLOSENESS[a] : 0) >= (b ? CLOSENESS[b] : 0) ? a : b;

function scoreOf(s: NewsStory, closeness: Closeness | null, large: boolean): number {
  const near = closeness === "holding" || closeness === "watchlist";
  const fade = near && large ? Math.max(s.fade, s.slow_fade) : s.fade;
  return s.weight * (closeness ? CLOSENESS[closeness] : NOT_CLOSE) * fade * s.source_count;
}

/** Every story with its closeness to this owner and its score, best first (newest first among equals). */
export function rankNews(
  stories: readonly NewsStory[],
  owner: OwnerData,
  sectors: Record<string, string[]>,
): RankedStory[] {
  const { stockCloseness, ourSectors } = lookup(owner, sectors);
  return stories
    .map((story) => {
      let closeness: Closeness | null = null;
      for (const x of story.stocks) closeness = best(closeness, stockCloseness(x));
      const named = [story.sector, ...story.stocks.map((x) => x.sector)];
      if (named.some((s) => s && ourSectors.has(s))) closeness = best(closeness, "sector");
      return { story, closeness, score: scoreOf(story, closeness, story.size === "large") };
    })
    .sort((a, b) => b.score - a.score || b.story.published_at.localeCompare(a.story.published_at));
}

const SIZE_WEIGHT = { small: 1, medium: 2, large: 3 } as const satisfies Record<
  StoryStock["size"],
  number
>;

/** How hard a story hits one stock it names: the model's size for that stock (small 1, medium 2, large 3) x the source weight x the sources
 *  that told it x its fade. Closeness to the owner is left out: a big story on a stock we do not follow still outranks a small one on ours.
 *  A large story fades slowly (a straight line over a week) as it does in `rankNews`. */
export function severity(story: NewsStory, x: StoryStock): number {
  const fade = x.size === "large" ? Math.max(story.fade, story.slow_fade) : story.fade;
  return SIZE_WEIGHT[x.size] * story.weight * story.source_count * fade;
}

export type NewsSections = { yours: RankedStory[]; india: RankedStory[]; world: RankedStory[] };

/** Market & News: the stories that touch us (a holding, a watched stock or a sector we hold), then the rest of India's, then the world's. */
export function newsSections(news: MarketNews, owner: OwnerData): NewsSections {
  const ranked = rankNews(news.stories, owner, news.sectors);
  const yours = ranked.filter((r) => r.closeness !== null);
  const rest = ranked.filter((r) => r.closeness === null);
  return {
    yours,
    india: rest.filter((r) => r.story.region === "india"),
    world: rest.filter((r) => r.story.region === "world"),
  };
}

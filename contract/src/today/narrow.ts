// What the Worker sends one owner of a shared screen (ADR 0020): the screen a Job built holds every stock; a person tracks a small fraction.
// `narrowScreen` keeps the stocks this owner holds, watches or hid (and the filings, stories and marks that touch them), and drops
// the month of closes no list draws. The shape stays the screen's own, so the client checks it as before.
import type { MarksScreen, TodayScreen, WatchlistScreen } from "../screens/list-screens";
import type { OwnerData } from "../screens/screens";
import type { StockListRow } from "../screens/stock-list";
import { ownerLens } from "./view";

/** The screens a Worker narrows to the owner's stocks; every other screen is read as built. */
export const OWNER_SCREENS = ["today", "watchlist", "marks"] as const;
export type OwnerScreenName = (typeof OWNER_SCREENS)[number];
export const isOwnerScreen = (name: string): name is OwnerScreenName =>
  (OWNER_SCREENS as readonly string[]).includes(name);

/** The path of a screen narrowed to the signed-in owner. */
export const ownerScreenPath = (name: OwnerScreenName) => `/api/my/screen/${name}`;

type Narrowed = {
  today: TodayScreen;
  watchlist: WatchlistScreen;
  marks: MarksScreen;
};

/** No list draws the month of closes any more, so no row carries it; every other figure stays, since every list draws one row. */
const forList = (s: StockListRow): StockListRow => ({ ...s, spark: [] });

export function narrowScreen<N extends OwnerScreenName>(
  name: N,
  screen: Narrowed[N],
  owner: OwnerData,
): Narrowed[N] {
  const lens = ownerLens(owner);
  const tracked = (s: { symbol: string; isin: string | null }) =>
    !lens.isNever(s) && (lens.isWatched(s) || lens.heldQuantity(s) !== null);
  const mine = (s: { symbol: string; isin: string | null }) =>
    tracked(s) || (!lens.isNever(s) && lens.isHidden(s));
  const sections: Record<string, unknown> = { ...screen.body.sections };
  if (name === "marks") {
    // What changed counts the stocks the owner tracks (held or watched); a hidden stock's marks are not theirs to be told.
    const changes = (screen as MarksScreen).body.sections.changes;
    sections.changes = { ...changes, items: changes.items.filter(tracked) };
  } else {
    const { stocks, events, news } = (screen as TodayScreen).body.sections;
    const kept = (stocks?.stocks ?? []).filter(mine);
    if (stocks) sections.stocks = { ...stocks, stocks: kept.map(forList) };
    if (name === "today") {
      const isins = new Set(kept.map((s) => s.isin));
      if (events)
        sections.events = { ...events, events: events.events.filter((e) => isins.has(e.isin)) };
      if (news)
        sections.news = { ...news, stories: news.stories.filter((x) => x.stocks.some(mine)) };
    }
  }
  return { ...screen, body: { ...screen.body, sections } } as Narrowed[N];
}

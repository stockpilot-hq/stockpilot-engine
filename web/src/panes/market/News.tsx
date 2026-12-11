// Market & News, the news part (L1) in the list-and-pane frame: the list holds one card per stock we hold or watch with every two-line
// story (source, time, good or bad for it), then India and World as feeds; the pane shows the picked stock (the stock pane) or the picked story. "Strongest first" (default)
// or "Latest" orders every list; each list says which. Stories older than 2 trading days are in the Archive tab. An empty section shows one
// short line and stays. Every 15 minutes in market hours the refresh writes the latest-news overlay; the pane shows it when it is newer
// than the screen's own section, and its chip says when the list was last updated.
import {
  type MarketNews,
  type MarketPayload,
  NEWS_LATEST_OVERLAY,
  NewsLatest,
  type NewsStory,
  type OwnerData,
  ownerLens,
  type StockListRow,
  type StoryStock,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useOverlay } from "../../panekit/overlay";
import { readScreenFor } from "../../panekit/readScreen";
import { ListAndPane, type Row, type RowContext } from "../../shell/ListAndPane";
import { useWords } from "../../words";
import { OwnerGate } from "../_kit/OwnerGate";
import { bareView, rowOf } from "../_kit/rowof";
import { Toast } from "../_kit/Toast";
import { StockRow } from "../_kit/ui";
import { StockDetail } from "../stock/StockDetail";
import "../stock/stock.css";
import { type ArchiveDay, useArchive } from "./Archive";
import {
  bigStoryId,
  feedStories,
  isArchived,
  type Order,
  type StockCard,
  stockCards,
} from "./newsview";
import { CardStoryRow, FeedStoryRow } from "./Story";
import { StoryPane } from "./StoryPane";

const NO_ROWS: StockListRow[] = [];

/** The news to show: the latest-news overlay when it was made at or after the screen's section, else the screen's. */
export function newerNews(
  screen: MarketNews | undefined,
  overlay: MarketNews | null | undefined,
): MarketNews | undefined {
  if (!overlay) return screen;
  if (!screen) return overlay;
  return Date.parse(overlay.ranked_at) >= Date.parse(screen.ranked_at) ? overlay : screen;
}

/** The stock list the cards take their price, day move and call from: the owner's narrowed Watchlist (the stocks held, watched or hidden, not the
 *  full public screen of every stock), which also holds every held stock the portfolio rule needs. A failed read leaves the cards without them. */
function useStockRows() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["market-stock-rows"],
    queryFn: async () =>
      (await readScreenFor(qc, "watchlist")).body.sections.stocks?.stocks ?? NO_ROWS,
    retry: false,
  });
  return { rows: q.data ?? NO_ROWS, pending: q.isPending };
}

type T = ReturnType<typeof useWords>;

/** What the list holds: a stock's card, a story of India, World or the Archive, or one short line (a part with nothing in it, or still loading). */
type Entry = Row &
  (
    | { kind: "card"; card: StockCard }
    | {
        kind: "story";
        story: NewsStory;
        region: "india" | "world";
        ours: StoryStock[];
        roleOf: (x: StoryStock) => "hold" | "watch";
        big: boolean;
      }
    | { kind: "line"; text: string; testid?: string }
  );

const line = (
  id: string,
  group: string,
  groupLabel: string,
  text: string,
  groupNote?: string,
  testid?: string,
): Entry => ({
  id: `none:${id}`,
  kind: "line",
  bare: true,
  inert: true,
  group,
  groupLabel,
  groupNote,
  text,
  testid,
});

/** A stock with no list row: bare, with the last close the news section carries for it. */
function quotedView(c: StockCard) {
  const v = bareView(c.symbol, c.name);
  return c.quote
    ? { ...v, price: c.quote.close, prev: c.quote.prev_close, priceOn: c.quote.as_of }
    : v;
}

/** A stock the news names (the approved card, RULES 10-17): the shared stock row's header, then every story that names it, strongest first,
 *  each with its source, time and whether it is good or bad for the stock. A headline opens the stock, so its card stays the chosen one. */
function CardRow({ c, ctx }: { c: StockCard; ctx: RowContext }) {
  const t = useWords();
  const shown = c.stories;
  const big = bigStoryId(c.stories.map((x) => x.story));
  return (
    <StockRow
      st={c.row ? rowOf(c.row, c.rule) : quotedView(c)}
      relation={c.role}
      active={ctx.selected}
      onClick={ctx.choose}
      line={shown.length ? undefined : t("mk.news.none.stock")}
    >
      {shown.length ? (
        <ul className="mk-stories mk-cardnews">
          {shown.map((x) => (
            <CardStoryRow
              key={x.story.id}
              s={x.story}
              direction={x.direction}
              big={x.story.id === big}
              onPick={ctx.choose}
            />
          ))}
        </ul>
      ) : null}
    </StockRow>
  );
}

function EntryRow({ e, ctx }: { e: Entry; ctx: RowContext }) {
  const t = useWords();
  if (e.kind === "card") return <CardRow c={e.card} ctx={ctx} />;
  if (e.kind === "line")
    return (
      <p className="mk-none mk-line" data-testid={e.testid}>
        {e.text}
      </p>
    );
  return (
    <ul className="mk-stories" data-feed={e.region}>
      <FeedStoryRow
        s={e.story}
        region={t(`mk.news.${e.region}`)}
        ours={e.ours}
        roleOf={e.roleOf}
        big={e.big}
        onPick={ctx.choose}
      />
    </ul>
  );
}

function EntryPane({ e }: { e: Entry }) {
  if (e.kind === "card") return <StockDetail key={e.card.symbol} symbol={e.card.symbol} />;
  if (e.kind === "story") return <StoryPane s={e.story} />;
  return null;
}

/** The Today list: our stocks' cards, then India and World, each group with its order and, when empty, its one line. */
function todayEntries(
  news: MarketNews,
  owner: OwnerData,
  rows: readonly StockListRow[],
  order: Order,
  t: T,
): Entry[] {
  const fresh = news.as_of
    ? news.stories.filter((s) => !isArchived(s, news.as_of as string))
    : news.stories;
  const note = t(`mk.news.order.${order}`);
  const lens = ownerLens(owner);
  const isOurs = (x: StoryStock) => lens.heldQuantity(x) !== null || lens.isWatched(x);
  const roleOf = (x: StoryStock) =>
    lens.heldQuantity(x) !== null ? ("hold" as const) : ("watch" as const);
  const cards = stockCards(fresh, owner, rows, order);
  for (const c of cards) if (!c.row) c.quote = news.prices?.[c.symbol];
  const yours = t("mk.news.yours");
  // Only stocks with a story get a card; the rest are one line, so India and World come up under the stocks that have news.
  const withNews = cards.filter((c) => c.stories.length > 0);
  const quiet = cards.length - withNews.length;
  const out: Entry[] = withNews.map((card) => ({
    id: card.symbol,
    kind: "card" as const,
    bare: true,
    group: "yours",
    groupLabel: yours,
    groupNote: note,
    card,
  }));
  if (cards.length === 0) out.push(line("yours", "yours", yours, t("mk.news.none.yours"), note));
  else if (quiet > 0)
    out.push(
      line(
        "quiet",
        "yours",
        yours,
        t("mk.news.quiet").replace("{n}", String(quiet)),
        note,
        "yours-quiet",
      ),
    );
  for (const region of ["india", "world"] as const) {
    const label = t(`mk.news.${region}`);
    const ranked = feedStories(fresh, region, owner, news.sectors, order);
    const big = bigStoryId(ranked.map((r) => r.story));
    if (ranked.length === 0)
      out.push(line(region, region, label, t(`mk.news.none.${region}`), note));
    for (const r of ranked)
      out.push({
        id: `story:${r.story.id}`,
        kind: "story",
        bare: true,
        group: region,
        groupLabel: label,
        groupNote: note,
        story: r.story,
        region,
        ours: r.story.stocks.filter(isOurs),
        roleOf,
        big: r.story.id === big,
      });
  }
  return out;
}

/** The Archive list: one group per day, newest first. */
function archiveEntries(a: { pending: boolean; days: ArchiveDay[] }, query: string, t: T): Entry[] {
  const loading = t("panes.loading");
  if (a.pending) return [line("archive", "a", "", loading, undefined, "archive-loading")];
  if (!a.days.length)
    return [
      line(
        "archive",
        "a",
        "",
        t(query.trim() ? "mk.news.archive.noMatch" : "mk.news.archive.none"),
        undefined,
        "archive-empty",
      ),
    ];
  return a.days.flatMap((d) =>
    d.stories.map(
      (story): Entry => ({
        id: `story:${story.id}`,
        kind: "story",
        bare: true,
        group: d.day,
        groupLabel: `${shortDay(d.day)} ${d.day.slice(0, 4)}`,
        groupNote: t(
          d.stories.length === 1 ? "mk.news.archive.one" : "mk.news.archive.many",
        ).replace("{n}", String(d.stories.length)),
        story,
        region: story.region === "world" ? "world" : "india",
        ours: [],
        roleOf: () => "watch",
        big: false,
      }),
    ),
  );
}

type Tab = "today" | "archive";

function Workbench({
  news,
  tab,
  order,
  query,
  top,
}: {
  news: MarketNews;
  tab: Tab;
  order: Order;
  query: string;
  top: ReactNode;
}) {
  const t = useWords();
  const frame = (items: Entry[]) => (
    <ListAndPane
      items={items}
      label={t("mk.news.title")}
      top={top}
      renderRow={(e, ctx) => <EntryRow e={e} ctx={ctx} />}
      renderPane={(e) => <EntryPane e={e} />}
    />
  );
  return tab === "archive" ? (
    <ArchiveFrame asOf={news.as_of} query={query} frame={frame} />
  ) : (
    <TodayGate news={news} order={order} frame={frame} />
  );
}

function ArchiveFrame({
  asOf,
  query,
  frame,
}: {
  asOf: string | null;
  query: string;
  frame: (items: Entry[]) => ReactNode;
}) {
  const t = useWords();
  const archive = useArchive(asOf, query);
  return <>{frame(archiveEntries(archive, query, t))}</>;
}

function TodayGate({
  news,
  order,
  frame,
}: {
  news: MarketNews;
  order: Order;
  frame: (items: Entry[]) => ReactNode;
}) {
  const t = useWords();
  const { rows, pending } = useStockRows();
  if (pending)
    return frame([line("loading", "yours", "", t("panes.loading"), undefined, "news-loading")]);
  return (
    <OwnerGate list={rows}>
      {(owner) => <TodayFrame news={news} owner={owner} rows={rows} order={order} frame={frame} />}
    </OwnerGate>
  );
}

function TodayFrame({
  news,
  owner,
  rows,
  order,
  frame,
}: {
  news: MarketNews;
  owner: OwnerData;
  rows: readonly StockListRow[];
  order: Order;
  frame: (items: Entry[]) => ReactNode;
}) {
  const t = useWords();
  const items = useMemo(
    () => todayEntries(news, owner, rows, order, t),
    [news, owner, rows, order, t],
  );
  return <>{frame(items)}</>;
}

const EMPTY: MarketNews = { as_of: null, ranked_at: "", stories: [], sectors: {} };

function Body({ news }: { news: MarketNews | undefined }) {
  const t = useWords();
  const [tab, setTab] = useState<Tab>("today");
  const [order, setOrder] = useState<Order>("ranked");
  const [query, setQuery] = useState("");
  const seg = (on: boolean, label: string, pick: () => void) => (
    <button type="button" aria-pressed={on} onClick={pick}>
      {label}
    </button>
  );
  const top = (
    <>
      <div className="mk-tools">
        <div className="mk-seg" role="toolbar" aria-label={t("mk.news.part")}>
          {seg(tab === "today", t("mk.news.tab.today"), () => setTab("today"))}
          {seg(tab === "archive", t("mk.news.tab.archive"), () => setTab("archive"))}
        </div>
        {tab === "today" ? (
          <div className="mk-seg" role="toolbar" aria-label={t("mk.news.order")}>
            {seg(order === "ranked", t("mk.news.ranked"), () => setOrder("ranked"))}
            {seg(order === "latest", t("mk.news.latest"), () => setOrder("latest"))}
          </div>
        ) : (
          <input
            className="mk-search"
            type="search"
            value={query}
            placeholder={t("mk.news.archive.search")}
            aria-label={t("mk.news.archive.search")}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
      </div>
    </>
  );
  return (
    <>
      <Workbench news={news ?? EMPTY} tab={tab} order={order} query={query} top={top} />
      <Toast />
    </>
  );
}
export function NewsSection() {
  const t = useWords();
  const latest = useOverlay(NEWS_LATEST_OVERLAY, NewsLatest);
  const shown = (d: MarketPayload) => newerNews(d.body.sections.news, latest);
  return (
    <Pane<MarketPayload>
      id="news"
      title={t("mk.news.title")}
      screen="market"
      bare
      updatedAt={(d) => shown(d)?.ranked_at ?? null}
      windowHours={48}
    >
      {(d) => <Body news={shown(d)} />}
    </Pane>
  );
}

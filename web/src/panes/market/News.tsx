// Market & News, the news part (L1): one card per stock we hold or watch with up to 3 two-line stories, then India and World as feeds.
// "Strongest first" (default) or "Latest" orders every list; each list says which. Stories older than 2 trading days are in the Archive
// tab. An empty section shows one short line and stays. Every 15 minutes in market hours the refresh writes the latest-news overlay;
// the pane shows it when it is newer than the screen's own section, and its chip says when the list was last updated.
import {
  type MarketNews,
  type MarketPayload,
  NEWS_LATEST_OVERLAY,
  NewsLatest,
  type OwnerData,
  ownerLens,
  type StockListRow,
  type StoryStock,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { dayMove, money, pct, shortDay } from "../../format";
import { Pane, readScreenKept } from "../../panekit";
import { useOverlay } from "../../panekit/overlay";
import { useWords } from "../../words";
import { OwnerGate } from "../_kit/OwnerGate";
import { StockLink } from "../_kit/StockLink";
import { verdictOf } from "../_kit/stockbits";
import { ArchiveList } from "./Archive";
import {
  bigStoryId,
  feedStories,
  isArchived,
  type Order,
  type StockCard,
  stockCards,
} from "./newsview";
import { CardStoryRow, FeedStoryRow } from "./Story";

const NO_ROWS: StockListRow[] = [];
/** A card shows this many stories, then "+N more". */
const CARD_STORIES = 3;

/** The news to show: the latest-news overlay when it was made at or after the screen's section, else the screen's. */
export function newerNews(
  screen: MarketNews | undefined,
  overlay: MarketNews | null | undefined,
): MarketNews | undefined {
  if (!overlay) return screen;
  if (!screen) return overlay;
  return Date.parse(overlay.ranked_at) >= Date.parse(screen.ranked_at) ? overlay : screen;
}

/** The public stock list the cards take their price, day move and call from; a failed read leaves the cards without them. */
function useStockRows() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["market-stock-rows"],
    queryFn: async () =>
      (await readScreenKept(qc, "watchlist")).body.sections.stocks?.stocks ?? NO_ROWS,
    retry: false,
  });
  return { rows: q.data ?? NO_ROWS, pending: q.isPending };
}

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mk-sec" data-testid={id}>
      <h3>{title}</h3>
      {note ? (
        <p className="mk-order" data-testid={id === "yours" ? "order-note" : "feed-order"}>
          {note}
        </p>
      ) : null}
      {children}
    </section>
  );
}

function Card({ c }: { c: StockCard }) {
  const t = useWords();
  const row = c.row;
  const move = row ? dayMove(row.price, row.prev_close) : null;
  const verdict = verdictOf(row?.verdict);
  const shown = c.stories.slice(0, CARD_STORIES);
  const big = bigStoryId(c.stories.map((x) => x.story));
  return (
    <li className={`mk-scard ${c.role}`} data-testid="stock-card">
      <StockLink
        symbol={c.symbol}
        className="mk-shead"
        label={t("mk.news.open").replace("{name}", c.name)}
      >
        <b className="mk-sname" data-testid="stock-name">
          {c.name}
        </b>
        <span className={`mk-role ${c.role}`}>{t(`mk.news.role.${c.role}`)}</span>
        {verdict ? (
          <span className={`mk-verdict ${verdict}`}>{t(`stock.verdict.${verdict}`)}</span>
        ) : null}
        <span className="mk-grow" />
        {row ? <b className="num mk-price">{money(row.price, 2)}</b> : null}
        {move === null ? null : (
          <b className={`num mk-move ${move >= 0 ? "up" : "dn"}`}>{pct(move)}</b>
        )}
      </StockLink>
      {shown.length ? (
        <ul className="mk-stories">
          {shown.map((x) => (
            <CardStoryRow
              key={x.story.id}
              s={x.story}
              direction={x.direction}
              big={x.story.id === big}
            />
          ))}
        </ul>
      ) : (
        <p className="mk-none">{t("mk.news.none.stock")}</p>
      )}
      {c.stories.length > CARD_STORIES ? (
        <p className="mk-more">
          {t("mk.news.more").replace("{n}", String(c.stories.length - CARD_STORIES))}
        </p>
      ) : null}
    </li>
  );
}

function Feed({
  region,
  news,
  owner,
  order,
}: {
  region: "india" | "world";
  news: MarketNews;
  owner: OwnerData;
  order: Order;
}) {
  const t = useWords();
  const lens = ownerLens(owner);
  const ranked = feedStories(news.stories, region, owner, news.sectors, order);
  const big = bigStoryId(ranked.map((r) => r.story));
  const regionWord = t(`mk.news.${region}`);
  const isOurs = (x: StoryStock) => lens.heldQuantity(x) !== null || lens.isWatched(x);
  return (
    <Section id={`feed-${region}`} title={regionWord} note={t(`mk.news.order.${order}`)}>
      {ranked.length === 0 ? (
        <p className="mk-none">{t(`mk.news.none.${region}`)}</p>
      ) : (
        <ul className="mk-stories">
          {ranked.map((r) => (
            <FeedStoryRow
              key={r.story.id}
              s={r.story}
              region={regionWord}
              ours={r.story.stocks.filter(isOurs)}
              roleOf={(x) => (lens.heldQuantity(x) !== null ? "hold" : "watch")}
              big={r.story.id === big}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function Today({ news, order }: { news: MarketNews; order: Order }) {
  const t = useWords();
  const { rows, pending } = useStockRows();
  if (pending)
    return (
      <p className="pane-state loading" data-testid="news-loading">
        {t("panes.loading")}
      </p>
    );
  return (
    <OwnerGate list={rows}>
      {(owner) => <TodayBody news={news} order={order} owner={owner} rows={rows} />}
    </OwnerGate>
  );
}

function TodayBody({
  news,
  order,
  owner,
  rows,
}: {
  news: MarketNews;
  order: Order;
  owner: OwnerData;
  rows: readonly StockListRow[];
}) {
  const t = useWords();
  const fresh = useMemo(
    () => ({
      ...news,
      stories: news.as_of
        ? news.stories.filter((s) => !isArchived(s, news.as_of as string))
        : news.stories,
    }),
    [news],
  );
  const cards = stockCards(fresh.stories, owner, rows, order);
  return (
    <>
      <Section id="yours" title={t("mk.news.yours")} note={t(`mk.news.order.${order}`)}>
        {cards.length === 0 ? (
          <p className="mk-none">{t("mk.news.none.yours")}</p>
        ) : (
          <ul className="mk-cards">
            {cards.map((c) => (
              <Card key={c.isin ?? c.symbol} c={c} />
            ))}
          </ul>
        )}
      </Section>
      <Feed region="india" news={fresh} owner={owner} order={order} />
      <Feed region="world" news={fresh} owner={owner} order={order} />
    </>
  );
}

const EMPTY: MarketNews = { as_of: null, ranked_at: "", stories: [], sectors: {} };

function Body({ news }: { news: MarketNews | undefined }) {
  const t = useWords();
  const [tab, setTab] = useState<"today" | "archive">("today");
  const [order, setOrder] = useState<Order>("ranked");
  const [query, setQuery] = useState("");
  const seg = (on: boolean, label: string, pick: () => void) => (
    <button type="button" aria-pressed={on} onClick={pick}>
      {label}
    </button>
  );
  return (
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
      {news?.as_of ? (
        <p className="k-note" data-testid="news-asof">
          {t("mk.news.asOf").replace("{day}", `${shortDay(news.as_of)} ${news.as_of.slice(0, 4)}`)}
        </p>
      ) : null}
      {tab === "today" ? (
        <Today news={news ?? EMPTY} order={order} />
      ) : (
        <>
          <p className="mk-order">{t("mk.news.archive.sub")}</p>
          <ArchiveList asOf={news?.as_of ?? null} query={query} />
        </>
      )}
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
      updatedAt={(d) => shown(d)?.ranked_at ?? null}
      windowHours={48}
    >
      {(d) => <Body news={shown(d)} />}
    </Pane>
  );
}

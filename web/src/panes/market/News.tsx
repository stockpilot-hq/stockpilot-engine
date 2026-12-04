// Market & News, "Latest stories": one tile for each news story, newest first, with its picture, the story's link, its
// source and the stocks it names. Read from the Market payload, section `news` (the news_feed Job). Absent when no story is held.
import { type MarketPayload, type NewsStory, screenRoutes } from "@stockpilot/contract";
import { plainText, shortDay, stamp } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";
import { StockLink } from "../_kit/StockLink";

export function Story({ s }: { s: NewsStory }) {
  const t = useWords();
  return (
    <article className="mk-story card" data-testid="news-tile">
      {s.thumbnail ? <img className="mk-simg" src={s.thumbnail} alt="" loading="lazy" /> : null}
      <div className="mk-sbody">
        <p className="k-note mk-smeta">
          {s.source} · {stamp(s.published_at)}
          {s.source_count > 1 ? ` · ${t("mk.sources").replace("{n}", String(s.source_count))}` : ""}
        </p>
        <h3>
          <a href={s.link} target="_blank" rel="noopener noreferrer">
            {plainText(s.title)}
          </a>
        </h3>
        {s.stocks.length ? (
          <p className="mk-sstocks">
            {s.stocks.map((x) => (
              <StockLink key={x.symbol} symbol={x.symbol} className="k-pill">
                {x.name}
              </StockLink>
            ))}
          </p>
        ) : null}
      </div>
    </article>
  );
}

function Body({ d }: { d: MarketPayload }) {
  const t = useWords();
  const s = d.body.sections.news;
  if (!s?.as_of) return null;
  return (
    <>
      <p className="k-note" data-testid="news-asof">
        {t("mk.news.asOf").replace("{day}", `${shortDay(s.as_of)} ${s.as_of.slice(0, 4)}`)}
      </p>
      <div className="mk-stories">
        {s.stories.map((x) => (
          <Story key={x.id} s={x} />
        ))}
      </div>
    </>
  );
}

export function NewsSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="news"
      title={t("mk.news.title")}
      route={screenRoutes.marketPayload}
      updatedAt={(d) => d.body.sections.news?.stories[0]?.published_at ?? null}
      windowHours={48}
      isEmpty={(d) => !d.body.sections.news?.stories.length}
      hideWhenEmpty
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

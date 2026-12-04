// Market & News, "Latest stories": one tile for each news story, newest first, with its picture, the story's link, its
// source and the stocks it names. Read from the Market payload, section `news` (the news_feed Job). Absent when no story is held.
import {
  type MarketPayload,
  type NewsStory,
  type StoryStock,
  screenRoutes,
} from "@stockpilot/contract";
import { plainText, shortDay, stamp } from "../../format";
import { Pane } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { StockLink } from "../_kit/StockLink";

/** One stock's impact line on a story, in the reader's language: which way it moves the stock and why (Haiku's tag). */
export function ImpactLine({ x, named = true }: { x: StoryStock; named?: boolean }) {
  const t = useWords();
  const why = getLang() === "bn" ? x.why_bn : x.why_en;
  const tone = x.direction === "good" ? "better" : x.direction === "bad" ? "worse" : "";
  return (
    <span className="k-impact" data-testid="news-impact">
      <span className={`k-pill ${tone}`}>{t(`mk.news.dir.${x.direction}`)}</span>{" "}
      {named ? <b>{x.name}: </b> : null}
      {why}
    </span>
  );
}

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
        {s.stocks.length ? (
          <ul className="k-ul mk-simpact">
            {s.stocks.map((x) => (
              <li key={x.symbol}>
                <ImpactLine x={x} />
              </li>
            ))}
          </ul>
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

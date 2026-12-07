// Market & News: the news section of the market screen in three parts, your stocks, Indian market and world, each ranked best first by
// `newsSections` (closeness to the owner's stocks, source weight, agreement and fade). One tile for each story, with its picture, the
// story's link, its source and the stocks it names. A story that touches only a sector has a grey mark and no direction. Absent when
// no story is held.
import {
  type Closeness,
  type MarketPayload,
  type NewsStory,
  newsSections,
  type RankedStory,
  type StockListRow,
  type StoryStock,
} from "@stockpilot/contract";
import { plainText, shortDay, stamp } from "../../format";
import { Pane } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { OwnerGate } from "../_kit/OwnerGate";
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

/** A story that moves no listed stock but names a sector: a grey mark, never a direction. */
function SectorMark({ s }: { s: NewsStory }) {
  const t = useWords();
  if (s.stocks.length || !s.sector) return null;
  return (
    <p className="mk-smark">
      <span className="k-pill sector" data-testid="news-sector">
        {t("mk.news.sectorMark").replace("{sector}", s.sector)}
      </span>
    </p>
  );
}

export function Story({ s, closeness }: { s: NewsStory; closeness?: Closeness | null }) {
  const t = useWords();
  return (
    <article className="mk-story card" data-testid="news-tile">
      {s.thumbnail ? <img className="mk-simg" src={s.thumbnail} alt="" loading="lazy" /> : null}
      <div className="mk-sbody">
        <p className="k-note mk-smeta">
          {s.source} · {stamp(s.published_at)}
          {s.source_count > 1 ? ` · ${t("mk.sources").replace("{n}", String(s.source_count))}` : ""}
          {closeness ? ` · ${t(`mk.news.close.${closeness}`)}` : ""}
        </p>
        <h4>
          <a href={s.link} target="_blank" rel="noopener noreferrer">
            {plainText(s.title)}
          </a>
        </h4>
        <SectorMark s={s} />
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

const NO_STOCKS: StockListRow[] = [];
/** The three sections of a day's news, in the order they are drawn. */
export const PARTS = ["yours", "india", "world"] as const;

export function Part({ id, stories }: { id: (typeof PARTS)[number]; stories: RankedStory[] }) {
  const t = useWords();
  if (!stories.length) return null;
  return (
    <div className="mk-part" data-testid={`news-${id}`}>
      <h3 className="mk-sec">{t(`mk.news.${id}`)}</h3>
      <div className="mk-stories">
        {stories.map((r) => (
          <Story key={r.story.id} s={r.story} closeness={id === "yours" ? r.closeness : null} />
        ))}
      </div>
    </div>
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
      <OwnerGate list={NO_STOCKS}>
        {(owner) => {
          const parts = newsSections(s, owner);
          return PARTS.map((id) => <Part key={id} id={id} stories={parts[id]} />);
        }}
      </OwnerGate>
    </>
  );
}

export function NewsSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="news"
      title={t("mk.news.title")}
      screen="market"
      updatedAt={(d) => d.body.sections.news?.stories[0]?.published_at ?? null}
      windowHours={48}
      isEmpty={(d) => !d.body.sections.news?.stories.length}
      hideWhenEmpty
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

// The stories that name this stock (the news_tag Job's `news` section): the newest ten, and the older ones (up to 40 over half a year)
// behind one button. Anything older is in Market's Past news, by day. While none does, the section says so in one line.
import type { NewsStory } from "@stockpilot/contract";
import { useState } from "react";
import { plainText, shortDay, stamp } from "../../format";
import { Bannered } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import "../market/market.css"; // the meta line and direction chips the list rows use
import { Section, Titled } from "./Section";

/** Stories shown before the button (the approved pane shows six). */
const SHOWN = 6;

/** The pane's fuller row (RULES 25): the headline, a meta line (source, time, which way it moves this stock), then why it matters, 2 lines at most. */
function Story({ n, symbol }: { n: NewsStory; symbol: string }) {
  const t = useWords();
  const lang = getLang();
  const mine = n.stocks.find((x) => x.symbol === symbol);
  const why = mine ? (lang === "bn" ? mine.why_bn : mine.why_en) : "";
  return (
    <li className="sk-nr">
      <a className="sk-nt" href={n.link} target="_blank" rel="noreferrer noopener">
        {plainText(n.title)}
      </a>
      <p className="mk-meta">
        <span>{n.source}</span>
        <span>{stamp(n.published_at)}</span>
        {mine ? (
          <span className={`mk-dir ${mine.direction}`} data-testid="news-impact">
            {t(`mk.news.dir.${mine.direction}`)}
          </span>
        ) : null}
      </p>
      {why ? <p className="sk-nw">{why}</p> : null}
    </li>
  );
}

function Stories({ stories, symbol }: { stories: NewsStory[]; symbol: string }) {
  const t = useWords();
  const [all, setAll] = useState(false);
  const shown = all ? stories : stories.slice(0, SHOWN);
  const older = stories.length - shown.length;
  return (
    <>
      <ul className="sk-nl">
        {shown.map((n) => (
          <Story key={n.id} n={n} symbol={symbol} />
        ))}
      </ul>
      {older > 0 ? (
        <button type="button" className="k-newsmore" onClick={() => setAll(true)}>
          {t("stock.d.newsMore").replace("{n}", String(older))}
        </button>
      ) : null}
    </>
  );
}

function News({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Titled title={t("stock.newsH")}>
      <Section
        bare
        id="stock-news"
        title={t("stock.newsL")}
        symbol={symbol}
        updatedAt={(e) => e?.news?.stories[0]?.published_at ?? null}
        windowHours={72}
      >
        {(e) => {
          const stories = e?.news?.stories ?? [];
          const newest = stories[0]?.published_at ?? "";
          return stories.length === 0 ? (
            <p className="pane-state empty" data-testid="stock-news-none">
              {t("mk.news.none.stock")}
            </p>
          ) : (
            <>
              <p className="note" data-testid="stock-news-asof">
                {t("stock.d.newsAsOf").replace(
                  "{day}",
                  `${shortDay(newest)} ${newest.slice(0, 4)}`,
                )}
              </p>
              <Stories stories={stories} symbol={symbol} />
            </>
          );
        }}
      </Section>
    </Titled>
  );
}

export function NewsSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="news" quiet>
      <News symbol={symbol} />
    </Bannered>
  );
}

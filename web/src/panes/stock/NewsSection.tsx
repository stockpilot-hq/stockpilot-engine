// The stories that name this stock (the news_tag Job's `news` section): the newest ten, and the older ones (up to 40 over half a year)
// behind one button. Anything older is in Market's Past news, by day. Absent, title and all, while none does.
import type { NewsStory } from "@stockpilot/contract";
import { useState } from "react";
import { plainText, shortDay, stamp } from "../../format";
import { Bannered } from "../../panekit";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { ImpactLine } from "../market/ImpactLine";
import { Section } from "./Section";
import { useStockEntry } from "./useStockEntry";

/** Stories shown before the button. */
const SHOWN = 10;

function Story({ n, symbol }: { n: NewsStory; symbol: string }) {
  return (
    <li className="k-news">
      <span>
        <a href={n.link} target="_blank" rel="noreferrer noopener">
          <b>{plainText(n.title)}</b>
        </a>
        <span className="k-note">
          {" "}
          {n.source} · {stamp(n.published_at)}
        </span>
        {n.stocks
          .filter((x) => x.symbol === symbol)
          .map((x) => (
            <span key={x.symbol} className="k-note k-newsimpact">
              <br />
              <ImpactLine x={x} named={false} />
            </span>
          ))}
      </span>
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
      <ul className="k-ul k-newslist">
        {shown.map((n) => (
          <Story key={n.id} n={n} symbol={symbol} />
        ))}
      </ul>
      {older > 0 ? (
        <button type="button" className="k-newsmore" onClick={() => setAll(true)}>
          {t("stock.d.newsOlder").replace("{n}", String(older))}
        </button>
      ) : null}
    </>
  );
}

function News({ symbol }: { symbol: string }) {
  const t = useWords();
  const news = useStockEntry(symbol)?.news;
  if (!news) return null;
  const newest = news.stories[0]?.published_at ?? "";
  return (
    <Sec icon="news" title={t("stock.newsL")}>
      <Section
        bare
        id="stock-news"
        title={t("stock.newsL")}
        symbol={symbol}
        updatedAt={(e) => e?.news?.stories[0]?.published_at ?? null}
        windowHours={72}
      >
        {(e) => (
          <>
            <p className="note" data-testid="stock-news-asof">
              {t("stock.d.newsAsOf").replace("{day}", `${shortDay(newest)} ${newest.slice(0, 4)}`)}
            </p>
            <Stories stories={e?.news?.stories ?? []} symbol={symbol} />
          </>
        )}
      </Section>
    </Sec>
  );
}

export function NewsSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="news" quiet>
      <News symbol={symbol} />
    </Bannered>
  );
}

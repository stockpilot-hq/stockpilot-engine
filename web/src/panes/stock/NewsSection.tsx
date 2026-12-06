// The stories that name this stock (the news_feed Job's `news` section). Absent, title and all, while none does.
import { plainText, shortDay, stamp } from "../../format";
import { Bannered } from "../../panekit";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { ImpactLine } from "../market/News";
import { Section } from "./Section";
import { useStockEntry } from "./useStockEntry";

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
            <ul className="k-ul k-newslist">
              {e?.news?.stories.map((n) => (
                <li key={n.id} className="k-news">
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
              ))}
            </ul>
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

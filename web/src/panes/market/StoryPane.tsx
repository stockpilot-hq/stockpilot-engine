// The pane of a story picked in India, World or the Archive: where it is from, the headline, the link out to the full story, and for each
// stock it names the direction and the "why it matters" line. A card's own headline shows its stock instead (the stock pane lists the story).
import type { NewsStory } from "@stockpilot/contract";
import { plainText } from "../../format";
import { getLang } from "../../theme/theme";
import { useT, v } from "../../words";
import { StockLink } from "../_kit/StockLink";

export function StoryPane({ s }: { s: NewsStory }) {
  const t = useT();
  const region = t(s.region === "world" ? "mk.news.world" : "mk.news.india");
  const topic = s.sector ?? t(`mk.news.kind.${s.kind}`);
  return (
    <article className="mk-spane" data-testid="story-pane">
      <p className="mk-label">{`${region} · ${topic}`}</p>
      <h2>{plainText(s.title)}</h2>
      <p className="mk-meta">
        <span>{s.source}</span>
        <span>{t("fig.dayTime", { v: v.dayTime(s.published_at) })}</span>
        {s.source_count > 1 ? (
          <span>{t("mk.news.sources", { n: v.count(s.source_count) })}</span>
        ) : null}
      </p>
      <p>
        <a className="mk-out" href={s.link} target="_blank" rel="noopener noreferrer">
          {t("mk.news.read")}
        </a>
      </p>
      {s.stocks.length === 0 ? (
        <p className="mk-none">{t("mk.news.noStock")}</p>
      ) : (
        <ul className="mk-why">
          {s.stocks.map((x) => (
            <li key={x.symbol}>
              <StockLink symbol={x.symbol} className="mk-chip">
                {x.name}
              </StockLink>{" "}
              <span className={`mk-dir ${x.direction}`}>{t(`mk.news.dir.${x.direction}`)}</span>
              <p>{getLang() === "bn" ? x.why_bn : x.why_en}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

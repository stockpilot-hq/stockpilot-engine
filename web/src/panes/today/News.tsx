// Today, "In the news": the stocks we hold or watch that a news story names, strongest story first, at most 12 (`inTheNews`). Each row
// gives the stock, which way the story moves it and why, and the headline with its source. With none, the section is not shown.
import type { InTheNewsRow } from "@stockpilot/contract";
import { plainText, stamp } from "../../format";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { StockLink } from "../_kit/StockLink";

function Row({ r }: { r: InTheNewsRow }) {
  const t = useWords();
  const why = getLang() === "bn" ? r.stock.why_bn : r.stock.why_en;
  const tone = r.stock.direction === "good" ? "better" : r.stock.direction === "bad" ? "worse" : "";
  return (
    <li className="td-news" data-testid="inthenews-row">
      <p className="td-news-head">
        <StockLink symbol={r.symbol}>
          <b>{r.name}</b>
        </StockLink>{" "}
        <span className={`k-pill ${tone}`}>{t(`mk.news.dir.${r.stock.direction}`)}</span>
      </p>
      <p>{why}</p>
      <p className="k-note">
        <a href={r.story.link} target="_blank" rel="noopener noreferrer">
          {plainText(r.story.title)}
        </a>{" "}
        · {r.story.source} · {stamp(r.story.published_at)}
      </p>
    </li>
  );
}

export function InTheNewsSection({ rows }: { rows: InTheNewsRow[] }) {
  const t = useWords();
  if (rows.length === 0) return null;
  return (
    <section className="pane td-newsbox" data-pane="in-the-news">
      <h2 className="k-eyebrow">{t("today.news.title")}</h2>
      <ul className="td-newslist">
        {rows.map((r) => (
          <Row key={r.symbol} r={r} />
        ))}
      </ul>
    </section>
  );
}

// One stock's impact line on a story, in the reader's language: which way it moves the stock and why (Haiku's tag).
import type { StoryStock } from "@stockpilot/contract";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";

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

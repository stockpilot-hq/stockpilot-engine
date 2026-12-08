// Market & news: the collapsible market card, then the news list. Every list states its order, and a section with no data
// shows one short line instead of disappearing.
import type { Pane as PaneDef } from "../../areas";
import { useWords } from "../../words";
import { useOwnerData } from "../_kit/ownerData";
import { MarketCard } from "./MarketCard";
import { NewsSection } from "./News";
import "./market.css";
import { meta } from "./meta";

function MarketScreen() {
  const t = useWords();
  useOwnerData(); // starts beside the screen read; the news list shares its answer
  return (
    <section className="mk">
      <header className="k-head">
        <p className="k-eyebrow">{t("market.market")}</p>
        <h1>{t("mk.title")}</h1>
        <p>{t("mk.sub")}</p>
      </header>
      <MarketCard />
      <NewsSection />
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: MarketScreen };
export default pane;

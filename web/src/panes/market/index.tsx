// Market & news (RULES 1-3): the collapsible market card under the top bar, then the workbench in the shared list frame (`ListFrame`, 30 / 70): the
// news list and the stock or story pane, each scrolling on its own. Every list states its order, and a section with no data shows one short line instead of disappearing.
import type { Pane as PaneDef } from "../../areas";
import { PageHead } from "../../shell/PageHead";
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
      <PageHead eyebrow={t("mk.title")} title={t("mk.headline")} />
      <MarketCard />
      <NewsSection />
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: MarketScreen };
export default pane;

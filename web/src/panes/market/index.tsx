// Market & news: the latest stories as tiles with the stocks each one names, beside the indices, flows, movers and sector
// mood. Every section reads the market screen; a section with no data is absent, and no section stands in for data that
// does not exist.
import type { Pane as PaneDef } from "../../areas";
import { useWords } from "../../words";
import { useOwnerData } from "../_kit/ownerData";
import { ArchiveSection } from "./Archive";
import { FlowsSection } from "./Flows";
import { IndicesSection } from "./Indices";
import { MoversSection } from "./Movers";
import { NewsSection } from "./News";
import { SectorSection } from "./Sector";
import "./market.css";
import { meta } from "./meta";

function MarketScreen() {
  const t = useWords();
  useOwnerData(); // starts beside the screen read; the news section shares its answer
  return (
    <section className="mk">
      <header className="k-head">
        <p className="k-eyebrow">{t("market.market")}</p>
        <h1>{t("mk.title")}</h1>
        <p>{t("mk.sub")}</p>
      </header>
      <div className="mk-grid">
        <div className="mk-main">
          <NewsSection />
          <ArchiveSection />
        </div>
        <aside className="mk-side">
          <IndicesSection />
          <FlowsSection />
          <MoversSection />
          <SectorSection />
        </aside>
      </div>
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: MarketScreen };
export default pane;

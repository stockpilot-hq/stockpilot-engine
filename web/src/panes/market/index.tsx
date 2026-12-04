// Market & news: the latest stories as tiles with the stocks each one names, beside the indices, flows, movers and sector
// mood. Every section reads the market payload; a section with no data is absent.
// Big-fund money and exposure per holding sit behind their own banners (`banner.market.<section>`)
// and say so plainly until their data lands.
import type { Pane as PaneDef } from "../../areas";
import { Bannered } from "../../panekit";
import { useWords } from "../../words";
import { FlowsSection } from "./Flows";
import { IndicesSection } from "./Indices";
import { MoversSection } from "./Movers";
import { NewsSection } from "./News";
import { SectorSection } from "./Sector";
import "./market.css";
import { meta } from "./meta";

/** A section that has no data source yet: behind its own banner flag, and honest when it is on. */
function Later({ section, title, body }: { section: string; title: string; body: string }) {
  return (
    <Bannered screen="market" section={section}>
      <section className="pane" data-pane={`market-${section}`}>
        <h2>{title}</h2>
        <p className="pane-state empty" data-testid={`market-${section}-empty`}>
          {body}
        </p>
      </section>
    </Bannered>
  );
}

function MarketScreen() {
  const t = useWords();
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
        </div>
        <aside className="mk-side">
          <IndicesSection />
          <FlowsSection />
          <MoversSection />
          <SectorSection />
          <Later section="funds" title={t("market.mFlows")} body={t("mk.fundsLater")} />
          <Later section="exposure" title={t("v3.exposure")} body={t("mk.exposureLater")} />
        </aside>
      </div>
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: MarketScreen };
export default pane;

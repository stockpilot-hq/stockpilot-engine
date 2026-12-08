// Is the price fair? The price-to-earnings figure against the stock's own past quarter ends and against its sector (the valuation
// Part of the fundamentals Job). Absent, title and all, unless a source answered for it.
import type { StockValuation } from "@stockpilot/contract";
import { shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { atClose, Section } from "./Section";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;

function Card({ v }: { v: StockValuation }) {
  const t = useWords();
  return (
    <div data-testid="stock-valuation">
      <p>
        <b className="num">{fill(t("stock.v.pe"), { pe: v.pe.toFixed(0) })}</b>
      </p>
      {v.own && v.vs_own ? (
        <p data-testid="stock-valuation-own">
          {fill(t(`stock.v.own.${v.vs_own}`), {
            median: v.own.median.toFixed(0),
            years: v.own.years.toFixed(0),
          })}
        </p>
      ) : null}
      {v.sector && v.vs_sector ? (
        <p data-testid="stock-valuation-sector">
          {fill(t(`stock.v.sector.${v.vs_sector}`), {
            name: v.sector.name,
            median: v.sector.median.toFixed(0),
            peers: String(v.sector.peers),
          })}
        </p>
      ) : null}
      <p className="note">
        {fill(t(v.stale ? "stock.n.older" : "stock.n.asOf"), { day: dayYear(v.as_of) })}
      </p>
    </div>
  );
}

function Valuation({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Sec icon="facts" title={t("stock.valuationH")} sub={t("stock.valuationP")}>
      <Section
        bare
        id="stock-valuation-pane"
        title={t("stock.valuationH")}
        symbol={symbol}
        updatedAt={(e) => (e?.valuation ? atClose(e.valuation.as_of) : null)}
        windowHours={24 * 10}
      >
        {(e) =>
          e?.valuation ? (
            <Card v={e.valuation} />
          ) : (
            <p className="pane-state empty" data-testid="stock-valuation-none">
              {t("stock.none.valuation")}
            </p>
          )
        }
      </Section>
    </Sec>
  );
}

export function ValuationSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="valuation" quiet>
      <Valuation symbol={symbol} />
    </Bannered>
  );
}

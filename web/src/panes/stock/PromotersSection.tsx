// How much of the company its promoters hold, quarter by quarter (the shareholding Job's `promoters` Part): a step line (only if the share moved) over up to
// eight quarters and one plain sentence. Absent, title and all, while the exchange has no filing for the stock.
import type { StockPromoters } from "@stockpilot/contract";
import { shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";
import { isCompany } from "./company";
import { atClose, Section, Titled } from "./Section";
import { useStockEntry } from "./useStockEntry";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;
const W = 240;
const H = 56;

/** Step-line points over the quarters: each share holds until the next quarter's, the line filling the box between its own low and high. */
export function stepPoints(values: number[]): string {
  if (values.length === 0) return "";
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo;
  const y = (v: number) => (span === 0 ? H / 2 : H - 4 - ((v - lo) / span) * (H - 8)).toFixed(1);
  const step = values.length > 1 ? W / (values.length - 1) : W;
  return values
    .flatMap((v, i) => {
      const x = (i * step).toFixed(1);
      const before = values[i - 1];
      return before === undefined ? [`${x},${y(v)}`] : [`${x},${y(before)}`, `${x},${y(v)}`];
    })
    .join(" ");
}

function Card({ p }: { p: StockPromoters }) {
  const t = useWords();
  const now = p.quarters[p.quarters.length - 1];
  if (!now) return null;
  const change =
    p.change_pp == null
      ? t("stock.p.one")
      : p.change_pp === 0
        ? t("stock.p.flat")
        : fill(t(p.change_pp > 0 ? "stock.p.up" : "stock.p.down"), {
            n: Math.abs(p.change_pp).toFixed(1),
          });
  return (
    <div data-testid="stock-promoters">
      <p>
        <b className="num">
          {fill(t("stock.p.now"), { p: now.promoter_pct.toFixed(1), day: dayYear(now.period_end) })}
        </b>{" "}
        {change}
      </p>
      {new Set(p.quarters.map((q) => q.promoter_pct)).size > 1 ? (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="sk-step"
          role="img"
          aria-label={t("stock.p.chart")}
          data-testid="stock-promoters-line"
        >
          <title>{t("stock.p.chart")}</title>
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            points={stepPoints(p.quarters.map((q) => q.promoter_pct))}
          />
        </svg>
      ) : null}
      <ul className="sk-quarters num">
        {p.quarters.map((q) => (
          <li key={q.period_end}>
            <span>{dayYear(q.period_end)}</span> <b>{q.promoter_pct.toFixed(1)}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Promoters({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Titled title={t("stock.promotersH")}>
      <Section
        bare
        id="stock-promoters-pane"
        title={t("stock.promotersH")}
        symbol={symbol}
        updatedAt={(e) => (e?.promoters ? atClose(e.promoters.as_of) : null)}
        windowHours={24 * 120}
      >
        {(e) =>
          e?.promoters ? (
            <Card p={e.promoters} />
          ) : (
            <p className="pane-state empty" data-testid="stock-promoters-none">
              {t("stock.none.promoters")}
            </p>
          )
        }
      </Section>
    </Titled>
  );
}

export function PromotersSection({ symbol }: { symbol: string }) {
  if (!isCompany(useStockEntry(symbol))) return null; // an ETF has no promoters: the section is left out whole, not drawn empty
  return (
    <Bannered screen="stock" section="promoters" quiet>
      <Promoters symbol={symbol} />
    </Bannered>
  );
}

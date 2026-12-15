// How much of the company its promoters hold, quarter by quarter (the shareholding Job's `promoters` Part): a step line (only if the share moved) over up to
// eight quarters and one plain sentence. Absent, title and all, while the exchange has no filing for the stock.
import type { StockPromoters } from "@stockpilot/contract";
import { Bannered } from "../../panekit";
import { useT, v } from "../../words";
import { isCompany } from "./company";
import { Section, Titled } from "./Section";
import { useStockEntry } from "./useStockEntry";

const W = 240;
const H = 56;
const tenth = (n: number) => Math.round(n * 10) / 10;

/** Step-line points over the quarters: each share holds until the next quarter's, the line filling the box between its own low and high. */
export function stepPoints(values: number[]): string {
  if (values.length === 0) return "";
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo;
  const y = (n: number) => tenth(span === 0 ? H / 2 : H - 4 - ((n - lo) / span) * (H - 8));
  const step = values.length > 1 ? W / (values.length - 1) : W;
  return values
    .flatMap((n, i) => {
      const x = tenth(i * step);
      const before = values[i - 1];
      return before === undefined ? [`${x},${y(n)}`] : [`${x},${y(before)}`, `${x},${y(n)}`];
    })
    .join(" ");
}

function Card({ p }: { p: StockPromoters }) {
  const t = useT();
  const now = p.quarters[p.quarters.length - 1];
  if (!now) return null;
  const change =
    p.change_pp == null
      ? t("stock.p.one")
      : p.change_pp === 0
        ? t("stock.p.flat")
        : t(p.change_pp > 0 ? "stock.p.up" : "stock.p.down", {
            n: v.num(Math.abs(p.change_pp), 1),
          });
  return (
    <div data-testid="stock-promoters">
      <p>
        <b className="num">
          {t("stock.p.now", {
            p: v.pct(now.promoter_pct),
            day: v.day(now.period_end, { year: true }),
          })}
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
            <span>{t("fig.day", { v: v.day(q.period_end, { year: true }) })}</span>{" "}
            <b>{t("fig.pct", { v: v.pct(q.promoter_pct) })}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Promoters({ symbol }: { symbol: string }) {
  const t = useT();
  return (
    <Titled title={t("stock.promotersH")}>
      <Section
        bare
        id="stock-promoters-pane"
        title={t("stock.promotersH")}
        symbol={symbol}
        updatedAt={(e) => e?.promoters?.as_of}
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

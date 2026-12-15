// The stock's filed quarters and what its price means against them (the results Job's `results` Part): the plain sentences
// first, then the quarters newest first. While the stock has no filing the section says so in one line.
import { Bannered } from "../../panekit";
import { getLang } from "../../theme/theme";
import { type T, useT, v } from "../../words";
import { isCompany } from "./company";
import { Section, Titled } from "./Section";
import { useStockEntry } from "./useStockEntry";

const crore = (n: number | null, t: T) =>
  n === null ? t("stock.na.fig") : t("fig.num", { v: v.num(n) });

function Results({ symbol }: { symbol: string }) {
  const t = useT();
  const lang = getLang();
  return (
    <Titled title={t("stock.resultsH")}>
      <Section
        bare
        id="stock-results"
        title={t("stock.resultsH")}
        symbol={symbol}
        updatedAt={(e) => e?.results?.as_of}
        windowHours={72}
      >
        {(e) => {
          const r = e?.results;
          if (!r)
            return (
              <p className="pane-state empty" data-testid="stock-results-none">
                {t("stock.none.results")}
              </p>
            );
          const latest = r.quarters[0];
          return (
            <>
              {r.sentences.length ? (
                <ul className="k-ul" data-testid="stock-results-say">
                  {r.sentences.map((s) => (
                    <li key={s.key}>{s[lang] || s.en}</li>
                  ))}
                </ul>
              ) : null}
              <div className="k-scroll">
                <table className="k-table k-raw" data-testid="stock-results-table">
                  <thead>
                    <tr>
                      <th>{t("stock.res.quarter")}</th>
                      <th className="r">{t("stock.res.revenue")}</th>
                      <th className="r">{t("stock.res.profit")}</th>
                      <th className="r">{t("stock.res.eps")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.quarters.map((q) => (
                      <tr key={q.period_end}>
                        <td>{t("fig.day", { v: v.day(q.period_end, { year: true }) })}</td>
                        <td className="r num">{crore(q.revenue_cr, t)}</td>
                        <td className="r num">{crore(q.profit_cr, t)}</td>
                        <td className="r num">
                          {q.eps === null
                            ? t("stock.na.fig")
                            : t("fig.num", { v: v.num(q.eps, 2) })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note" data-testid="stock-results-asof">
                {t("stock.d.resAsOf", {
                  q: v.day(latest?.period_end ?? r.as_of, { year: true }),
                  f: v.day(latest?.filed_on ?? r.as_of, { year: true }),
                  p: v.day(r.valuation?.price_on ?? r.as_of, { year: true }),
                })}
              </p>
            </>
          );
        }}
      </Section>
    </Titled>
  );
}

export function ResultsSection({ symbol }: { symbol: string }) {
  if (!isCompany(useStockEntry(symbol))) return null; // an ETF has no results: the section is left out whole, not drawn empty
  return (
    <Bannered screen="stock" section="results" quiet>
      <Results symbol={symbol} />
    </Bannered>
  );
}

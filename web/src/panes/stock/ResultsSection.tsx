// The stock's filed quarters and what its price means against them (the results Job's `results` Part): the plain sentences
// first, then the quarters newest first. While the stock has no filing the section says so in one line.
import { shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { isCompany } from "./company";
import { atClose, Section, Titled } from "./Section";
import { useStockEntry } from "./useStockEntry";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;
const crore = (v: number | null, t: (k: string) => string) =>
  v === null ? t("stock.na.fig") : v.toLocaleString("en-IN", { maximumFractionDigits: 0 });

function Results({ symbol }: { symbol: string }) {
  const t = useWords();
  const lang = getLang();
  return (
    <Titled title={t("stock.resultsH")}>
      <Section
        bare
        id="stock-results"
        title={t("stock.resultsH")}
        symbol={symbol}
        updatedAt={(e) => (e?.results ? atClose(e.results.as_of) : null)}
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
                        <td>{dayYear(q.period_end)}</td>
                        <td className="r num">{crore(q.revenue_cr, t)}</td>
                        <td className="r num">{crore(q.profit_cr, t)}</td>
                        <td className="r num">
                          {q.eps === null ? t("stock.na.fig") : q.eps.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note" data-testid="stock-results-asof">
                {t("stock.d.resAsOf")
                  .replace("{q}", dayYear(latest?.period_end ?? r.as_of))
                  .replace("{f}", dayYear(latest?.filed_on ?? r.as_of))
                  .replace("{p}", dayYear(r.valuation?.price_on ?? r.as_of))}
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

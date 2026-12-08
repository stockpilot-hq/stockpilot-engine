// What the company is: one sentence about it, its sector and industry and the share held by promoters and insiders (the
// fundamentals Job's `facts` Part). Absent, title and all, while the stock has none.
import { shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { Section } from "./Section";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;

function Facts({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Sec icon="facts" title={t("stock.factsH")} sub={t("stock.factsP")}>
      <Section
        bare
        id="stock-facts"
        title={t("stock.factsH")}
        symbol={symbol}
        updatedAt={(e) => (e?.facts ? `${e.facts.as_of}T15:30:00+05:30` : null)}
        windowHours={24 * 10}
      >
        {(e) => {
          const f = e?.facts;
          if (!f)
            return (
              <p className="pane-state empty" data-testid="stock-facts-none">
                {t("stock.none.facts")}
              </p>
            );
          const rows: [string, string][] = [
            [t("stock.f.sector"), f.sector ?? ""],
            [t("stock.f.industry"), f.industry ?? ""],
            [t("stock.f.insiders"), f.insiders_pct == null ? "" : `${f.insiders_pct.toFixed(0)}%`],
          ];
          return (
            <div data-testid="stock-facts">
              {f.about ? <p>{f.about}</p> : null}
              <dl className="sk-nums">
                {rows
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="sk-num">
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </dl>
              <p className="note">{fill(t("stock.f.asOf"), { day: dayYear(f.as_of) })}</p>
            </div>
          );
        }}
      </Section>
    </Sec>
  );
}

export function FactsSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="facts" quiet>
      <Facts symbol={symbol} />
    </Bannered>
  );
}

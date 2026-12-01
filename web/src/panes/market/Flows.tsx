// Market, "Institutional flows": what foreign investors (FII) and Indian funds (DII) bought, sold and netted in cash on the
// latest saved day, and the net of the last 20 days. NSE gives only the latest day, so the history starts at the first saved
// day and a day we never saved is named, never shown as zero. Read from the Market payload, section `flows`.
import { type FlowAmounts, type MarketPayload, screenRoutes } from "@stockpilot/contract";
import { shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";

const crore = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${crore(Math.abs(v))}`;
const dayText = (d: string | null) => (d ? `${shortDay(d)} ${d.slice(0, 4)}` : "");

function Net({ v }: { v: number }) {
  return <span className={`num ${v >= 0 ? "up" : "dn"}`}>{signed(v)}</span>;
}

function Body({ d }: { d: MarketPayload }) {
  const t = useWords();
  const s = d.body.sections.flows;
  if (!s || s.days.length === 0)
    return (
      <p className="k-note" data-testid="flows-empty">
        {t("mk.flows.empty")}
      </p>
    );
  const [today, ...earlier] = s.days;
  if (!today) return null;
  const rows: [string, FlowAmounts][] = [
    [t("mk.flows.fii"), today.fii],
    [t("mk.flows.dii"), today.dii],
  ];
  return (
    <div className="mk-idx">
      <p className="k-note" data-testid="flows-asof">
        {t("mk.flows.asOf").replace("{day}", dayText(s.as_of)).replace("{since}", dayText(s.since))}
      </p>
      {s.missing_days.length > 0 ? (
        <p className="pane-state stale" data-testid="flows-missing">
          {t("mk.flows.missing").replace("{days}", s.missing_days.map(shortDay).join(", "))}
        </p>
      ) : null}
      <table className="mk-table" data-testid="flows-today">
        <caption className="k-note">{t("mk.flows.unit")}</caption>
        <thead>
          <tr>
            <td />
            <td>{t("mk.flows.buy")}</td>
            <td>{t("mk.flows.sell")}</td>
            <td>{t("mk.flows.net")}</td>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td className="num">{crore(a.buy)}</td>
              <td className="num">{crore(a.sell)}</td>
              <td>
                <Net v={a.net} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {earlier.length > 0 ? (
        <details>
          <summary>{t("mk.flows.history").replace("{n}", String(s.days.length))}</summary>
          <table className="mk-table" data-testid="flows-history">
            <thead>
              <tr>
                <td />
                <td>FII</td>
                <td>DII</td>
              </tr>
            </thead>
            <tbody>
              {s.days.map((x) => (
                <tr key={x.date}>
                  <th scope="row">{shortDay(x.date)}</th>
                  <td>
                    <Net v={x.fii.net} />
                  </td>
                  <td>
                    <Net v={x.dii.net} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

export function FlowsSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="flows"
      title={t("mk.flows.title")}
      route={screenRoutes.marketPayload}
      updatedAt={(d) => {
        const day = d.body.sections.flows?.as_of;
        return day ? `${day}T20:00:00+05:30` : null;
      }}
      windowHours={96}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

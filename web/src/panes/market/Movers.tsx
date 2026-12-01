// Market, "Biggest movers": the day's top 10 gainers and top 10 losers among stocks that traded at least 1 crore rupees,
// worked out from the day's prices. Read from the Market payload, section `movers`.
import { type MarketPayload, type Mover, screenRoutes } from "@stockpilot/contract";
import { pct, shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";

const price = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const crore = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

function List({ title, none, rows }: { title: string; none: string; rows: Mover[] }) {
  const t = useWords();
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="k-note">{none}</p>
      ) : (
        <table className="mk-table">
          <tbody>
            {rows.map((m) => (
              <tr key={m.symbol} title={t("mk.mv.traded").replace("{n}", crore(m.turnover_cr))}>
                <th scope="row">{m.name ?? m.symbol}</th>
                <td className="num">{price(m.close)}</td>
                <td className={`num ${m.change_pct >= 0 ? "up" : "dn"}`}>{pct(m.change_pct, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Body({ d }: { d: MarketPayload }) {
  const t = useWords();
  const s = d.body.sections.movers;
  if (!s || !s.as_of)
    return (
      <p className="k-note" data-testid="movers-empty">
        {t("mk.mv.empty")}
      </p>
    );
  return (
    <div className="mk-idx">
      <p className="k-note" data-testid="movers-asof">
        {t("mk.mv.asOf")
          .replace("{day}", `${shortDay(s.as_of)} ${s.as_of.slice(0, 4)}`)
          .replace("{floor}", String(s.floor_cr))}
      </p>
      <List title={t("mk.mv.gainers")} none={t("mk.mv.noneUp")} rows={s.gainers} />
      <List title={t("mk.mv.losers")} none={t("mk.mv.noneDown")} rows={s.losers} />
    </div>
  );
}

export function MoversSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="movers"
      title={t("mk.mv.title")}
      route={screenRoutes.marketPayload}
      updatedAt={(d) => {
        const day = d.body.sections.movers?.as_of;
        return day ? `${day}T15:30:00+05:30` : null;
      }}
      windowHours={96}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

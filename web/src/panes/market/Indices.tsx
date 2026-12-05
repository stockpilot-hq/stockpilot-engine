// Market, "Indices and breadth": the Nifty 50 with its P/E, P/B and dividend yield, how many stocks rose and fell that
// day, and the other indices. Read from the Market payload (one read, ETag-revalidated), section `indices`.
import { type IndexLevel, type MarketPayload, screenRoutes } from "@stockpilot/contract";
import { pct, shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";

const NIFTY = "Nifty 50";
const num = (v: number | null, dp = 2) =>
  v === null
    ? null
    : v.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });

function Move({ v }: { v: number | null }) {
  const t = useWords();
  if (v === null) return <span className="k-note">{t("panes.indices.noChange")}</span>;
  return <span className={`num ${v >= 0 ? "up" : "dn"}`}>{pct(v, 2)}</span>;
}

function Valuation({ n }: { n: IndexLevel }) {
  const t = useWords();
  const items: [string, number | null, string][] = [
    [t("mk.idx.pe"), n.pe, ""],
    [t("mk.idx.pb"), n.pb, ""],
    [t("mk.idx.dy"), n.div_yield, "%"],
  ];
  return (
    <dl className="mk-val" data-testid="indices-valuation">
      {items.map(([label, v, unit]) => (
        <div key={label}>
          <dt className="k-note">{label}</dt>
          <dd className="num">{v === null ? t("panes.indices.none") : `${num(v)}${unit}`}</dd>
        </div>
      ))}
    </dl>
  );
}

function Breadth({ b }: { b: { advances: number; declines: number; unchanged: number } }) {
  const t = useWords();
  const total = b.advances + b.declines + b.unchanged;
  if (total === 0) return <p className="k-note">{t("mk.idx.noBreadth")}</p>;
  const w = (n: number) => `${((n / total) * 100).toFixed(1)}%`;
  return (
    <div data-testid="indices-breadth">
      <div className="mk-bar" role="img" aria-label={t("mk.idx.breadth")}>
        <span className="up-bg" style={{ width: w(b.advances) }} />
        <span className="flat-bg" style={{ width: w(b.unchanged) }} />
        <span className="dn-bg" style={{ width: w(b.declines) }} />
      </div>
      <p className="k-note">
        <b className="up">{b.advances}</b> {t("mk.idx.rose")} · <b className="dn">{b.declines}</b>{" "}
        {t("mk.idx.fell")} · {b.unchanged} {t("mk.idx.same")}
      </p>
    </div>
  );
}

function Body({ d }: { d: MarketPayload }) {
  const t = useWords();
  const s = d.body.sections.indices;
  if (!s) return null;
  const nifty = s.indices.find((i) => i.name === NIFTY);
  const rest = s.indices.filter((i) => i.name !== NIFTY);
  return (
    <div className="mk-idx">
      <p className="k-note" data-testid="indices-asof">
        {t("mk.idx.asOf").replace("{day}", `${shortDay(s.as_of)} ${s.as_of?.slice(0, 4) ?? ""}`)}
      </p>
      {s.missing_days.length > 0 ? (
        <p className="pane-state stale" data-testid="indices-missing">
          {t("mk.idx.missing").replace("{days}", s.missing_days.map(shortDay).join(", "))}
        </p>
      ) : null}
      {nifty ? (
        <div className="mk-nifty">
          <h3>{nifty.name}</h3>
          <p>
            <b className="num" data-testid="indices-nifty-close">
              {num(nifty.close)}
            </b>{" "}
            <Move v={nifty.change_pct} />
          </p>
          <Valuation n={nifty} />
        </div>
      ) : (
        <p className="k-note">{t("mk.idx.noNifty")}</p>
      )}
      <Breadth b={s.breadth} />
      {rest.length > 0 ? (
        <details>
          <summary>{t("mk.idx.others").replace("{n}", String(rest.length))}</summary>
          <table className="mk-table">
            <tbody>
              {rest.map((i) => (
                <tr key={i.name}>
                  <th scope="row">{i.name}</th>
                  <td className="num">{num(i.close)}</td>
                  <td>
                    <Move v={i.change_pct} />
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

export function IndicesSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="indices"
      title={t("mk.idx.title")}
      route={screenRoutes.marketPayload}
      updatedAt={(d) => {
        const day = d.body.sections.indices?.as_of;
        return day ? `${day}T15:30:00+05:30` : null;
      }}
      windowHours={96}
      isEmpty={(d) => !d.body.sections.indices || d.body.sections.indices.indices.length === 0}
      hideWhenEmpty
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

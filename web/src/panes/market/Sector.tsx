// Market, "Sector mood": each NSE sector index with its day, month and three-month move and a plain word (strong, flat or
// weak against the Nifty 50 over three months), strongest first. Read from the Market payload, section `sector`; absent when
// no sector index closed that day.
import { type MarketPayload, screenRoutes } from "@stockpilot/contract";
import { pct, shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";

function Move({ v }: { v: number | null }) {
  if (v === null) return <span className="k-note">–</span>;
  return <span className={`num ${v >= 0 ? "up" : "dn"}`}>{pct(v, 2)}</span>;
}

function Body({ d }: { d: MarketPayload }) {
  const t = useWords();
  const s = d.body.sections.sector;
  if (!s || s.sectors.length === 0) return null;
  return (
    <div className="mk-idx">
      <p className="k-note" data-testid="sector-asof">
        {t("mk.sector.asOf").replace("{day}", `${shortDay(s.as_of)} ${s.as_of?.slice(0, 4) ?? ""}`)}
      </p>
      <table className="mk-table">
        <thead>
          <tr>
            <td />
            <td>{t("mk.sector.d1")}</td>
            <td>{t("mk.sector.m1")}</td>
            <td>{t("mk.sector.m3")}</td>
          </tr>
        </thead>
        <tbody>
          {s.sectors.map((x) => (
            <tr key={x.name} data-testid="sector-row">
              <th scope="row">
                {x.name}
                {x.mood ? (
                  <span className={`k-pill mk-mood mood-${x.mood}`}>
                    {t(`mk.sector.${x.mood}`)}
                  </span>
                ) : null}
              </th>
              <td>
                <Move v={x.d1} />
              </td>
              <td>
                <Move v={x.m1} />
              </td>
              <td>
                <Move v={x.m3} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SectorSection() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="sector"
      title={t("v3.sectorMood")}
      route={screenRoutes.marketPayload}
      updatedAt={(d) => {
        const day = d.body.sections.sector?.as_of;
        return day ? `${day}T15:30:00+05:30` : null;
      }}
      windowHours={96}
      isEmpty={(d) => !d.body.sections.sector || d.body.sections.sector.sectors.length === 0}
      hideWhenEmpty
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

// Record: our forecasts scored against the Nifty, from GET /api/record. Until the scoring Job has scored a call, the
// screen says it is being built and shows no figure. The owner's own trading and the Smallcase comparison come back
// when their routes exist; nothing is made up in their place.
import { type RecordResponse, screenRoutes, type TrackLine } from "@stockpilot/contract";
import type { Pane } from "../../areas";
import { Pane as DataPane } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { useCountUp } from "../_kit/hooks";
import { Tile } from "../_kit/ui";
import "./record.css";

const pct1 = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

function Ring({ v }: { v: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 120 120" className="rc-ring" aria-hidden="true">
      <circle cx="60" cy="60" r={r} className="rc-ring-bg" />
      <circle
        cx="60"
        cy="60"
        r={r}
        className="rc-ring-fg"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - v / 100)}
        transform="rotate(-90 60 60)"
      />
    </svg>
  );
}

function Calibration({ line }: { line: TrackLine }) {
  const t = useWords();
  const X = (v: number) => 30 + (v / 100) * 170;
  const Y = (v: number) => 190 - (v / 100) * 170;
  return (
    <Tile title={t("v3.calibration")}>
      <svg viewBox="0 0 220 230" className="rc-cal" role="img" aria-label={t("v3.calibration")}>
        <title>{t("v3.calibration")}</title>
        {[0, 25, 50, 75, 100].map((g) => (
          <g key={g}>
            <line x1="30" x2="200" y1={Y(g)} y2={Y(g)} className="rc-grid" />
            <text x="24" y={Y(g) + 3} textAnchor="end" className="rc-ax">
              {g}
            </text>
            <text x={X(g)} y="204" textAnchor="middle" className="rc-ax">
              {g}
            </text>
          </g>
        ))}
        <line x1={X(0)} y1={Y(0)} x2={X(100)} y2={Y(100)} className="rc-diag" />
        {line.calibration.map((c, i) => (
          <circle
            key={c.said}
            cx={X(c.said * 100)}
            cy={Y(c.happened * 100)}
            r="6"
            className="rc-dot"
            style={{ animationDelay: `${i * 90}ms` }}
          >
            <title>{`${Math.round(c.said * 100)}% → ${Math.round(c.happened * 100)}% (${c.n})`}</title>
          </circle>
        ))}
        <text x="115" y="223" textAnchor="middle" className="rc-ax">
          {t("v3.calX")}
        </text>
      </svg>
      <p className="k-note">{t("record.calLine")}</p>
    </Tile>
  );
}

function Compare({ value }: { value: NonNullable<RecordResponse["value"]> }) {
  const t = useWords();
  const rows = [
    { k: "ours", v: value.ours_pct, c: "gain" },
    { k: "nifty", v: value.nifty_pct, c: "" },
    { k: "equal", v: value.equal_weight_pct, c: "" },
  ].filter((r): r is { k: string; v: number; c: string } => r.v !== null);
  const top = Math.max(1, ...rows.map((r) => Math.abs(r.v)));
  return (
    <Tile title={t("v3.addValue")}>
      <p className="k-note">{t("v3.addValueP")}</p>
      {rows.map((r) => (
        <div key={r.k} className="k-barrow rc-row">
          <span>{t(`v3.cmp.${r.k}`)}</span>
          <span className={`k-bar-h ${r.c}`} aria-hidden="true">
            <i className="k-grow" style={{ width: `${(Math.abs(r.v) / top) * 100}%` }} />
          </span>
          <b className="num">{r.v.toFixed(1)}%</b>
        </div>
      ))}
      <p className="rc-verdict">
        {value.adding === null
          ? t("rc.addingEarly").replace("{n}", String(value.n))
          : value.adding
            ? t("rc.addingYes")
            : t("rc.addingNo")}
      </p>
    </Tile>
  );
}

function Body({ d }: { d: RecordResponse }) {
  const t = useWords();
  const lang = getLang();
  const scored = d.lines.reduce((a, l) => a + l.n, 0);
  // The horizon with the most scored calls leads: its Buy hit rate and its calibration dots.
  const lead = [...d.lines].sort((a, b) => b.n - a.n)[0];
  const hit = lead?.buy_hit_rate ?? null;
  const n = useCountUp(hit === null ? 0 : hit * 100);
  if (scored === 0 || !lead)
    return (
      <section className="card pane-banner" data-testid="record-pending">
        <h1>{t("rc.pendingT")}</h1>
        <p>{t("rc.pendingP")}</p>
      </section>
    );
  return (
    <div className="rc-layout">
      <Tile title={t("record.rCalls")}>
        <p className="k-big num">{scored}</p>
        <p className="k-note">{t("record.rCallsS")}</p>
      </Tile>
      <Tile title={t("record.rBeat")}>
        {hit === null ? (
          <p className="k-note">{t("rc.noBuys")}</p>
        ) : (
          <>
            <div className="rc-beat">
              <Ring v={n} />
              <p className="k-big num up">{Math.round(n)}%</p>
            </div>
            <p className="k-note">
              {t("rc.beatP").replace("{m}", String(Math.round(lead.horizon_days / 21)))}
            </p>
          </>
        )}
      </Tile>
      <Tile title={t("v3.avgGap")}>
        {d.value?.edge_vs_nifty_pct == null ? (
          <p className="k-note">{t("rc.noBuys")}</p>
        ) : (
          <>
            <p className={`k-big num ${d.value.edge_vs_nifty_pct >= 0 ? "up" : "dn"}`}>
              {pct1(d.value.edge_vs_nifty_pct)}
            </p>
            <p className="k-note">{t("v3.avgGapP")}</p>
          </>
        )}
      </Tile>
      <Tile title={t("rc.brier")}>
        {lead.brier === null || lead.base_brier === null ? (
          <p className="k-note">—</p>
        ) : (
          <>
            <p className="k-big num">{lead.brier.toFixed(3)}</p>
            <p className="k-note">{t("rc.brierP").replace("{b}", lead.base_brier.toFixed(3))}</p>
          </>
        )}
      </Tile>
      {lead.calibration.length > 0 ? (
        <div className="rc-cal-wrap">
          <Calibration line={lead} />
        </div>
      ) : null}
      {d.value && d.value.n > 0 ? (
        <div className="rc-cmp-wrap">
          <Compare value={d.value} />
        </div>
      ) : null}
      <div className="rc-half">
        <Tile title={t("rc.lines")}>
          {d.lines.map((l) => (
            <p key={l.horizon_days} className="k-note">
              {l.line[lang] || l.line.en}
            </p>
          ))}
        </Tile>
      </div>
    </div>
  );
}

function RecordScreen() {
  const t = useWords();
  return (
    <section className="rc">
      <header className="k-head">
        <p className="k-eyebrow">{t("record.record")}</p>
        <h1>{t("v3.recordH")}</h1>
        <p>{t("v3.recordP")}</p>
      </header>
      <DataPane<RecordResponse>
        bare
        id="record"
        title={t("record.record")}
        route={screenRoutes.record}
        updatedAt={() => null}
        windowHours={24 * 365}
      >
        {(d) => <Body d={d} />}
      </DataPane>
    </section>
  );
}
const pane: Pane = {
  id: "record",
  path: "/record",
  titleKey: "shell.nav.record",
  Component: RecordScreen,
};
export default pane;

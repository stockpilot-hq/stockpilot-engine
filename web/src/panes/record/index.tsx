// Record: how our calls did, from the scores the Live scorer keeps. Per window (3 months, 1 month): the share that beat the Nifty 50 TRI, the average
// gain over it and the Brier score against the base rate, with how far to trust it; then the reliability table (the chance we told against what
// happened) and the newest scored calls. Read from the `record` screen; with no score yet it says so, and never shows a made-up number.
import "../_kit/kit.css";
import "./record.css";
import {
  RECORD_LEAN_UNTIL,
  RECORD_TOO_EARLY,
  type RecordPayload,
  type RecordScore,
  type RecordWindow,
  shownCall,
} from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { Pane } from "../../panekit";
import { PageHead } from "../../shell/PageHead";
import { useT, v } from "../../words";
import { meta } from "./meta";

/** The contract holds fractions; `v.pct` and `v.signedPct` take percent. */
const share = (x: number, dp = 0) => v.pct(x * 100, dp);
const gain = (x: number) => v.signedPct(x * 100);

function useWindowName() {
  const t = useT();
  return (w: number) =>
    w === 63
      ? t("record.window.63")
      : w === 21
        ? t("record.window.21")
        : t("record.window.other", { n: v.count(w) });
}

function Standing({ w }: { w: RecordWindow }) {
  const t = useT();
  if (w.standing === "result") return <p className="k-note">{t("record.standing.result")}</p>;
  return (
    <p className="k-note" data-testid="record-standing">
      {t(`record.standing.${w.standing}`, {
        n: v.count(w.standing === "lean" ? RECORD_LEAN_UNTIL : RECORD_TOO_EARLY),
      })}
    </p>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rec-fig">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function WindowCard({ w }: { w: RecordWindow }) {
  const t = useT();
  const name = useWindowName();
  const told = w.brier !== null && w.base_brier !== null;
  return (
    <section className="k-tile rec-win" data-testid={`record-window-${w.window_days}`}>
      <h2>{name(w.window_days)}</h2>
      <p className="k-note">{t("record.scored", { n: v.count(w.n) })}</p>
      {w.n > 0 && w.hit_share !== null && w.mean_excess !== null ? (
        <dl className="rec-figs">
          <Figure label={t("record.hit")} value={t("fig.pct", { v: share(w.hit_share) })} />
          <Figure
            label={t("record.excess")}
            value={t("fig.signedPct", { v: gain(w.mean_excess) })}
          />
          {told ? (
            <>
              <Figure
                label={t("record.brier")}
                value={t("fig.num", { v: v.num(w.brier ?? 0, 3) })}
              />
              <Figure
                label={t("record.brier.base")}
                value={t("fig.num", { v: v.num(w.base_brier ?? 0, 3) })}
              />
            </>
          ) : null}
        </dl>
      ) : null}
      {told ? <p className="k-note">{t("record.brier.note")}</p> : null}
      <Standing w={w} />
    </section>
  );
}

function Reliability({ w }: { w: RecordWindow }) {
  const t = useT();
  const name = useWindowName();
  if (w.reliability.length === 0) return null;
  return (
    <section className="k-tile" data-testid="record-reliability">
      <h2>{t("record.rel.title")}</h2>
      <p className="k-note">
        {name(w.window_days)}. {t("record.rel.sub")}
      </p>
      <div className="k-scroll">
        <table className="k-table">
          <thead>
            <tr>
              <th>{t("record.col.chance")}</th>
              <th className="r">{t("record.rel.said")}</th>
              <th className="r">{t("record.rel.happened")}</th>
              <th className="r">{t("record.rel.n")}</th>
            </tr>
          </thead>
          <tbody>
            {w.reliability.map((b) => (
              <tr key={b.from} data-testid="record-bin">
                <td>{t("record.rel.range", { a: share(b.from), b: share(b.to) })}</td>
                <td className="r">{t("fig.pct", { v: share(b.said) })}</td>
                <td className="r">{t("fig.pct", { v: share(b.happened) })}</td>
                <td className="r">{t("fig.count", { v: v.count(b.n) })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Recent({ rows }: { rows: RecordScore[] }) {
  const t = useT();
  const name = useWindowName();
  return (
    <section className="k-tile" data-testid="record-recent">
      <h2>{t("record.recent.title")}</h2>
      <div className="k-scroll">
        <table className="k-table">
          <thead>
            <tr>
              <th>{t("record.col.stock")}</th>
              <th className="rec-opt">{t("record.col.made")}</th>
              <th>{t("record.col.ended")}</th>
              <th className="rec-opt">{t("record.col.word")}</th>
              <th className="rec-opt r">{t("record.col.chance")}</th>
              <th>{t("record.col.result")}</th>
              <th className="r">{t("record.col.excess")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const word = shownCall({ verdict: s.verdict }).chipKey;
              return (
                <tr key={`${s.symbol}-${s.call_on}-${s.window_days}`} data-testid="record-row">
                  <td>
                    <strong>{s.symbol}</strong>
                    <span className="k-note rec-win-name"> {name(s.window_days)}</span>
                  </td>
                  <td className="rec-opt">
                    {t("fig.day", { v: v.day(s.call_on, { year: true }) })}
                  </td>
                  <td>{t("fig.day", { v: v.day(s.scored_on, { year: true }) })}</td>
                  <td className="rec-opt">{word ? t(`stock.verdict.${word}`) : s.verdict}</td>
                  <td className="rec-opt r">
                    {s.chance === null
                      ? t("record.chance.none")
                      : t("fig.pct", { v: share(s.chance) })}
                  </td>
                  <td className={s.hit ? "rec-yes" : "rec-no"}>
                    {t(s.hit ? "record.hit.yes" : "record.hit.no")}
                  </td>
                  <td className="r">{t("fig.signedPct", { v: gain(s.excess) })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Body({ d }: { d: RecordPayload }) {
  const t = useT();
  const s = d.body.sections.scores;
  if (!s) return null;
  const main = s.windows.find((w) => w.reliability.length > 0);
  return (
    <div className="rec" data-testid="record">
      <PageHead
        eyebrow={t("record.eyebrow")}
        title={t("record.title")}
        notes={
          s.as_of ? (
            <p className="k-note" data-testid="record-asof">
              {t("record.asof", { day: v.day(s.as_of, { year: true }) })}
            </p>
          ) : null
        }
      />
      <p className="k-note">{t("record.sub")}</p>
      <div className="rec-wins">
        {s.windows.map((w) => (
          <WindowCard key={w.window_days} w={w} />
        ))}
      </div>
      {s.recent.length === 0 ? <p data-testid="record-none">{t("record.none")}</p> : null}
      {main ? <Reliability w={main} /> : null}
      {s.recent.length > 0 ? <Recent rows={s.recent} /> : null}
    </div>
  );
}

function Record() {
  const t = useT();
  return (
    <Pane<RecordPayload>
      bare="titled"
      id="record"
      title={t("record.title")}
      screen="record"
      // The record has no clock of its own: it is as fresh as the price day the scorer read.
      updatedAt={(d) => d.body.sections.scores?.as_of}
      windowHours={96}
      isEmpty={(d) => !d.body.sections.scores}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}
const pane: PaneDef = { ...meta, Component: Record };
export default pane;

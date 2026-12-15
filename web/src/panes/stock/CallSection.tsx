// Our mechanical call on one stock: verdict, chance, expected range, reasons and levels.
import {
  type StockCall,
  type StockEntry,
  type StockReasons,
  shownCall,
  strengthOf,
} from "@stockpilot/contract";
import { Bannered } from "../../panekit";
import { getLang } from "../../theme/theme";
import { type T, useT, v } from "../../words";
import { noForecastReason } from "./noForecast";
import { Section, Titled } from "./Section";
import { useShownCall } from "./useShownCall";

/** A stock the history is too thin for says so in the reasons and shows no chance, range or levels. */
function CallBody({ c }: { c: StockCall }) {
  const t = useT();
  const lang = getLang();
  const shown = useShownCall(c.symbol, c.verdict);
  const why = shown.why; // one word with the list row: a portfolio rule's word wins, with why below
  const chipKey = shown.chipKey;
  const [first, ...rest] = c.sentences;
  return (
    <div className="k-call" data-testid="stock-call">
      {first ? (
        <p className="sk-lead" data-testid="stock-call-lead">
          {first[lang] || first.en}
        </p>
      ) : null}
      {chipKey !== null && c.chance !== null ? (
        <p>
          <span className={`chip v-${shown.chip}`}>{t(`stock.verdict.${chipKey}`)}</span>{" "}
          <b className="num">{t("fig.pct", { v: v.pct(strengthOf(c.chance), 0) })}</b>{" "}
          <span>{t("stock.chanceCap")}</span>
          {c.limited ? (
            <span className="k-pill worse" title={t("stock.rzLimitedTip")}>
              {" "}
              {t("stock.rzLimited")}
            </span>
          ) : null}
        </p>
      ) : null}
      {why ? (
        <p data-testid="stock-call-rule">{why.map((w) => w[lang] || w.en).join(" ")}</p>
      ) : null}
      {c.base_rate !== null ? (
        <p className="k-note">
          {t("stock.d.base", {
            n: v.count(c.base_cases),
            p: v.count(Math.round(c.base_rate * 100)),
            d: v.count(c.horizon_days),
          })}
        </p>
      ) : null}
      {c.low !== null && c.high !== null ? (
        <p data-testid="stock-call-range">
          {t("stock.d.range", {
            m: v.count(c.months),
            low: v.money(c.low),
            high: v.money(c.high),
          })}
        </p>
      ) : null}
      {rest.length ? (
        <ul className="k-ul" data-testid="stock-call-why">
          {rest.map((x) => (
            <li key={x.key}>{x[lang] || x.en}</li>
          ))}
        </ul>
      ) : null}
      <p className="note">{t("stock.d.madeOn", { day: v.day(c.as_of) })}</p>
    </div>
  );
}

/** The model's reasons for the call, dated: each one says why in plain words, and every number in it is one of the call's facts. They explain
 * the call; they never say a call of their own. */
function ReasonsBody({ r }: { r: StockReasons }) {
  const t = useT();
  const lang = getLang();
  return (
    <div className="sk-reasons" data-testid="stock-reasons">
      <h3 className="sk-reasons-h">{t("stock.reasons.title")}</h3>
      <ul className="k-ul">
        {r.reasons.map((x) => (
          <li key={x.text_en}>{lang === "bn" ? x.text_bn : x.text_en}</li>
        ))}
      </ul>
      <p className="note">{t("stock.reasons.on", { day: v.day(r.as_of) })}</p>
    </div>
  );
}

/** Why a stock has no view: the call's own first sentence, else the reason the data gives (`noForecastReason`). */
export function noViewReason(e: StockEntry | undefined, t: T): string {
  if (e?.call?.thin) return t("stock.nv.thin");
  const said = e?.call?.sentences[0];
  return said ? said[getLang()] || said.en : noForecastReason(e, t);
}

/** The box a stock with no view shows in place of the call: the plain words and the reason. */
function NoView({ e }: { e: StockEntry | undefined }) {
  const t = useT();
  return (
    <div className="sk-noview" data-testid="stock-noview">
      <b>{t(e?.call?.thin ? "stock.nv.thin" : "stock.nv.title")}</b>
      {e?.call?.thin ? null : <p>{noViewReason(e, t)}</p>}
    </div>
  );
}

export function CallSection({ symbol }: { symbol: string }) {
  const t = useT();
  return (
    <Bannered screen="stock" section="call" quiet>
      <Titled title={t("stock.ourView")}>
        <Section
          bare
          id="stock-call"
          title={t("stock.ourView")}
          symbol={symbol}
          updatedAt={(e) => (e?.call ? ((e.call as { at?: string }).at ?? e.call.as_of) : null)}
          windowHours={72}
        >
          {(e) =>
            e?.call && shownCall({ verdict: e.call.verdict }).hasView ? (
              <>
                <CallBody c={e.call} />
                {e.reasons ? <ReasonsBody r={e.reasons} /> : null}
              </>
            ) : (
              <NoView e={e} />
            )
          }
        </Section>
      </Titled>
    </Bannered>
  );
}

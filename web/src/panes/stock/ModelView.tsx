// The model's own read of one stock, dated, drawn beside our mechanical call (the `view` part, ADR 0028). It never replaces the call and
// never moves the rank. "Two views" marks a stock where the model's word is not the numbers' word.
import type { StockCall, StockModelView } from "@stockpilot/contract";
import { shortDay } from "../../format";
import { fill } from "../../panekit/freshness";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";

/** The chip class of the model's word: Buy is green, Avoid is the weak red, wait and watch is the neutral one. */
const CHIP = { buy: "buy", watch: "watch", avoid: "weak" } as const;

/** The strip above the two columns when the views disagree: what each says, in plain words. */
export function TwoViewsMark({ call, view }: { call: StockCall; view: StockModelView }) {
  const t = useWords();
  if (!view.two_views) return null;
  return (
    <p className="mv-two" data-testid="two-views-mark" role="note">
      <b>{t("stock.mv.two")}:</b>{" "}
      {fill(t("stock.mv.twoP"), { a: call.verdict, b: t(`stock.mv.call.${view.call}`) })}
    </p>
  );
}

export function ModelBody({ view }: { view: StockModelView }) {
  const t = useWords();
  const lang = getLang();
  const say = (x: { text_en: string; text_bn: string }) => (lang === "bn" ? x.text_bn : x.text_en);
  return (
    <div className="mv-model" data-testid="stock-model-view">
      <h3 className="mv-h">{t("stock.mv.title")}</h3>
      <p>
        <span className={`chip v-${CHIP[view.call]}`}>{t(`stock.mv.call.${view.call}`)}</span>{" "}
        <b className="num">{view.chance_pct}%</b> <span>{t("stock.chanceCap")}</span>
      </p>
      <p>{lang === "bn" ? view.summary_bn : view.summary_en}</p>
      {view.reasons.length ? (
        <ul className="k-ul">
          {view.reasons.map((r) => (
            <li key={r.text_en}>{say(r)}</li>
          ))}
        </ul>
      ) : null}
      {view.risks.length ? (
        <>
          <p className="k-note">{t("stock.mv.risks")}</p>
          <ul className="k-ul">
            {view.risks.map((r) => (
              <li key={r.text_en}>{say(r)}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="note">{fill(t("stock.mv.readOn"), { day: shortDay(view.as_of) })}</p>
    </div>
  );
}

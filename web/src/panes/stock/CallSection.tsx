// Our mechanical call on one stock: verdict, chance, expected range, reasons and levels.
import type { StockCall } from "@stockpilot/contract";
import { money, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { verdictOf } from "../_kit/stockbits";
import { Sec } from "../_kit/ui";
import { ModelBody, TwoViewsMark } from "./ModelView";
import { atClose, Section } from "./Section";

/** The two levels of the call: the edges of its price range. */
function Levels({ c }: { c: StockCall }) {
  const t = useWords();
  const rows: [string, number | null][] = [
    [t("stock.riseTo"), c.could_rise_to],
    [t("stock.fallTo"), c.sell_at_once_at],
  ];
  return (
    <dl className="k-kv k-callkv">
      {rows.map(([k, v]) => (
        <div key={k} className="k-row">
          <dt>{k}</dt>
          <dd className="num">
            {v === null ? <span className="k-note">{t("stock.na.level")}</span> : money(v, 0)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A stock the history is too thin for says so in the reasons and shows no chance, range or levels. */
function CallBody({ c }: { c: StockCall }) {
  const t = useWords();
  const lang = getLang();
  const v = verdictOf(c.verdict);
  const scored = v !== null && c.chance !== null;
  return (
    <div className="k-call" data-testid="stock-call">
      {scored ? (
        <p>
          <span className={`chip v-${v}`}>{t(`stock.verdict.${v}`)}</span>{" "}
          <b className="num">{Math.round((c.chance ?? 0) * 100)}%</b>{" "}
          <span>{t("stock.chanceCap")}</span>
          {c.limited ? (
            <span className="k-pill worse" title={t("stock.rzLimitedTip")}>
              {" "}
              {t("stock.rzLimited")}
            </span>
          ) : null}
        </p>
      ) : null}
      {c.base_rate !== null ? (
        <p className="k-note">
          {t("stock.d.base")
            .replace("{n}", String(c.base_cases))
            .replace("{p}", String(Math.round(c.base_rate * 100)))
            .replace("{d}", String(c.horizon_days))}
        </p>
      ) : null}
      {c.low !== null && c.high !== null ? (
        <p data-testid="stock-call-range">
          {t("stock.d.range")
            .replace("{m}", String(c.months))
            .replace("{low}", money(c.low, 0))
            .replace("{high}", money(c.high, 0))}
        </p>
      ) : null}
      {c.sentences.length ? (
        <ul className="k-ul" data-testid="stock-call-why">
          {c.sentences.map((x) => (
            <li key={x.key}>{x[lang] || x.en}</li>
          ))}
        </ul>
      ) : null}
      {scored ? <Levels c={c} /> : null}
      <p className="note">{t("stock.d.madeOn").replace("{day}", shortDay(c.as_of))}</p>
    </div>
  );
}

export function CallSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="call" quiet>
      <Sec icon="call" title={t("stock.ourView")}>
        <Section
          bare
          id="stock-call"
          title={t("stock.ourView")}
          symbol={symbol}
          updatedAt={(e) => (e?.call ? atClose(e.call.as_of) : null)}
          windowHours={72}
        >
          {(e) =>
            e?.call ? (
              e.view ? (
                <>
                  <TwoViewsMark call={e.call} view={e.view} />
                  <div className="mv-cols">
                    <div className="mv-numbers">
                      <h3 className="mv-h">{t("stock.mv.numbers")}</h3>
                      <CallBody c={e.call} />
                    </div>
                    <ModelBody view={e.view} />
                  </div>
                </>
              ) : (
                <CallBody c={e.call} />
              )
            ) : (
              <p className="pane-state empty" data-testid="stock-call-none">
                {t("stock.d.noCall")}
              </p>
            )
          }
        </Section>
      </Sec>
    </Bannered>
  );
}

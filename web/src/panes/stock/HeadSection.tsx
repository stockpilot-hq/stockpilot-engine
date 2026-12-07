// Header and price with the watch star.
import { clock, dayMove, money, pct, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { crossing } from "../../panekit/crossing";
import { priceNow, usePrices } from "../../panekit/overlay";
import { useWords } from "../../words";
import { verdictOf } from "../_kit/stockbits";
import { CrossingDot, CrossingNote, VChip } from "../_kit/ui";
import { useStarsLoaded, useWatch, watch } from "../_kit/watch";
import { atClose, Section } from "./Section";

/** The watch star and "Hide for 30 days": the same writes the lists make. */
function Actions({ symbol, name, isin }: { symbol: string; name: string; isin: string }) {
  const t = useWords();
  useStarsLoaded();
  const w = useWatch();
  const on = w.star.has(symbol);
  const hidden = w.snooze.has(symbol);
  const never = w.never.has(symbol);
  return (
    <div className="sk-acts">
      <button
        type="button"
        className="sk-btn sk-tonal"
        aria-pressed={on}
        data-testid="stock-watch"
        onClick={() =>
          watch.toggleStar({ id: symbol, name, isin }, t("_kit.added"), t("_kit.removed"))
        }
      >
        {on ? `★ ${t("stock.inWl")}` : `＋ ${t("stock.addWl")}`}
      </button>
      <button
        type="button"
        className="sk-btn"
        aria-pressed={hidden}
        data-testid="stock-hide"
        onClick={() =>
          hidden
            ? watch.set("snooze", symbol, false, undefined, isin)
            : watch.set("snooze", symbol, true, t("stock.snoozed"), isin)
        }
      >
        {hidden ? t("_kit.backSnooze") : t("stock.snooze")}
      </button>
      <button
        type="button"
        className="sk-btn"
        aria-pressed={never}
        data-testid="stock-never"
        onClick={() =>
          never
            ? watch.set("never", symbol, false)
            : watch.set("never", symbol, true, t("stock.dismissed"))
        }
      >
        {never ? t("_kit.backSnooze") : t("stock.dismiss")}
      </button>
    </div>
  );
}

function Head({ symbol }: { symbol: string }) {
  const t = useWords();
  const prices = usePrices();
  return (
    <Section
      bare
      id="stock-head"
      title={symbol}
      symbol={symbol}
      updatedAt={(e) => (e?.head ? atClose(e.head.as_of) : null)}
      windowHours={72}
    >
      {(e) => {
        const h = e?.head;
        if (!h)
          return (
            <p className="pane-state empty" data-testid="stock-head-empty">
              {t("stock.d.unknown")}
            </p>
          );
        const verdict = e.call ? verdictOf(e.call.verdict) : null;
        const now = priceNow(h, symbol, prices);
        const day = dayMove(now.close, now.prev_close);
        const crossed = crossing(now, e.call);
        return (
          <>
            <header className="sk-head">
              <div className="sk-hl">
                {verdict ? <VChip v={verdict} /> : null}
                <h2>{h.name}</h2>
                <p className="note">{[h.symbol, h.exchange].join(" · ")}</p>
              </div>
              <div className="sk-hr">
                <p className="px num">{money(now.close)}</p>
                <p className="sk-pl">
                  {day === null ? null : (
                    <span className={day >= 0 ? "up" : "dn"}>
                      {pct(day)} {t("stock.today")}
                    </span>
                  )}
                  {day === null ? "" : " · "}
                  {"at" in now && now.at
                    ? t("stock.d.priceLive").replace("{time}", clock(now.at).replace(" ", "\u00a0"))
                    : t("stock.d.priceOn").replace("{day}", shortDay(now.as_of))}
                </p>
                {crossed ? (
                  <p className="sk-pl">
                    <CrossingDot />
                    <CrossingNote c={crossed} />
                  </p>
                ) : null}
              </div>
            </header>
            <Actions symbol={h.symbol} name={h.name} isin={h.isin} />
          </>
        );
      }}
    </Section>
  );
}

export function HeadSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="head" quiet>
      <div className="sk-top">
        <Head symbol={symbol} />
      </div>
    </Bannered>
  );
}

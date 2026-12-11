// The header (RULES 19): name, role chip, symbol and exchange, price and change; then the call chip and the call in one sentence.
// The watch star and its two siblings sit under it.

import { ownerLens } from "@stockpilot/contract";
import { clock, dayMove, money, pct, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { crossing } from "../../panekit/crossing";
import { priceNow, usePrices } from "../../panekit/overlay";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { useOwnerData } from "../_kit/ownerData";
import { verdictKey, verdictOf } from "../_kit/stockbits";
import { CrossingDot, CrossingNote } from "../_kit/ui";
import { useStarsLoaded, useWatch, watch } from "../_kit/watch";
import "../_kit/row.css"; // the role and call chips the list rows use
import { callLine } from "./callLine";
import { atClose, Section } from "./Section";
import { useShownCall } from "./useShownCall";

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

/** How the owner stands to the stock: holding, watching, or neither (an idea); null until the owner's data is read. */
function useRole(symbol: string, isin: string): "hold" | "watch" | "idea" | null {
  const owner = useOwnerData().data;
  if (!owner) return null;
  const lens = ownerLens(owner);
  const ref = { symbol, isin };
  return lens.heldQuantity(ref) !== null ? "hold" : lens.isWatched(ref) ? "watch" : "idea";
}

function Role({ symbol, isin }: { symbol: string; isin: string }) {
  const t = useWords();
  const role = useRole(symbol, isin);
  if (!role) return null;
  return (
    <span className={`lchip role ${role}`} data-testid="stock-role">
      {t(`_kit.role${role === "hold" ? "Hold" : role === "watch" ? "Watch" : "Idea"}`)}
    </span>
  );
}

/** The call's word as the list row says it: a portfolio rule's word (Trim for size, Sell on a broken stop) wins. The rule is read only for a stock that has a call. */
function Chip({ symbol, isin, verdict }: { symbol: string; isin: string; verdict: string }) {
  const t = useWords();
  const rule = useShownCall(symbol);
  const held = useRole(symbol, isin) === "hold";
  const v = verdictOf(rule?.why ? rule.word : verdict);
  return (
    <span className={`lchip call ${v ?? ""}`} data-testid="stock-head-verdict">
      {v ? t(verdictKey(v, held)) : verdict}
    </span>
  );
}

function VerdictChip({
  symbol,
  isin,
  verdict,
}: {
  symbol: string;
  isin: string;
  verdict: string | null;
}) {
  const t = useWords();
  return verdict ? (
    <Chip symbol={symbol} isin={isin} verdict={verdict} />
  ) : (
    <span className="lchip call" data-testid="stock-head-verdict">
      {t("stock.nv.title")}
    </span>
  );
}

function Head({ symbol }: { symbol: string }) {
  const t = useWords();
  const lang = getLang();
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
        const call = e.call && e.call.verdict !== "No view yet" ? e.call : null;
        const line = callLine(e, lang, t("stock.nv.head"));
        const now = priceNow(h, symbol, prices);
        const day = dayMove(now.close, now.prev_close);
        const crossed = crossing(now, e.call);
        return (
          <>
            <header className="sk-ph">
              <div className="sk-ph1">
                <h2>{h.name}</h2>
                <Role symbol={h.symbol} isin={h.isin} />
                <span className="sk-sx">{[h.symbol, h.exchange].join(" · ")}</span>
                <span className="sk-sp" />
                <span className="sk-pq">
                  <span className="sk-price num">{money(now.close)}</span>
                  {day === null ? null : (
                    <span className={`sk-pmv num ${day >= 0 ? "up" : "dn"}`}>{pct(day)}</span>
                  )}
                </span>
              </div>
              <div className="sk-ph2">
                <VerdictChip symbol={symbol} isin={h.isin} verdict={call?.verdict ?? null} />
                {line ? (
                  <span className="sk-callsum" data-testid="stock-head-call" title={line}>
                    {line}
                  </span>
                ) : null}
              </div>
              <p className="sk-pl">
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

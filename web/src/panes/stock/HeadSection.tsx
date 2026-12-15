// The header (RULES 19): name, role chip, symbol and exchange, price and change; then the call chip and the call in one sentence.
// The watch star and its two siblings sit under it.

import { ownerLens, shownCall } from "@stockpilot/contract";
import { Bannered, type Levels, useLivePrice } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useT, v } from "../../words";
import { useOwnerData } from "../_kit/ownerData";
import { useOwnerMarks } from "../_kit/ownerMarks";
import { CrossingDot, CrossingNote } from "../_kit/ui";
import "../_kit/row.css"; // the role and call chips the list rows use
import { callLine } from "./callLine";
import { Section } from "./Section";
import { useShownCall } from "./useShownCall";

/** The watch star and "Hide for 30 days": the same writes the lists make. */
function Actions({ symbol, name, isin }: { symbol: string; name: string; isin: string }) {
  const t = useT();
  const marks = useOwnerMarks();
  const ref = { symbol, isin };
  const on = marks.isStarred(ref);
  const hidden = marks.isSnoozed(ref);
  const never = marks.isNever(ref);
  return (
    <div className="sk-acts">
      <button
        type="button"
        className="sk-btn sk-tonal"
        aria-pressed={on}
        data-testid="stock-watch"
        onClick={() =>
          marks.toggleStar({ id: symbol, name, isin }, t("_kit.added"), t("_kit.removed"))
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
          hidden ? marks.setSnoozed(ref, false) : marks.setSnoozed(ref, true, t("stock.snoozed"))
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
          never ? marks.setNever(ref, false) : marks.setNever(ref, true, t("stock.dismissed"))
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
  const t = useT();
  const role = useRole(symbol, isin);
  if (!role) return null;
  return (
    <span className={`lchip role ${role}`} data-testid="stock-role">
      {t(`_kit.role${role === "hold" ? "Hold" : role === "watch" ? "Watch" : "Idea"}`)}
    </span>
  );
}

/** The call's word as the list row says it (the Shown call): a portfolio rule's word (Trim for size, Sell on a broken stop) wins; with no view, "No view yet". */
function VerdictChip({
  symbol,
  isin,
  verdict,
  thin,
}: {
  symbol: string;
  isin: string;
  verdict: string | null;
  thin: boolean;
}) {
  const t = useT();
  const held = useRole(symbol, isin) === "hold";
  const shown = useShownCall(symbol, verdict, held, thin);
  return (
    <span className={`lchip call ${shown.chip ?? ""}`} data-testid="stock-head-verdict">
      {shown.chipKey
        ? t(`stock.verdict.${shown.chipKey}`)
        : t(shown.outcome === "too_thin" ? "stock.nv.thin" : "stock.nv.title")}
    </span>
  );
}

/** The price and the day's move beside the name: the stock's Live price. */
function HeadPrice({ symbol, levels }: { symbol: string; levels: Levels | null }) {
  const t = useT();
  const live = useLivePrice(symbol, levels);
  if (!live) return null;
  return (
    <span className="sk-pq">
      <span className="sk-price num">{t("fig.money", { v: v.money(live.price) })}</span>
      {live.move === null ? null : (
        <span className={`sk-pmv num ${live.move >= 0 ? "up" : "dn"}`}>
          {t("fig.signedPct", { v: v.signedPct(live.move) })}
        </span>
      )}
    </span>
  );
}

/** Under the call: whether the price is live or the close, with its time, and the crossing mark. */
function HeadPriceNote({ symbol, levels }: { symbol: string; levels: Levels | null }) {
  const t = useT();
  const live = useLivePrice(symbol, levels);
  if (!live) return null;
  return (
    <>
      <p className="sk-pl">
        {live.at
          ? t("stock.d.priceLive", { time: v.time(live.at) })
          : t("stock.d.priceOn", { day: v.day(live.asOf) })}
      </p>
      {live.crossing ? (
        <p className="sk-pl">
          <CrossingDot />
          <CrossingNote c={live.crossing} />
        </p>
      ) : null}
    </>
  );
}

function Head({ symbol }: { symbol: string }) {
  const t = useT();
  const lang = getLang();
  return (
    <Section
      bare
      id="stock-head"
      title={symbol}
      symbol={symbol}
      updatedAt={(e) => e?.head?.as_of}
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
        const call = e.call && shownCall({ verdict: e.call.verdict }).hasView ? e.call : null;
        const thin = e.call?.thin ?? false;
        const line = callLine(e, lang, t(thin ? "stock.nv.thin" : "stock.nv.head"));
        return (
          <>
            <header className="sk-ph">
              <div className="sk-ph1">
                <h2>{h.name}</h2>
                <Role symbol={h.symbol} isin={h.isin} />
                <span className="sk-sx">{[h.symbol, h.exchange].join(" · ")}</span>
                <span className="sk-sp" />
                <HeadPrice symbol={symbol} levels={e.call ?? null} />
              </div>
              <div className="sk-ph2">
                <VerdictChip
                  symbol={symbol}
                  isin={h.isin}
                  verdict={call?.verdict ?? null}
                  thin={thin}
                />
                {line ? (
                  <span className="sk-callsum" data-testid="stock-head-call" title={line}>
                    {line}
                  </span>
                ) : null}
              </div>
              <HeadPriceNote symbol={symbol} levels={e.call ?? null} />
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

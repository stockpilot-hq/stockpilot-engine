// What we hold of this stock across every account: shares, the average we paid, what it is worth, the gain. Owner data, so
// it keeps its own read.
import { type HoldingsResponse, screenRoutes } from "@stockpilot/contract";
import { money, pct } from "../../format";
import { Bannered, Pane } from "../../panekit";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { useStockEntry } from "./useStockEntry";

export function holdingOf(rows: HoldingsResponse["holdings"], symbol: string) {
  const mine = rows.filter((r) => r.kind === "stock" && r.symbol === symbol && r.quantity > 0);
  const qty = mine.reduce((a, r) => a + r.quantity, 0);
  if (!qty) return null;
  const cost = mine.reduce((a, r) => a + r.quantity * r.avg_price, 0);
  return { qty, avg: cost / qty, cost, sources: [...new Set(mine.map((r) => r.source))] };
}

function HoldingBody({ symbol, rows }: { symbol: string; rows: HoldingsResponse["holdings"] }) {
  const t = useWords();
  const head = useStockEntry(symbol)?.head;
  const h = holdingOf(rows, symbol);
  if (!h)
    return (
      <p className="pane-state empty" data-testid="stock-holding-none">
        {t("stock.hold.none")}
      </p>
    );
  const price = head?.close ?? null;
  const value = price === null ? null : price * h.qty;
  const gain = value === null ? null : value - h.cost;
  const gainPct = gain === null ? null : (gain / h.cost) * 100;
  const cls = gain === null ? "" : gain >= 0 ? "up" : "dn";
  return (
    <div data-testid="stock-holding">
      <p>{t("stock.hold.sentence").replace("{q}", String(h.qty)).replace("{avg}", money(h.avg))}</p>
      <dl className="k-kv">
        <div className="k-row">
          <dt>{t("stock.hold.qty")}</dt>
          <dd className="num">{h.qty}</dd>
        </div>
        <div className="k-row">
          <dt>{t("stock.hold.avg")}</dt>
          <dd className="num">{money(h.avg)}</dd>
        </div>
        <div className="k-row">
          <dt>{t("stock.hold.cost")}</dt>
          <dd className="num">{money(h.cost, 0)}</dd>
        </div>
        <div className="k-row">
          <dt>{t("stock.hold.value")}</dt>
          <dd className="num">
            {value === null ? <span className="k-note">{t("v3.noPrice")}</span> : money(value, 0)}
          </dd>
        </div>
        <div className="k-row">
          <dt>{gain !== null && gain < 0 ? t("stock.hold.loss") : t("stock.hold.gain")}</dt>
          <dd className={`num ${cls}`}>
            {gain === null || gainPct === null ? (
              <span className="k-note">{t("v3.noPrice")}</span>
            ) : (
              <>
                {money(gain, 0)} <span className="k-note">{pct(gainPct)}</span>
              </>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function HoldingSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="holding" quiet>
      <Sec icon="hold" title={t("stock.yourHold")}>
        <Pane<HoldingsResponse>
          bare
          id="stock-holding"
          title={t("stock.yourHold")}
          route={screenRoutes.holdings}
          updatedAt={(d) =>
            d.holdings.reduce<string | null>(
              (a, r) => (a === null || r.snapshot_at > a ? r.snapshot_at : a),
              null,
            )
          }
          windowHours={96}
        >
          {(d) => <HoldingBody symbol={symbol} rows={d.holdings} />}
        </Pane>
      </Sec>
    </Bannered>
  );
}

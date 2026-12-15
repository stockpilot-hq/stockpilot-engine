// Holdings: what is owned, how many, the price, the gain, and today's call. The last synced snapshot, with its
// date: the reader may skip a Sync, so the page says "as of" and never pretends the snapshot is live. One read
// (GET /api/portfolio/overview) carries the rows, the names and prices, the calls and the holdings outside India, so
// the screen opens on one answer; a figure that is blank always says why.
import {
  type OverviewResponse,
  type RawHolding,
  screenRoutes,
  strengthOf,
} from "@stockpilot/contract";
import { useState } from "react";
import { AsOfLine, Pane } from "../../panekit";
import { useT, v } from "../../words";
import { StockLink } from "../_kit/StockLink";
import { openLinks } from "../_kit/stockbits";
import { Seg, VChip } from "../_kit/ui";
import { Month } from "./Month";
import { Plan } from "./Plan";

type Scope = "all" | "kite" | "other" | "outside";
/** The newest snapshot time among the rows (IST text compares as text), or null with none. */
export const newestSnapshot = (rows: RawHolding[]): string | null =>
  rows.reduce<string | null>((a, r) => (a === null || r.snapshot_at > a ? r.snapshot_at : a), null);

type Chip = OverviewResponse["calls"][number]["chip"];
type Line = {
  key: string;
  symbol: string;
  name: string | null;
  priceOn: string | null;
  kind: RawHolding["kind"] | "outside";
  source: string;
  /** The statement's day, for a holding outside India. */
  statementOn: string | null;
  qty: number | null;
  /** Worth now and what was paid, in rupees; null when there is nothing to work them from. */
  value: number | null;
  cost: number | null;
  sector: string | null;
  /** The share of the price day's volume taken for delivery (percent) and the place in the momentum ranking; null with none. */
  delivery: number | null;
  rank: number | null;
  call: { chip: Chip; chance: number | null } | null;
};

/** The lines of the table: the held rows with their price and call, then the holdings outside India. */
export function linesOf(d: OverviewResponse): Line[] {
  const quote = new Map(d.quotes.map((q) => [q.symbol, q]));
  const call = new Map(d.calls.map((c) => [c.symbol, c]));
  const held: Line[] = d.holdings.map((r) => {
    const q = r.kind === "stock" ? quote.get(r.symbol) : undefined;
    const price = q?.price ?? null;
    return {
      key: `${r.source}|${r.account}|${r.kind}|${r.symbol}`,
      symbol: r.symbol,
      name: q?.name ?? null,
      priceOn: q?.price_on ?? null,
      kind: r.kind,
      source: r.source,
      statementOn: null,
      qty: r.quantity,
      value: price === null ? null : price * r.quantity,
      cost: r.avg_price * r.quantity,
      sector: q?.sector ?? null,
      delivery: q?.delivery_pct ?? null,
      rank: q?.rank ?? null,
      call: r.kind === "stock" ? (call.get(r.symbol) ?? null) : null,
    };
  });
  const outside: Line[] = d.outside.map((o) => ({
    key: `outside|${o.symbol}`,
    symbol: o.symbol,
    name: null,
    priceOn: null,
    kind: "outside",
    source: "outside",
    statementOn: o.as_of,
    qty: o.quantity,
    value: o.value_inr,
    cost: o.value_inr === null ? null : o.cost_basis_inr,
    sector: null,
    delivery: null,
    rank: null,
    call: null,
  }));
  return [...held, ...outside];
}

function Table({ d }: { d: OverviewResponse }) {
  const t = useT();
  const [scope, setScope] = useState<Scope>("all");
  const lines = linesOf(d).filter(
    (l) =>
      scope === "all" ||
      (scope === "kite" && l.source === "kite") ||
      (scope === "outside" && l.kind === "outside") ||
      (scope === "other" && l.source !== "kite" && l.kind !== "outside"),
  );
  const sorted = [...lines].sort((a, b) => (b.value ?? b.cost ?? 0) - (a.value ?? a.cost ?? 0));
  const priced = lines.filter((l) => l.value !== null);
  const total = priced.reduce((a, l) => a + (l.value ?? 0), 0);
  const cost = priced.reduce((a, l) => a + (l.cost ?? 0), 0);
  const totalGain = total - cost;
  const sectors = new Map<string, number>();
  for (const l of priced)
    if (l.sector) sectors.set(l.sector, (sectors.get(l.sector) ?? 0) + (l.value ?? 0));
  // Why a worth is blank: a fund has no price here, a holding outside India has none on its statement, a stock has none stored.
  const noValue = (l: Line) =>
    t(
      l.kind === "outside"
        ? "pf.noStatementValue"
        : l.kind === "stock"
          ? "pf.noPrice"
          : "pf.noPriceFund",
    );
  const noCall = (l: Line) =>
    t(
      l.kind !== "stock" ? "pf.noCallKind" : d.calls_as_of === null ? "pf.noCallsYet" : "pf.noView",
    );
  return (
    <>
      <header className="pf-head">
        <div>
          <p className="k-eyebrow">{t("pf.portfolio")}</p>
          <h1 className="num" data-testid="pf-total">
            {priced.length > 0 ? t("fig.money", { v: v.money(total) }) : t("pf.noPrice")}
          </h1>
          <AsOfLine />
          {priced.length > 0 ? (
            <p className="k-note" data-testid="pf-gain">
              {t("pf.gainLine")}{" "}
              <b className={totalGain >= 0 ? "up" : "dn"}>
                {t("fig.money", { v: v.money(totalGain) })} (
                {t("fig.signedPct", { v: v.signedPct(cost > 0 ? (totalGain / cost) * 100 : 0) })})
              </b>{" "}
              · {t("pf.holdingsN", { n: v.count(priced.length) })}
            </p>
          ) : null}
        </div>
        <Seg
          label={t("pf.srcT")}
          value={scope}
          onChange={setScope}
          options={[
            { id: "all", label: t("pf.srcAll") },
            { id: "kite", label: t("pf.srcKite") },
            { id: "other", label: t("pf.srcSc") },
            ...(d.outside.length > 0
              ? [{ id: "outside" as const, label: t("pf.srcOutside") }]
              : []),
          ]}
        />
      </header>
      <Month budgetOf={d.money} sectors={sectors} total={total} />
      <div className="k-scroll card pf-tablewrap">
        <table className="k-table pf-table" data-testid="holdings-table">
          <thead>
            <tr>
              <th>{t("pf.hHolding")}</th>
              <th className="r">{t("pf.value")}</th>
              <th className="r">{t("pf.hGain")}</th>
              <th>{t("pf.hShare")}</th>
              <th className="r">{t("pf.chance")}</th>
              <th className="r">{t("pf.hDelivery")}</th>
              <th className="r">{t("pf.hRank")}</th>
              <th className="r">{t("pf.lotQ")}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((l) => {
              const worth = l.value;
              const gain = worth === null || l.cost === null ? null : worth - l.cost;
              const gainPct =
                gain === null || l.cost === null || l.cost <= 0 ? null : (gain / l.cost) * 100;
              const share = worth !== null && total > 0 ? (worth / total) * 100 : null;
              return (
                <tr key={l.key}>
                  <td>
                    <span className="pf-hold">
                      {l.call ? <VChip verdict={l.call.chip} /> : null}
                      {l.kind === "stock" ? (
                        <StockLink symbol={l.symbol}>
                          <b>{l.name ?? l.symbol}</b>
                        </StockLink>
                      ) : (
                        <b>{l.symbol}</b>
                      )}{" "}
                      <span className="k-note">
                        {l.kind === "stock"
                          ? `${l.name ? `${l.symbol} · ` : ""}${l.source}`
                          : l.kind === "outside"
                            ? `${t("pf.outside")} · ${t("pf.statementOn", { d: v.day(l.statementOn ?? "") })}`
                            : t(`pf.kind.${l.kind}`)}
                        {l.kind === "stock" && worth !== null ? (
                          // The date and the link stay together on one short line (never split across two).
                          <span className="pf-px">
                            {l.priceOn ? `${t("pf.priceOn", { d: v.day(l.priceOn) })} · ` : ""}
                            <a
                              href={openLinks({ symbol: l.symbol, exchange: "NSE" }).kite}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {t("pf.openKite")}
                            </a>
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </td>
                  <td className="r num">
                    {worth === null ? (
                      <span className="k-note">{noValue(l)}</span>
                    ) : (
                      t("fig.money", { v: v.money(worth) })
                    )}
                  </td>
                  <td className={`r num ${gain === null ? "" : gain >= 0 ? "up" : "dn"}`}>
                    {gain === null ? (
                      <span className="k-note">{noValue(l)}</span>
                    ) : (
                      <>
                        {t("fig.money", { v: v.money(gain) })}{" "}
                        {gainPct === null ? null : (
                          <span className="k-note">
                            {t("fig.signedPct", { v: v.signedPct(gainPct) })}
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="num">
                    {share === null ? (
                      <span className="k-note">{noValue(l)}</span>
                    ) : (
                      <span className="pf-share">
                        <span className="k-bar-h gain" aria-hidden="true">
                          <i style={{ width: `${Math.min(100, share * 4)}%` }} />
                        </span>
                        {t("fig.pct", { v: v.pct(share) })}
                      </span>
                    )}
                  </td>
                  <td className="r num">
                    {l.call?.chance == null ? (
                      <span className="k-note">{noCall(l)}</span>
                    ) : (
                      t("fig.pct", { v: v.pct(strengthOf(l.call.chance), 0) })
                    )}
                  </td>
                  <td className="r num">
                    {l.delivery === null ? (
                      <span className="k-note">{t("pf.noFigure")}</span>
                    ) : (
                      t("fig.pct", { v: v.pct(l.delivery) })
                    )}
                  </td>
                  <td className="r num">
                    {l.rank === null ? (
                      <span className="k-note">{t("pf.noFigure")}</span>
                    ) : (
                      t("fig.num", { v: v.num(l.rank) })
                    )}
                  </td>
                  <td className="r num">
                    {l.qty === null ? (
                      <span className="k-note">{t("pf.noQty")}</span>
                    ) : (
                      t("fig.num", { v: v.num(l.qty) })
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Plan mix={d.mix} />
    </>
  );
}

export function Holdings() {
  const t = useT();
  return (
    <Pane<OverviewResponse>
      bare="titled"
      id="holdings"
      title={t("pf.holdingsTitle")}
      route={screenRoutes.overview}
      asOf="panes.asof.prices"
      updatedAt={(d) => newestSnapshot(d.holdings)}
      windowHours={96}
      isEmpty={(d) => d.holdings.length === 0 && d.outside.length === 0}
    >
      {(d) => <Table d={d} />}
    </Pane>
  );
}

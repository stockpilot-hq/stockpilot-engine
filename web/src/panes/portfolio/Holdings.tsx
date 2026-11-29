// Holdings: what is owned, how many, the price, the gain, and today's call. The last synced snapshot, with its
// date: the father may skip a Sync, so the page says "as of" and never pretends the snapshot is live.
import {
  type HoldingsResponse,
  type RawHolding,
  type StockInfoResponse,
  screenRoutes,
  type TodayResponse,
} from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { lakh, money, pct } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";
import { StockLink } from "../_kit/StockLink";
import { openLinks } from "../_kit/stockbits";
import { Seg, VChip } from "../_kit/ui";
import { Month } from "./Month";

type Scope = "all" | "kite" | "other";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Thu 26 Nov" from an IST time text; undefined if it is not one. */
export function asOfDay(ist: string | null | undefined): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ist ?? "");
  if (!m) return undefined;
  const wd = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`).getUTCDay();
  return `${DAYS[wd]} ${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}

/** "27 Nov" from a day text (the line under a name is short on a phone); the text itself if it is not a day. */
export function dayMonth(day: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day);
  return m ? `${Number(m[2])} ${MONTHS[Number(m[1]) - 1]}` : day;
}

/** The newest snapshot time among the rows (IST text compares as text), or null with none. */
export const newestSnapshot = (rows: RawHolding[]): string | null =>
  rows.reduce<string | null>((a, r) => (a === null || r.snapshot_at > a ? r.snapshot_at : a), null);

const GROUP_WORD: Record<keyof TodayResponse["groups"], string> = {
  sell: "pf.call.sell",
  weak: "pf.call.weak",
  fine_keep: "pf.call.keep",
  close_to_buy: "pf.call.buy",
  unusual: "pf.call.unusual",
};
/** Today's call for a symbol, as a words key; null when the call is not made (or not for a fund). */
export function callWord(today: TodayResponse | undefined, symbol: string): string | null {
  if (!today) return null;
  for (const g of Object.keys(GROUP_WORD) as (keyof TodayResponse["groups"])[])
    if (today.groups[g].some((x) => x.symbol === symbol)) return GROUP_WORD[g];
  return null;
}

const GROUP_CHIP: Record<keyof TodayResponse["groups"], string> = {
  sell: "sell",
  weak: "weak",
  fine_keep: "keep",
  close_to_buy: "buy",
  unusual: "watch",
};
/** Today's call for a symbol as the call chip's word and our chance; null when no call is made. */
export function callOf(
  today: TodayResponse | undefined,
  symbol: string,
): { chip: string; chance: number | null } | null {
  if (!today) return null;
  for (const g of Object.keys(GROUP_CHIP) as (keyof TodayResponse["groups"])[]) {
    const hit = today.groups[g].find((x) => x.symbol === symbol);
    if (hit) return { chip: GROUP_CHIP[g], chance: hit.chance };
  }
  return null;
}

type Line = {
  key: string;
  symbol: string;
  name: string | null;
  priceOn: string | null;
  kind: RawHolding["kind"];
  source: string;
  qty: number;
  avg: number;
  price: number | null;
  prev: number | null;
  sector: string | null;
};
const get = async <T,>(path: string): Promise<T> => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return (await r.json()) as T;
};

function Table({ rows, snapshot }: { rows: RawHolding[]; snapshot: string | null }) {
  const t = useWords();
  const [scope, setScope] = useState<Scope>("all");
  const symbols = [...new Set(rows.filter((r) => r.kind === "stock").map((r) => r.symbol))];
  // Prices and calls are extras: if they fail the table still shows what is owned.
  const quotes = useQuery({
    queryKey: ["holdings", "info", symbols.join(",")],
    queryFn: () =>
      get<StockInfoResponse>(`/api/stocks/info?symbols=${encodeURIComponent(symbols.join(","))}`),
    enabled: symbols.length > 0,
    retry: false,
  });
  const today = useQuery({
    queryKey: ["holdings", "today"],
    queryFn: () => get<TodayResponse>("/api/today"),
    retry: false,
  });
  const info = new Map((quotes.data?.stocks ?? []).map((q) => [q.symbol, q]));
  const lines: Line[] = rows
    .filter((r) => scope === "all" || (scope === "kite") === (r.source === "kite"))
    .map((r) => ({
      key: `${r.source}|${r.account}|${r.kind}|${r.symbol}`,
      symbol: r.symbol,
      name: info.get(r.symbol)?.name ?? null,
      priceOn: info.get(r.symbol)?.price_on ?? null,
      kind: r.kind,
      source: r.source,
      qty: r.quantity,
      avg: r.avg_price,
      price: r.kind === "stock" ? (info.get(r.symbol)?.price ?? null) : null,
      prev: r.kind === "stock" ? (info.get(r.symbol)?.prev_close ?? null) : null,
      sector: r.kind === "stock" ? (info.get(r.symbol)?.sector ?? null) : null,
    }));
  const value = (l: Line) => (l.price === null ? null : l.price * l.qty);
  const sorted = [...lines].sort(
    (a, b) => (value(b) ?? b.avg * b.qty) - (value(a) ?? a.avg * a.qty),
  );
  const priced = lines.filter((l) => l.price !== null);
  const total = priced.reduce((a, l) => a + (value(l) ?? 0), 0);
  const cost = priced.reduce((a, l) => a + l.avg * l.qty, 0);
  const totalGain = total - cost;
  const sectors = new Map<string, number>();
  for (const l of priced)
    if (l.sector) sectors.set(l.sector, (sectors.get(l.sector) ?? 0) + (value(l) ?? 0));
  return (
    <>
      <header className="pf-head">
        <div>
          <p className="k-eyebrow">{t("v2.portfolio")}</p>
          <h1 className="num" data-testid="pf-total">
            {priced.length > 0 ? lakh(total) : t("pf.noPrice")}
          </h1>
          {priced.length > 0 ? (
            <p className="k-note" data-testid="pf-gain">
              {t("pf.gainLine")}{" "}
              <b className={totalGain >= 0 ? "up" : "dn"}>
                {money(totalGain, 0)} ({pct(cost > 0 ? (totalGain / cost) * 100 : 0)})
              </b>{" "}
              · {priced.length} {t("pf.holdingsN")}
            </p>
          ) : null}
          <p className="k-note" data-testid="holdings-asof">
            {t("pf.asOf")} {asOfDay(snapshot)}
          </p>
        </div>
        <Seg
          label={t("v2.srcT")}
          value={scope}
          onChange={setScope}
          options={[
            { id: "all", label: t("v2.srcAll") },
            { id: "kite", label: t("v2.srcKite") },
            { id: "other", label: t("v2.srcSc") },
          ]}
        />
      </header>
      <Month sectors={sectors} total={total} />
      <div className="k-scroll card pf-tablewrap">
        <table className="k-table pf-table" data-testid="holdings-table">
          <thead>
            <tr>
              <th>{t("v2.hHolding")}</th>
              <th className="r">{t("pf.value")}</th>
              <th className="r">{t("v2.hGain")}</th>
              <th>{t("v2.hShare")}</th>
              <th className="r">{t("pf.chance")}</th>
              <th className="r">{t("v2.lotQ")}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((l) => {
              const v = value(l);
              const gain = l.price === null ? null : (l.price - l.avg) * l.qty;
              const gainPct = l.price === null || l.avg <= 0 ? null : (l.price / l.avg - 1) * 100;
              const call = l.kind === "stock" ? callOf(today.data, l.symbol) : null;
              const share = v !== null && total > 0 ? (v / total) * 100 : null;
              return (
                <tr key={l.key}>
                  <td>
                    <span className="pf-hold">
                      {call ? <VChip v={call.chip} /> : null}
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
                          : t(`pf.kind.${l.kind}`)}
                        {l.kind === "stock" && l.price !== null ? (
                          // The date and the link stay together on one short line (never split across two).
                          <span className="pf-px">
                            {l.priceOn
                              ? `${t("pf.priceOn").replace("{d}", dayMonth(l.priceOn))} · `
                              : ""}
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
                    {v === null ? <span className="k-note">{t("pf.noPrice")}</span> : money(v, 0)}
                  </td>
                  <td className={`r num ${gain === null ? "" : gain >= 0 ? "up" : "dn"}`}>
                    {gain === null ? (
                      <span className="k-note">{t("pf.noPrice")}</span>
                    ) : (
                      <>
                        {money(gain, 0)}{" "}
                        {gainPct === null ? null : <span className="k-note">{pct(gainPct)}</span>}
                      </>
                    )}
                  </td>
                  <td className="num">
                    {share === null ? (
                      <span className="k-note">{t("pf.noPrice")}</span>
                    ) : (
                      <span className="pf-share">
                        <span className="k-bar-h gain" aria-hidden="true">
                          <i style={{ width: `${Math.min(100, share * 4)}%` }} />
                        </span>
                        {share.toFixed(1)}%
                      </span>
                    )}
                  </td>
                  <td className="r num">
                    {call?.chance == null ? (
                      <span className="k-note">{t("pf.noView")}</span>
                    ) : (
                      `${Math.round(call.chance * 100)}%`
                    )}
                  </td>
                  <td className="r num">{l.qty}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Holdings() {
  const t = useWords();
  return (
    <Pane<HoldingsResponse>
      bare="titled"
      id="holdings"
      title={t("pf.holdingsTitle")}
      route={screenRoutes.holdings}
      updatedAt={(d) => newestSnapshot(d.holdings)}
      windowHours={96}
      isEmpty={(d) => d.holdings.length === 0}
    >
      {(d) => <Table rows={d.holdings} snapshot={newestSnapshot(d.holdings)} />}
    </Pane>
  );
}

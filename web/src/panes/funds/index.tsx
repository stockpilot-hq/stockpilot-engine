import {
  type FundResponse,
  type FundsResponse,
  fundIsins,
  type HoldingsResponse,
  screenRoutes,
  type TradesResponse,
} from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { Pane as PaneDef } from "../../areas";
import { shortDay } from "../../format";
import { AsOfLine, Banner, fill, Pane } from "../../panekit";
import { ListAndPane, type Row } from "../../shell/ListAndPane";
import { useWords } from "../../words";
import {
  bandOf,
  buyDots,
  HISTORY_SHARE,
  idTail,
  type Lot,
  lotsOf,
  matchFund,
  RANGES,
  type Range,
  seriesOf,
  slice,
} from "./funds-core";
import "./funds.css";
import { Overlap } from "../fundoverlap/Overlap";

type Summary = FundsResponse["funds"][number];
type Call = "own" | "buy" | "watch";
const ORDER: Call[] = ["own", "buy", "watch"];
/** One row of the list: a fund in the feed (maybe held), or a held fund the feed does not know (`fund` null). */
type Item = Row & {
  name: string;
  call: Call;
  fund: Summary | null;
  lots: Lot[];
  units: number;
};
const pct = (n: number | null | undefined, d = 1) => (n == null ? "–" : `${n.toFixed(d)}`);
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const money = (n: number) => `₹${inr(n)}`;
const day = (d: string) => `${shortDay(d)} ${d.slice(0, 4)}`;

/** What we hold and have bought, read in the browser only (nothing about holdings leaves it). A failed read leaves
 * the screen with the feed's own Buy and Watch groups. */
const readBook = <T,>(path: string) => ({
  queryKey: ["book", path],
  queryFn: async () => {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`${path} ${r.status}`);
    return (await r.json()) as T;
  },
  staleTime: 60_000,
  retry: false,
});
function useBook() {
  const h = useQuery(readBook<HoldingsResponse>("/api/portfolio/holdings"));
  const t = useQuery(readBook<TradesResponse>("/api/portfolio/trades"));
  return { holdings: h.data?.holdings ?? [], trades: t.data?.trades ?? [] };
}

function Chart({
  fund,
  navs,
  lots,
  range,
}: {
  fund: Summary;
  navs: [string, number][];
  lots: Lot[];
  range: Range;
}) {
  const t = useWords();
  const s = slice(seriesOf(navs), range);
  const band = bandOf(fund);
  const W = 600;
  const H = 220;
  const histW = band ? W * HISTORY_SHARE : W;
  const all = [...s.nav, ...(band ? [band.low, band.high] : [])];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const x = (i: number) => (i / (s.nav.length - 1)) * histW;
  const y = (v: number) => H - 8 - ((v - lo) / (hi - lo || 1)) * (H - 16);
  const line = (v: number[]) => v.map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`).join(" ");
  const dots = buyDots(s, lots);
  const lastY = y(s.nav[s.nav.length - 1] as number);
  return (
    <figure className="fund-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t("funds.chart.alt")}
        data-testid="nav-chart"
      >
        {band ? (
          <>
            <polygon
              className="fcband"
              data-testid="fc-band"
              points={`${histW},${lastY.toFixed(1)} ${W},${y(band.high).toFixed(1)} ${W},${y(band.low).toFixed(1)}`}
            />
            <line className="fcmid" x1={histW} y1={lastY} x2={W} y2={y(band.mid)} />
          </>
        ) : null}
        <polyline className="fundline" points={line(s.nav)} />
        {dots.map((d) => (
          <circle
            key={d.acquired_on}
            className="buy"
            data-testid="buy-dot"
            cx={x(d.i)}
            cy={y(s.nav[d.i] as number)}
            r={6}
          />
        ))}
      </svg>
      <figcaption className="fund-legend note">
        <span className="k fundk">{t("funds.chart.fund")}</span>
        {band ? <span className="k fcbandk">{t("funds.chart.fc")}</span> : null}
        {lots.length ? <span className="k buyk">{t("funds.chart.buy")}</span> : null}
      </figcaption>
      {band ? (
        <p className="note" data-testid="fc-say">
          {fill(t("funds.chart.fcSay"), {
            lo: band.low.toFixed(2),
            mid: band.mid.toFixed(2),
            hi: band.high.toFixed(2),
          })}
        </p>
      ) : null}
    </figure>
  );
}

/** Our weekly call on the fund, from the feed: the call, the measured chance behind it, and why a Buy was held back. */
function CallStrip({ fund }: { fund: Summary }) {
  const t = useWords();
  if (!fund.call) return null;
  const chance = fund.call_chance == null ? null : Math.round(fund.call_chance * 100);
  return (
    <section className="fd-call" aria-label={t("funds.fc.h")} data-testid="fund-call">
      <div className="fd-cw">
        <span className="k-eyebrow">{t("fundcall.this")}</span>
        <span className={`chip fd-${fund.call}`}>{t(`funds.tag.${fund.call}`)}</span>
      </div>
      <div>
        <span className="k-eyebrow">{t("fundcall.chance")}</span>
        {chance == null ? (
          <span className="k-note">{t("funds.fc.few")}</span>
        ) : (
          <>
            <b className="num fd-big">{chance}%</b>
            <span className="fd-meter" aria-hidden="true">
              <i className="k-grow" style={{ width: `${chance}%` }} />
            </span>
            <span className="k-note">
              {fill(t("fundcall.base"), { b: String(chance), n: String(fund.call_cases ?? 0) })}
            </span>
          </>
        )}
      </div>
      {fund.call === "watch" && fund.call_reasons ? (
        <p className="fd-why">
          {fill(t("funds.fc.held"), { why: reasonText(fund.call_reasons, t) })}
        </p>
      ) : null}
    </section>
  );
}

function Vs({ a, b }: { a: number | null | undefined; b: number | null | undefined }) {
  const t = useWords();
  if (a == null || b == null) return null;
  const v = a - b > 1 ? "ahead" : a - b < -1 ? "behind" : "level";
  return <span className={`vs vs-${v}`}>{t(`funds.${v}`)}</span>;
}

function FundPage({ item }: { item: Item }) {
  const t = useWords();
  const [range, setRange] = useState<Range>("5Y");
  const fund = item.fund;
  if (!fund)
    return (
      <article className="detail fund" data-testid="fund-page">
        <header className="detail-head">
          <div>
            <h1>{item.name}</h1>
            <p className="note">{t("funds.unknown")}</p>
          </div>
          <span className="badge v-buy">{t("funds.held")}</span>
        </header>
        <Buys lots={item.lots} />
      </article>
    );
  const rows = [
    { y: 1, f: fund.r1, k: fund.cat_r1 },
    { y: 3, f: fund.r3, k: fund.cat_r3 },
    { y: 5, f: fund.r5, k: fund.cat_r5 },
  ];
  const headline = [...rows].reverse().find((r) => r.f != null);
  const cost1000 = fund.ter == null ? null : (fund.ter * 10).toFixed(2).replace(/\.?0+$/, "");
  const held = item.call === "own";
  return (
    <article className="detail fund" data-testid="fund-page">
      <header className="detail-head">
        <div>
          <h1>{fund.name}</h1>
          <p className="note">{[fund.amc, fund.category].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`badge ${held ? "v-buy" : "v-keep"}`}>
          {held ? t("funds.held") : t("funds.not.held")}
        </span>
      </header>
      <p className="hero num">{fund.nav == null ? "–" : fund.nav.toFixed(2)}</p>
      <p className="note">
        {t("funds.nav")}. {t("funds.nav.note")}
      </p>

      <div className="wl-glance fd-glance">
        {[
          [
            t("funds.glance.ret"),
            headline?.f == null ? "–" : `${pct(headline.f)}%`,
            headline ? `${headline.y}Y` : "",
          ],
          [
            t("funds.cost"),
            fund.ter == null ? "–" : `${fund.ter.toFixed(2)}%`,
            t("funds.glance.costN"),
          ],
          [t("funds.size"), fund.aum_cr == null ? "–" : `₹${inr(fund.aum_cr)} cr`, ""],
          [
            t("funds.glance.fall"),
            fund.max_fall == null ? "–" : `${pct(fund.max_fall, 0)}%`,
            t("funds.glance.fallN"),
          ],
        ].map(([k, v, n], i) => (
          <div key={k} className="wl-g" style={{ animationDelay: `${i * 60}ms` }}>
            <span className="k-eyebrow">{k}</span>
            <b className="num">{v}</b>
            <span className="k-note">{n}</span>
          </div>
        ))}
      </div>
      <menu className="fund-ranges" aria-label={t("funds.range")}>
        {RANGES.map((r) => (
          <button
            key={r}
            type="button"
            className="range"
            aria-pressed={r === range}
            onClick={() => setRange(r)}
          >
            {r}
          </button>
        ))}
      </menu>
      <Pane<FundResponse>
        bare
        id="fund-chart"
        title={fund.name}
        route={screenRoutes.fund}
        params={{ id: fund.id }}
        updatedAt={(d) => (d.as_of ? `${d.as_of}T21:00:00+05:30` : null)}
        windowHours={96}
        isEmpty={(d) => d.fund.navs.length < 2}
      >
        {(d) => <Chart fund={d.fund} navs={d.fund.navs} lots={item.lots} range={range} />}
      </Pane>

      <CallStrip fund={fund} />

      <h2>{t("funds.returns")}</h2>
      {headline?.f != null ? (
        <p>
          {fill(t("funds.returns.say"), {
            y: String(headline.y),
            f: pct(headline.f),
            kind: t(`funds.${vsWord(headline.f, headline.k)}`),
          })}
        </p>
      ) : null}
      <table className="ftable">
        <thead>
          <tr>
            <th />
            <th className="num">{t("funds.returns.fund")}</th>
            <th className="num">{t("funds.returns.kind")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.y}>
              <th scope="row">{r.y}Y</th>
              <td className="num">{r.f == null ? t("funds.returns.young") : `${pct(r.f)}%`}</td>
              <td className="num">
                {r.k == null ? "–" : `${pct(r.k)}%`} <Vs a={r.f} b={r.k} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>{t("funds.rolling")}</h2>
      {fund.roll_median != null && fund.roll_min != null && fund.roll_max != null ? (
        <p>
          {fill(t("funds.rolling.say"), {
            median: pct(fund.roll_median),
            min: pct(fund.roll_min),
            max: pct(fund.roll_max),
            loss:
              fund.roll_loss_share == null ? "–" : String(Math.round(fund.roll_loss_share * 100)),
          })}
        </p>
      ) : (
        <p className="note">{t("funds.rolling.none")}</p>
      )}

      <h2>{t("funds.falls")}</h2>
      {fund.max_fall != null ? (
        <p>{fill(t("funds.falls.say"), { n: pct(Math.abs(fund.max_fall), 0) })}</p>
      ) : (
        <p className="note">{t("funds.falls.none")}</p>
      )}

      <div className="stats">
        <div className="stat">
          <span className="note">{t("funds.cost")}</span>
          <b className="num">{fund.ter == null ? "–" : `${fund.ter.toFixed(2)}%`}</b>
          <span className="note">
            {cost1000 == null ? t("funds.cost.none") : fill(t("funds.cost.say"), { c: cost1000 })}
          </span>
        </div>
        <div className="stat">
          <span className="note">{t("funds.size")}</span>
          <b className="num">{fund.aum_cr == null ? "–" : `₹${inr(fund.aum_cr)} cr`}</b>
          <span className="note">
            {fund.aum_cr == null
              ? t("funds.size.none")
              : fill(t("funds.size.say"), { s: inr(fund.aum_cr) })}
          </span>
        </div>
      </div>

      <Overlap name={fund.name} />
      <Buys lots={item.lots} />
      <p className="note">{t("funds.how")}</p>
    </article>
  );
}

const vsWord = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? "level" : a - b > 1 ? "ahead" : a - b < -1 ? "behind" : "level";

function Buys({ lots }: { lots: Lot[] }) {
  const t = useWords();
  return (
    <>
      <h2>{t("funds.buys")}</h2>
      {lots.length ? (
        <ul className="buys">
          {lots.map((l) => (
            <li key={`${l.acquired_on}-${l.quantity}`}>
              <span>{day(l.acquired_on)}</span>
              <span className="num">
                {l.quantity.toFixed(1)} {t("funds.buys.units")} · {money(l.cost)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">{t("funds.buys.none")}</p>
      )}
    </>
  );
}

/** The list: funds we own first (matched to the feed by ISIN, named from it), then the feed's Buy and Watch calls. */
/** The reasons a Buy was held back arrive as English phrases joined by "; ": each known phrase is said in the reader's
 * language, an unknown one is left as it came. */
const REASONS: Record<string, string> = {
  "last year's return is below the category's middle": "funds.rs.r1",
  "too many rolling years lost money": "funds.rs.roll",
  "size is small or unknown": "funds.rs.size",
  "cost is unknown": "funds.rs.cost",
  "in the top half of its category on 3 years, not the top quarter": "funds.rs.half",
};
export const reasonText = (raw: string, t: (k: string) => string) =>
  raw
    .split("; ")
    .map((r) => (REASONS[r] ? t(REASONS[r]) : r))
    .join("; ");

export function itemsOf(
  funds: Summary[],
  holdings: HoldingsResponse["holdings"],
  trades: TradesResponse["trades"],
  label: (c: Call) => string,
  unnamed: string,
): Item[] {
  const known = funds.map((f) => ({
    f,
    id: f.id,
    name: f.name,
    isins: fundIsins(f.isins_json ?? "[]"),
  }));
  const owned = new Map<string, { units: number; lots: Lot[] }>();
  const extra: Item[] = [];
  for (const h of holdings.filter((x) => x.kind === "mf")) {
    const m = matchFund(h, known);
    const lots = lotsOf(trades, m?.isins ?? [], h.isin ?? h.symbol);
    if (m) {
      const o = owned.get(m.id) ?? { units: 0, lots: [] };
      owned.set(m.id, { units: o.units + h.quantity, lots: [...o.lots, ...lots] });
    } else
      extra.push({
        id: `held:${h.isin ?? h.symbol}`,
        name: `${unnamed} ${idTail(h.isin ?? h.symbol)}`,
        call: "own",
        fund: null,
        lots,
        units: h.quantity,
        group: "own",
        groupLabel: label("own"),
      });
  }
  const mine: Item[] = [];
  const rest: Item[] = [];
  for (const f of funds) {
    const o = owned.get(f.id);
    const call: Call | null = o ? "own" : (f.call ?? null);
    if (!call) continue;
    (o ? mine : rest).push({
      id: f.id,
      name: f.name,
      call,
      fund: f,
      lots: o?.lots ?? [],
      units: o?.units ?? 0,
      group: call,
      groupLabel: label(call),
    });
  }
  const best = (a: Item, b: Item) =>
    (b.fund?.r3 ?? b.fund?.r1 ?? -999) - (a.fund?.r3 ?? a.fund?.r1 ?? -999) ||
    a.name.localeCompare(b.name);
  return [
    ...mine.sort(best),
    ...extra,
    ...rest.sort((a, b) => ORDER.indexOf(a.call) - ORDER.indexOf(b.call) || best(a, b)),
  ];
}

function Body({ d }: { d: FundsResponse }) {
  const t = useWords();
  const book = useBook();
  const items = useMemo(
    () =>
      itemsOf(d.funds, book.holdings, book.trades, (c) => t(`funds.g.${c}`), t("funds.unnamed")),
    [d, book.holdings, book.trades, t],
  );
  if (!d.funds.length) return <Banner id="funds" whole={false} />;
  if (!items.length) return <p className="pane-state empty">{t("funds.none")}</p>;
  return (
    <div className="funds">
      <AsOfLine floating />
      <ListAndPane
        items={items}
        label={t("funds.list.label")}
        renderRow={(f) => (
          <>
            <span className="lp-name">
              <b>{f.name}</b>
              <span className="note">
                {f.fund
                  ? [f.fund.amc, f.fund.category].filter(Boolean).join(" · ")
                  : t("funds.unknown")}
              </span>
            </span>
            <span className="num lp-price">
              {f.fund ? `${pct(f.fund.r3 ?? f.fund.r1)}%` : ""}
              <span className={`fd-tag fd-${f.call === "own" ? (f.fund?.call ?? "own") : f.call}`}>
                {t(`funds.tag.${f.call === "own" ? (f.fund?.call ?? "own") : f.call}`)}
              </span>
            </span>
          </>
        )}
        renderPane={(f) => <FundPage item={f} />}
      />
    </div>
  );
}

export function FundsPane() {
  const t = useWords();
  return (
    <Pane<FundsResponse>
      bare="titled"
      id="funds"
      title={t("funds.title")}
      route={screenRoutes.funds}
      asOf="panes.asof.funds"
      updatedAt={(d) => (d.as_of ? `${d.as_of}T21:00:00+05:30` : null)}
      windowHours={96}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}

const pane: PaneDef = {
  id: "funds",
  path: "/funds",
  titleKey: "funds.title",
  Component: FundsPane,
};
export default pane;

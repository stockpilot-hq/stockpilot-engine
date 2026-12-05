// The stock's page, wired to the API: header and price with the watch star, chart, our call with its reasoning, what we
// hold of it, facts, news and similar companies, each a <Pane> with its own read, so one failing read never blanks
// the rest. Each section sits behind its own banner switch (Admin, Screens); a parked one draws nothing. Header and chart read the stock's payload (one Part each). The chart draws the forecast band and
// levels from the published calls and our buys and sells from the trades read.
import {
  type CallView,
  type ChartResponse,
  type FactsResponse,
  type HoldingsResponse,
  routePath,
  type StockCall,
  type StockCallPayload,
  type StockChartPayload,
  type StockHeadPayload,
  type StockInfoResponse,
  type StockNewsPayload,
  type StockResultsPayload,
  screenRoutes,
  type TradesResponse,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { type ChartTrade, StockChart } from "../../charts/StockChart";
import { callFromViews, type Ohlc } from "../../charts/series";
import { dayMove, money, pct, plainText, shortDay, stamp } from "../../format";
import { Bannered, Pane } from "../../panekit";
import { fetchPane, type PaneFetcher } from "../../panekit/fetchPane";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { Analyse } from "../_kit/Analyse";
import { StockLink } from "../_kit/StockLink";
import { Sec, VChip } from "../_kit/ui";
import { useStarsLoaded, useWatch, watch } from "../_kit/watch";
import { ImpactLine } from "../market/News";

const atClose = (day: string) => `${day}T15:30:00+05:30`;

/** The contract's verdict word to the screen's chip class and word. "No view yet" has none. */
export function verdictKey(v: string): "sell" | "weak" | "buy" | "keep" | "watch" | null {
  switch (v) {
    case "Sell":
      return "sell";
    case "Weak":
    case "Trim":
      return "weak";
    case "Buy":
      return "buy";
    case "Hold":
      return "keep";
    case "Watch":
      return "watch";
    default:
      return null;
  }
}

/** The call to show: the newest day's, shortest horizon first. null when there is none. */
export function pickCall(calls: CallView[]): CallView | null {
  const day = calls.reduce((m, c) => (c.made_on > m ? c.made_on : m), "");
  return (
    calls
      .filter((c) => c.made_on === day)
      // The same rule as the API's `currentCall`: NSE before BSE, then the shortest horizon.
      .sort(
        (a, b) =>
          (a.exchange === "NSE" ? 0 : 1) - (b.exchange === "NSE" ? 0 : 1) ||
          a.horizon_days - b.horizon_days,
      )[0] ?? null
  );
}

export function barsOfChart(c: ChartResponse): Ohlc[] {
  return c.d.map((time, i) => {
    const close = c.c[i] as number;
    return {
      time,
      open: c.o[i] ?? close,
      high: c.h[i] ?? close,
      low: c.l[i] ?? close,
      close,
      volume: c.v[i] ?? 0,
    };
  });
}

/** The watch star and "Hide for 30 days": the same writes the lists make. */
function Actions({ symbol, name }: { symbol: string; name: string }) {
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
        onClick={() => watch.toggleStar(symbol, t("_kit.added"), t("_kit.removed"), name)}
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
            ? watch.set("snooze", symbol, false)
            : watch.set("snooze", symbol, true, t("stock.snoozed"))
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

/** One pane's answer through the same cache key the <Pane> uses, so a second reader costs no second request. */
function usePaneRead<T>(
  route: (typeof screenRoutes)[keyof typeof screenRoutes],
  symbol: string,
  fetcher?: PaneFetcher,
) {
  const qc = useQueryClient();
  const path = routePath(route, { symbol });
  return useQuery({
    queryKey: ["pane", path],
    queryFn: async () => {
      const got = await fetchPane<T>(path, qc.getQueryData(["pane", path]), fetcher);
      return { ...got, data: route.response.parse(got.data) as T };
    },
    staleTime: 15_000,
    retry: false,
  }).data?.data;
}

/** A stock with no payload yet (never traded, or not loaded) answers 404: the section says so instead of failing. */
const orNothing: PaneFetcher = async (url, init) => {
  const res = await fetch(url, init);
  return res.status === 404 ? Response.json(null) : res;
};

function Head({ symbol }: { symbol: string }) {
  const t = useWords();
  const call = usePaneRead<StockCallPayload | null>(screenRoutes.stockCall, symbol, orNothing);
  const verdict = call ? verdictKey(call.body.verdict) : null;
  return (
    <Pane<StockHeadPayload | null>
      bare
      id="stock-head"
      title={symbol}
      route={screenRoutes.stockHead}
      params={{ symbol }}
      fetcher={orNothing}
      updatedAt={(d) => (d ? atClose(d.as_of) : null)}
      windowHours={72}
    >
      {(d) => {
        if (d === null)
          return (
            <p className="pane-state empty" data-testid="stock-head-empty">
              {t("stock.d.unknown")}
            </p>
          );
        const h = d.body;
        const day = dayMove(h.close, h.prev_close);
        return (
          <>
            <header className="sk-head">
              <div className="sk-hl">
                {verdict ? <VChip v={verdict} /> : null}
                <h2>{h.name}</h2>
                <p className="note">{[h.symbol, h.exchange].join(" · ")}</p>
              </div>
              <div className="sk-hr">
                <p className="px num">{money(h.close)}</p>
                <p className="sk-pl">
                  {day === null ? null : (
                    <span className={day >= 0 ? "up" : "dn"}>
                      {pct(day)} {t("stock.today")}
                    </span>
                  )}
                  {day === null ? "" : " · "}
                  {t("stock.d.priceOn").replace("{day}", shortDay(h.as_of))}
                </p>
              </div>
            </header>
            <Actions symbol={h.symbol} name={h.name} />
          </>
        );
      }}
    </Pane>
  );
}

/** Our buys and sells of this stock, for the chart's markers: sell-side rows and buy-side rows only. */
export function chartTradesOf(rows: TradesResponse["trades"], symbol: string): ChartTrade[] {
  return rows
    .filter((r) => r.kind === "stock" && r.symbol === symbol && r.quantity > 0)
    .flatMap((r) =>
      r.side === "buy" || r.side === "sell"
        ? [{ date: r.trade_date, kind: r.side, qty: r.quantity } as ChartTrade]
        : [],
    );
}

function ChartBody({ symbol, bars }: { symbol: string; bars: Ohlc[] }) {
  const calls = usePaneRead<{ calls: CallView[] }>(screenRoutes.stockCalls, symbol);
  const tr = usePaneRead<TradesResponse>(screenRoutes.stockTrades, symbol);
  const last = bars[bars.length - 1];
  const day = calls ? (pickCall(calls.calls)?.made_on ?? null) : null;
  const call =
    last && calls && day
      ? callFromViews(
          calls.calls.filter((c) => c.made_on === day),
          last.close,
        )
      : null;
  const trades = useMemo(() => (tr ? chartTradesOf(tr.trades, symbol) : []), [tr, symbol]);
  return <StockChart bars={bars} call={call} trades={trades} />;
}

function ChartSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane<StockChartPayload | null>
      bare
      id="stock-chart"
      title={t("stock.chartH")}
      route={screenRoutes.stockChart}
      params={{ symbol }}
      fetcher={orNothing}
      updatedAt={(d) => (d ? atClose(d.as_of) : null)}
      windowHours={72}
    >
      {(payload) =>
        !payload || payload.body.c.length === 0 ? (
          <div className="pane-state empty" data-testid="stock-chart-none">
            <p>{t("stock.skNoChart")}</p>
            <p className="note">{t("stock.d.noChartP")}</p>
          </div>
        ) : (
          <ChartBody symbol={symbol} bars={barsOfChart(payload.body)} />
        )
      }
    </Pane>
  );
}

/** What moved since the call before: verdict, chance, the two levels, in the call's own horizon. */
export function changesOf(calls: CallView[]) {
  const cur = pickCall(calls);
  if (!cur) return null;
  const prev = calls
    .filter((c) => c.horizon_days === cur.horizon_days && c.made_on < cur.made_on)
    .sort((a, b) => (a.made_on < b.made_on ? 1 : -1))[0];
  return { cur, prev: prev ?? null };
}

function ChangedBody({ symbol, calls }: { symbol: string; calls: CallView[] }) {
  const t = useWords();
  const ch = changesOf(calls);
  const chart = usePaneRead<StockChartPayload | null>(
    screenRoutes.stockChart,
    symbol,
    orNothing,
  )?.body;
  if (!ch || ch.cur.chance === null)
    return <p className="pane-state empty">{t("stock.chg.none")}</p>;
  const { cur, prev } = ch;
  if (!prev)
    return <p className="note">{t("stock.chg.first").replace("{day}", shortDay(cur.made_on))}</p>;
  const p = (x: number | null) => (x === null ? 0 : Math.round(x * 100));
  const lines: string[] = [];
  if (cur.verdict !== prev.verdict)
    lines.push(
      t("stock.chg.verdict")
        .replace("{a}", t(`stock.verdict.${verdictKey(prev.verdict) ?? "watch"}`))
        .replace("{b}", t(`stock.verdict.${verdictKey(cur.verdict) ?? "watch"}`)),
    );
  else
    lines.push(
      t("stock.chg.same")
        .replace("{v}", t(`stock.verdict.${verdictKey(cur.verdict) ?? "watch"}`))
        .replace("{p}", String(p(cur.chance))),
    );
  if (p(cur.chance) !== p(prev.chance))
    lines.push(
      t("stock.chg.chance")
        .replace("{a}", String(p(prev.chance)))
        .replace("{b}", String(p(cur.chance))),
    );
  const lv = (k: "could_rise_to" | "sell_at_once_at", key: string) => {
    const a = prev[k];
    const b = cur[k];
    if (a !== null && b !== null && Math.round(a) !== Math.round(b))
      lines.push(t(key).replace("{a}", money(a, 0)).replace("{b}", money(b, 0)));
  };
  lv("could_rise_to", "stock.chg.rise");
  lv("sell_at_once_at", "stock.chg.fall");
  const at = chart?.d.indexOf(prev.made_on) ?? -1;
  const idx = at >= 0 ? at : (chart?.d.findIndex((d) => d >= prev.made_on) ?? -1);
  const was = idx >= 0 ? chart?.c[idx] : undefined;
  const now = chart?.c[chart.c.length - 1];
  if (was && now)
    lines.push(
      t("stock.chg.price")
        .replace("{day}", shortDay(prev.made_on))
        .replace("{p}", pct(((now - was) / was) * 100)),
    );
  return (
    <div data-testid="stock-changed">
      <p className="note">{t("stock.chg.since").replace("{day}", shortDay(prev.made_on))}</p>
      <ul className="k-ul">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

function ChangedSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane
      bare
      id="stock-changed"
      title={t("stock.changedH")}
      route={screenRoutes.stockCalls}
      params={{ symbol }}
      updatedAt={(d: { calls: CallView[] }) => {
        const c = pickCall(d.calls);
        return c ? atClose(c.made_on) : null;
      }}
      windowHours={48}
    >
      {(d: { calls: CallView[] }) => <ChangedBody symbol={symbol} calls={d.calls} />}
    </Pane>
  );
}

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

/** Our mechanical call on one stock: verdict, chance, expected range, reasons and levels, from the stock's `call` Part. A stock
 * the history is too thin for says so in the reasons and shows no chance, range or levels. */
function CallBody({ c }: { c: StockCall }) {
  const t = useWords();
  const lang = getLang();
  const v = verdictKey(c.verdict);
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

function CallSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane<StockCallPayload | null>
      bare
      id="stock-call"
      title={t("stock.ourView")}
      route={screenRoutes.stockCall}
      params={{ symbol }}
      fetcher={orNothing}
      updatedAt={(d) => (d ? atClose(d.as_of) : null)}
      windowHours={72}
    >
      {(d) =>
        d === null ? (
          <p className="pane-state empty" data-testid="stock-call-none">
            {t("stock.d.noCall")}
          </p>
        ) : (
          <CallBody c={d.body} />
        )
      }
    </Pane>
  );
}

type Facts = NonNullable<FactsResponse["facts"]>;
function FactsBody({ f }: { f: Facts }) {
  const t = useWords();
  const lang = getLang();
  const n = (v: number | null, f2: (x: number) => string) =>
    v === null ? t("stock.na.fig") : f2(v);
  const rows: { k: string; v: string; sector?: string }[] = [
    {
      k: t("stock.fPe"),
      v: n(f.pe, (x) => x.toFixed(1)),
      sector: f.pe_sector === null ? t("stock.na.peers") : f.pe_sector.toFixed(1),
    },
    { k: t("stock.d.pb"), v: n(f.pb, (x) => x.toFixed(1)) },
    { k: t("stock.d.dy"), v: n(f.dividend_yield_pct, (x) => `${x.toFixed(1)}%`) },
    { k: t("stock.d.cap"), v: n(f.market_cap_cr, (x) => `₹${x.toLocaleString("en-IN")} Cr`) },
    { k: t("stock.d.sales"), v: n(f.sales_growth_yoy_pct, (x) => pct(x)) },
    { k: t("stock.d.profit"), v: n(f.profit_growth_yoy_pct, (x) => pct(x)) },
    { k: t("stock.fRoe"), v: n(f.roe_pct, (x) => `${x.toFixed(1)}%`) },
    { k: t("stock.d.roce"), v: n(f.roce_pct, (x) => `${x.toFixed(1)}%`) },
    { k: t("stock.fDe"), v: n(f.debt_to_equity, (x) => x.toFixed(2)) },
    { k: t("stock.ownHold"), v: n(f.promoter_pct, (x) => `${x.toFixed(1)}%`) },
    { k: t("stock.ownPledge"), v: n(f.pledge_pct, (x) => `${x.toFixed(1)}%`) },
  ];
  return (
    <>
      <div className="k-scroll">
        <table className="k-table k-raw">
          <thead>
            <tr>
              <th>{t("v3.kn.num")}</th>
              <th className="r">{t("v3.kn.this")}</th>
              <th className="r">{t("v3.kn.sector")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k}>
                <td>{r.k}</td>
                <td className="r num">
                  <b>{r.v}</b>
                </td>
                <td className="r num">{r.sector ?? t("stock.na.sector")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {f.sentences.length ? (
        <ul className="k-ul" data-testid="stock-facts-say">
          {f.sentences.map((s) => (
            <li key={s.key}>{s[lang] || s.en}</li>
          ))}
        </ul>
      ) : null}
      {f.figures.length ? (
        <details>
          <summary>{t("panes.how")}</summary>
          <ul className="k-ul">
            {f.figures.map((g) => (
              <li key={`${g.metric}:${g.period}`}>
                {g.metric}: <span className="num">{g.value}</span> ·{" "}
                {shortDay(g.period) || g.period} · {g.source}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function FactsSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane<FactsResponse>
      bare
      id="stock-facts"
      title={t("stock.facts")}
      route={screenRoutes.stockFacts}
      params={{ symbol }}
      updatedAt={(d) => d.as_of}
      windowHours={24 * 40}
    >
      {(d) =>
        d.facts ? (
          <FactsBody f={d.facts} />
        ) : (
          <p className="pane-state empty" data-testid="stock-facts-empty">
            {t("stock.d.noFacts")}
          </p>
        )
      }
    </Pane>
  );
}

/** The stories that name this stock (the news_feed Job's `news` Part). Absent, title and all, while none does. */
function NewsSec({ symbol }: { symbol: string }) {
  const t = useWords();
  const news = usePaneRead<StockNewsPayload | null>(screenRoutes.stockNews, symbol, orNothing);
  if (!news) return null;
  const newest = news.body.stories[0]?.published_at ?? "";
  return (
    <Sec icon="news" title={t("stock.newsL")}>
      <Pane<StockNewsPayload | null>
        bare
        id="stock-news"
        title={t("stock.newsL")}
        route={screenRoutes.stockNews}
        params={{ symbol }}
        fetcher={orNothing}
        updatedAt={(d) => d?.body.stories[0]?.published_at ?? null}
        windowHours={72}
      >
        {(d) => (
          <>
            <p className="note" data-testid="stock-news-asof">
              {t("stock.d.newsAsOf").replace("{day}", `${shortDay(newest)} ${newest.slice(0, 4)}`)}
            </p>
            <ul className="k-ul k-newslist">
              {d?.body.stories.map((n) => (
                <li key={n.id} className="k-news">
                  <span>
                    <a href={n.link} target="_blank" rel="noreferrer noopener">
                      <b>{plainText(n.title)}</b>
                    </a>
                    <span className="k-note">
                      {" "}
                      {n.source} · {stamp(n.published_at)}
                    </span>
                    {n.stocks
                      .filter((x) => x.symbol === symbol)
                      .map((x) => (
                        <span key={x.symbol} className="k-note k-newsimpact">
                          <br />
                          <ImpactLine x={x} named={false} />
                        </span>
                      ))}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Pane>
    </Sec>
  );
}

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;
const crore = (v: number | null, t: (k: string) => string) =>
  v === null ? t("stock.na.fig") : v.toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** The stock's filed quarters and what its price means against them (the results Job's `results` Part): the plain sentences first,
 * then the quarters newest first. Absent, title and all, while the stock has no filing. */
function ResultsSec({ symbol }: { symbol: string }) {
  const t = useWords();
  const lang = getLang();
  const res = usePaneRead<StockResultsPayload | null>(screenRoutes.stockResults, symbol, orNothing);
  if (!res) return null;
  return (
    <Sec icon="facts" title={t("stock.resultsH")} sub={t("stock.resultsP")}>
      <Pane<StockResultsPayload | null>
        bare
        id="stock-results"
        title={t("stock.resultsH")}
        route={screenRoutes.stockResults}
        params={{ symbol }}
        fetcher={orNothing}
        updatedAt={(d) => (d ? atClose(d.as_of) : null)}
        windowHours={72}
      >
        {(d) => {
          if (!d) return null;
          const r = d.body;
          const latest = r.quarters[0];
          return (
            <>
              {r.sentences.length ? (
                <ul className="k-ul" data-testid="stock-results-say">
                  {r.sentences.map((s) => (
                    <li key={s.key}>{s[lang] || s.en}</li>
                  ))}
                </ul>
              ) : null}
              <div className="k-scroll">
                <table className="k-table k-raw" data-testid="stock-results-table">
                  <thead>
                    <tr>
                      <th>{t("stock.res.quarter")}</th>
                      <th className="r">{t("stock.res.revenue")}</th>
                      <th className="r">{t("stock.res.profit")}</th>
                      <th className="r">{t("stock.res.eps")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.quarters.map((q) => (
                      <tr key={q.period_end}>
                        <td>{dayYear(q.period_end)}</td>
                        <td className="r num">{crore(q.revenue_cr, t)}</td>
                        <td className="r num">{crore(q.profit_cr, t)}</td>
                        <td className="r num">
                          {q.eps === null ? t("stock.na.fig") : q.eps.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="note" data-testid="stock-results-asof">
                {t("stock.d.resAsOf")
                  .replace("{q}", dayYear(latest?.period_end ?? r.as_of))
                  .replace("{f}", dayYear(latest?.filed_on ?? r.as_of))
                  .replace("{p}", dayYear(r.valuation?.price_on ?? r.as_of))}
              </p>
            </>
          );
        }}
      </Pane>
    </Sec>
  );
}

/** What we hold of this stock across every account: shares, the average we paid, what it is worth, the gain. */
export function holdingOf(rows: HoldingsResponse["holdings"], symbol: string) {
  const mine = rows.filter((r) => r.kind === "stock" && r.symbol === symbol && r.quantity > 0);
  const qty = mine.reduce((a, r) => a + r.quantity, 0);
  if (!qty) return null;
  const cost = mine.reduce((a, r) => a + r.quantity * r.avg_price, 0);
  return { qty, avg: cost / qty, cost, sources: [...new Set(mine.map((r) => r.source))] };
}

function HoldingBody({ symbol, rows }: { symbol: string; rows: HoldingsResponse["holdings"] }) {
  const t = useWords();
  const head = usePaneRead<StockHeadPayload | null>(
    screenRoutes.stockHead,
    symbol,
    orNothing,
  )?.body;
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

function HoldingSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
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
  );
}

function SimilarList({ symbols }: { symbols: string[] }) {
  const t = useWords();
  return (
    <Pane<StockInfoResponse>
      bare
      id="stock-similar-list"
      title={t("v3.similar")}
      path={`${routePath(screenRoutes.stockInfo)}?symbols=${encodeURIComponent(symbols.join(","))}`}
      route={screenRoutes.stockInfo}
      updatedAt={(d) =>
        d.stocks.find((x) => x.price_on)?.price_on?.concat("T15:30:00+05:30") ?? null
      }
      windowHours={96}
    >
      {(d) =>
        d.stocks.length === 0 ? (
          <p className="pane-state empty" data-testid="stock-similar-list-empty">
            {t("stock.d.noPeerInfo")}
          </p>
        ) : (
          <ul className="sk-similar k-ul" data-testid="stock-similar">
            {d.stocks.map((x) => {
              const day = dayMove(x.price, x.prev_close);
              return (
                <li key={x.symbol}>
                  <StockLink symbol={x.symbol}>
                    <b>{x.name ?? x.symbol}</b> <span className="note">{x.symbol}</span>
                  </StockLink>
                  {x.price === null ? (
                    <span className="note"> {t("v3.noPrice")}</span>
                  ) : (
                    <span className="num">
                      {" "}
                      {money(x.price)}
                      {day === null ? null : (
                        <span className={day >= 0 ? "up" : "dn"}> {pct(day)}</span>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )
      }
    </Pane>
  );
}

/** Companies of the same kind: the symbols come with the facts, their names and prices from the stock list. */
function SimilarSec({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane<FactsResponse>
      bare
      id="stock-similar"
      title={t("v3.similar")}
      route={screenRoutes.stockFacts}
      params={{ symbol }}
      updatedAt={(d) => d.as_of}
      windowHours={24 * 40}
    >
      {(d) =>
        d.facts ? (
          d.facts.similar.length === 0 ? (
            <p className="pane-state empty" data-testid="stock-similar-empty">
              {t("stock.d.noSimilarSector")}
            </p>
          ) : (
            <SimilarList symbols={d.facts.similar} />
          )
        ) : (
          <p className="pane-state empty" data-testid="stock-similar-empty">
            {t("stock.d.noSimilar")}
          </p>
        )
      }
    </Pane>
  );
}

export function StockDetail({ symbol }: { symbol: string }) {
  const t = useWords();
  const sym = symbol.toUpperCase();
  return (
    <article className="sk" data-testid="stock-detail">
      <Bannered screen="stock" section="head" quiet>
        <div className="sk-top">
          <Head symbol={sym} />
        </div>
      </Bannered>
      <Bannered screen="stock" section="chart" quiet>
        <Sec icon="chart" title={t("stock.chartH")} sub={t("stock.chartP")}>
          <ChartSec symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="call" quiet>
        <Sec icon="call" title={t("stock.ourView")}>
          <CallSec symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="analyse" quiet>
        <Sec icon="call" title={t("v3.analyseH")}>
          <Analyse symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="changed" quiet>
        <Sec icon="call" title={t("stock.changedH")}>
          <ChangedSec symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="holding" quiet>
        <Sec icon="hold" title={t("stock.yourHold")}>
          <HoldingSec symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="results" quiet>
        <ResultsSec symbol={sym} />
      </Bannered>
      <Bannered screen="stock" section="facts" quiet>
        <Sec icon="facts" title={t("stock.facts")} sub={t("stock.compare")}>
          <FactsSec symbol={sym} />
        </Sec>
      </Bannered>
      <Bannered screen="stock" section="news" quiet>
        <NewsSec symbol={sym} />
      </Bannered>
      <Bannered screen="stock" section="similar" quiet>
        <Sec icon="peers" title={t("v3.similar")}>
          <SimilarSec symbol={sym} />
        </Sec>
      </Bannered>
    </article>
  );
}

// The price chart with the call's levels and our own buys and sells.
import {
  type CallLine,
  pickCall,
  routePath,
  type StockChart as StockChartBody,
  screenRoutes,
  type TradesResponse,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  type ChartExtras,
  type ChartLevels,
  type ChartTrade,
  StockChart,
} from "../../charts/StockChart";
import { callFromViews, type Ohlc, withLatestClose } from "../../charts/series";
import { money, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fetchPane } from "../../panekit/fetchPane";
import { fill } from "../../panekit/freshness";
import { usePrices } from "../../panekit/overlay";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { type YearView, yearView } from "./figures";
import { atClose, Section } from "./Section";

export function barsOfChart(c: Omit<StockChartBody, "as_of">): Ohlc[] {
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

/** An owner-data read (trades) through the same cache key the <Pane> uses, so a second reader costs no second request. */
function useOwnerRead<T>(route: (typeof screenRoutes)[keyof typeof screenRoutes]) {
  const qc = useQueryClient();
  const path = routePath(route);
  return useQuery({
    queryKey: ["pane", path],
    queryFn: async () => {
      const got = await fetchPane<T>(path, qc.getQueryData(["pane", path]));
      return { ...got, data: route.response.parse(got.data) as T };
    },
    retry: false,
  }).data?.data;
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

/** The columns the shard carries besides the candles, as the chart takes them (aligned to its bars). */
export function extrasOfChart(c: Omit<StockChartBody, "as_of">): ChartExtras {
  return { ma50: c.ma50, ma200: c.ma200, nf: c.nf, sx: c.sx };
}

/** The one plain sentence under the chart: the year's move and where the price is against the year's high. */
export function chartSentence(v: YearView, t: (key: string) => string): string {
  const up = v.change >= 0;
  const head = fill(t(`stock.cs.${up ? "up" : "down"}.${v.since ? "since" : "year"}`), {
    n: Math.abs(v.change).toFixed(0),
    day: v.since ? shortDay(v.since) : "",
  });
  return v.belowHigh < 1
    ? fill(t("stock.cs.atHigh"), { head })
    : fill(t("stock.cs.below"), {
        head,
        g: v.belowHigh.toFixed(0),
        high: money(v.high),
        day: shortDay(v.highOn),
      });
}

function ChartBody({
  symbol,
  screenBars,
  extras,
  calls,
  levels,
}: {
  symbol: string;
  screenBars: Ohlc[];
  extras: ChartExtras;
  calls: CallLine[];
  levels: ChartLevels | null;
}) {
  const tr = useOwnerRead<TradesResponse>(screenRoutes.stockTrades);
  const prices = usePrices();
  const latest = prices?.prices[symbol];
  const bars = useMemo(
    () => (prices && latest ? withLatestClose(screenBars, prices.as_of, latest.close) : screenBars),
    [screenBars, prices, latest],
  );
  const last = bars[bars.length - 1];
  const day = pickCall(calls)?.made_on ?? null;
  const call =
    last && day
      ? callFromViews(
          calls.filter((c) => c.made_on === day),
          last.close,
        )
      : null;
  const trades = useMemo(() => (tr ? chartTradesOf(tr.trades, symbol) : []), [tr, symbol]);
  const t = useWords();
  const year = useMemo(() => yearView(bars), [bars]);
  const up = levels?.up ?? null;
  const down = levels?.down ?? null;
  const has = levels !== null;
  const steady = useMemo(() => (has ? { up, down } : null), [has, up, down]);
  const { ma50, ma200, nf, sx } = extras;
  const columns = useMemo(() => ({ ma50, ma200, nf, sx }), [ma50, ma200, nf, sx]);
  return (
    <>
      <StockChart bars={bars} call={call} trades={trades} extras={columns} levels={steady} />
      {year ? (
        <p className="note" data-testid="stock-chart-say">
          {chartSentence(year, t)}
        </p>
      ) : null}
    </>
  );
}

export function ChartSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="chart" quiet>
      <Sec icon="chart" title={t("stock.chartH")} sub={t("stock.chartP")}>
        <Section
          bare
          id="stock-chart"
          title={t("stock.chartH")}
          symbol={symbol}
          updatedAt={(e) => (e?.chart ? atClose(e.chart.as_of) : null)}
          windowHours={72}
        >
          {(e) =>
            !e?.chart || e.chart.c.length === 0 ? (
              <div className="pane-state empty" data-testid="stock-chart-none">
                <p>{t("stock.skNoChart")}</p>
                <p className="note">{t("stock.d.noChartP")}</p>
              </div>
            ) : (
              <ChartBody
                symbol={symbol}
                screenBars={barsOfChart(e.chart)}
                extras={extrasOfChart(e.chart)}
                calls={e.calls}
                levels={e.call ? { up: e.call.up_at, down: e.call.down_at } : null}
              />
            )
          }
        </Section>
      </Sec>
    </Bannered>
  );
}

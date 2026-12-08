// The stock chart: price line with fill, volume, 50- and 200-day
// averages, levels, forecast bands, our buys and sells. Drag moves it; Ctrl or Cmd + scroll zooms; plain scroll never does.
import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  createChart,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type MouseEventParams,
  type Time,
} from "lightweight-charts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shortDay } from "../format";
import { useWords } from "../words";
import { bandPrimitive } from "./bandPrimitive";
import {
  addDays,
  bandsOf,
  type Call,
  type ChartTrade,
  HORIZON_DAYS,
  holdsAYear,
  monthLabel,
  type Ohlc,
  RANGES,
  type RangeId,
  rangeStart,
  rebased,
  rollingRange,
  tradeDays,
  viewRange,
  wheelZoom,
} from "./series";

export type Layer = "vol" | "avg" | "range52" | "nifty" | "sector" | "band" | "levels" | "trades";
const SWATCH: Record<Layer, [string, string][]> = {
  vol: [["bx", "var(--c3)"]],
  avg: [
    ["ln", "var(--warn)"],
    ["ln dash", "var(--text-2)"],
  ],
  range52: [
    ["ln dash", "var(--gain)"],
    ["ln dash", "var(--loss)"],
  ],
  nifty: [["ln", "var(--text-2)"]],
  sector: [["ln dash", "var(--primary)"]],
  band: [["bx", "color-mix(in srgb, var(--primary) 30%, transparent)"]],
  levels: [["ln dash", "var(--loss)"]],
  trades: [
    ["dot", "var(--gain)"],
    ["dot", "var(--loss)"],
  ],
};
export const LAYERS: Layer[] = [
  "vol",
  "avg",
  "range52",
  "nifty",
  "sector",
  "band",
  "levels",
  "trades",
];
/** What the stock's shard gave the chart besides the candles, each aligned to the bars (null where it has no value). */
export type ChartExtras = {
  ma50?: (number | null)[];
  ma200?: (number | null)[];
  nf?: (number | null)[];
  sx?: (number | null)[];
};
/** The prices at which our view would move up or down a step (the call's `up_at`, `down_at`). */
export type ChartLevels = { up: number | null; down: number | null };
/** The layers that have something to draw for this stock, in menu order: a layer with no data is not offered. */
export function layersAvailable(
  extras: ChartExtras,
  call: Call | null,
  levels: ChartLevels | null,
  trades: number,
  bars: Ohlc[],
): Layer[] {
  const has = (a?: (number | null)[]) => !!a?.some((v) => v !== null);
  const on: Record<Layer, boolean> = {
    vol: bars.length > 0,
    avg: has(extras.ma50) || has(extras.ma200),
    range52: holdsAYear(bars), // a stock listed under a year ago has no 52-week range to draw
    nifty: has(extras.nf),
    sector: has(extras.sx),
    band: call !== null,
    levels: !!levels && (levels.up !== null || levels.down !== null),
    trades: trades > 0,
  };
  return LAYERS.filter((k) => on[k]);
}
export type { ChartTrade };
const NO_EXTRAS: ChartExtras = {};
/** What a stock opens with (RULES 21): the price and our forecast; the averages and the volume are one tap away in the layers menu. */
export const DEFAULT_LAYERS: Record<Layer, boolean> = {
  vol: false,
  avg: false,
  range52: false,
  nifty: false,
  sector: false,
  band: true,
  levels: true,
  trades: true,
};
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? ({ ...d, ...JSON.parse(v) } as T) : d;
  } catch {
    return d;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
}

export function StockChart(props: {
  bars: Ohlc[];
  call: Call | null;
  trades: ChartTrade[];
  extras?: ChartExtras;
  levels?: ChartLevels | null;
  extra?: React.ReactNode;
  /** The heading that sits on the left of the range buttons. */
  title?: string;
}) {
  const { bars, call, trades, extra, title } = props;
  const extras = props.extras ?? NO_EXTRAS;
  const levels = props.levels ?? null;
  const offered = layersAvailable(extras, call, levels, trades.length, bars);
  const words = useWords();
  const wordsRef = useRef(words);
  wordsRef.current = words;
  // A stable translate function: the chart is built once per data change, not on every render.
  const t = useCallback((k: string) => wordsRef.current(k), []);
  const langKey = words("stock.up");
  const host = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  // Every stock opens on one year, whatever the last one was left on.
  const [range, setRange] = useState<RangeId | null>("1Y");
  const [menu, setMenu] = useState(false);
  const [full, setFull] = useState(false);
  const lastIdx = useRef(0);
  const aheadBars = useRef(HORIZON_DAYS);
  const [layers, setLayers] = useState<Record<Layer, boolean>>(() =>
    load("sk-layers-n2", DEFAULT_LAYERS),
  );
  const [theme, setTheme] = useState(0);
  const [readout, setReadout] = useState("");
  const lyr = useRef<HTMLSpanElement>(null);
  const [placed, setPlaced] = useState<Record<string, { x: number; y: number }>>({});
  const [tip, setTip] = useState<{ time: string; pinned: boolean } | null>(null);
  const tradeDay = useMemo(
    () =>
      tradeDays(
        trades,
        bars.map((b) => b.time),
      ),
    [trades, bars],
  );
  const apiRef = useRef<{
    apply: (l: Record<Layer, boolean>) => void;
    setRange: (r: RangeId | null) => void;
  } | null>(null);

  useEffect(() => {
    const mo = new MutationObserver(() => setTheme((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: theme re-colours; layers and range are applied through apiRef
  useEffect(() => {
    const el = host.current;
    const lastBar = bars[bars.length - 1];
    if (!el || !lastBar) return;
    const c = {
      surface: css("--surface"),
      text: css("--text"),
      text2: css("--text-2"),
      line: css("--line-2"),
      primary: css("--primary"),
      avg2: css("--warn"),
      avg10: css("--text-2"),
      gain: css("--gain"),
      loss: css("--loss"),
    };
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: c.surface },
        textColor: c.text2,
        fontFamily: css("--font"),
        fontSize: 13,
        attributionLogo: false,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: c.line } },
      rightPriceScale: { visible: false },
      leftPriceScale: {
        visible: true,
        borderVisible: false,
        scaleMargins: { top: 0.06, bottom: 0.22 },
      },
      timeScale: {
        borderVisible: false,
        rightOffset: 1,
        minBarSpacing: 0.02,
        timeVisible: false,
        tickMarkFormatter: (time: Time) => monthLabel(String(time)),
      },
      crosshair: { mode: CrosshairMode.Normal },
      handleScale: {
        mouseWheel: false,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: false,
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      localization: {
        priceFormatter: (p: number) => p.toLocaleString("en-IN", { maximumFractionDigits: 0 }),
      },
    });
    chartRef.current = chart;
    const none = {
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    };
    const price = chart.addSeries(AreaSeries, {
      priceScaleId: "left",
      lineColor: c.primary,
      lineWidth: 2,
      topColor: `${c.primary}33`,
      bottomColor: `${c.primary}00`,
      priceLineVisible: false,
      lastValueVisible: true,
    });
    const vol = chart.addSeries(HistogramSeries, {
      priceScaleId: "vol",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const a2 = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      lineWidth: 2,
      color: c.avg2,
      ...none,
    });
    const a10 = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      color: c.avg10,
      ...none,
    });
    const thin = { lineWidth: 1, ...none } as const;
    const hi52 = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      color: c.gain,
      lineStyle: LineStyle.Dashed,
      ...thin,
    });
    const lo52 = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      color: c.loss,
      lineStyle: LineStyle.Dashed,
      ...thin,
    });
    const vsNifty = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      lineWidth: 2,
      color: c.avg10,
      ...none,
    });
    const vsSector = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      color: c.primary,
      ...none,
    });
    vol.setData(
      bars.map((b) => ({
        time: b.time,
        value: b.volume,
        color: b.close >= b.open ? `${c.gain}73` : `${c.loss}73`,
      })) as never,
    );
    const along = (a?: (number | null)[]) =>
      bars.flatMap((b, i) => {
        const v = a?.[i];
        return v === null || v === undefined ? [] : [{ time: b.time, value: v }];
      });
    a2.setData(along(extras.ma50) as never);
    a10.setData(along(extras.ma200) as never);
    const yearRange = rollingRange(bars);
    hi52.setData(yearRange.hi as never);
    lo52.setData(yearRange.lo as never);
    const bands = bandsOf(call, lastBar.time, lastBar.close);
    aheadBars.current = bands ? bands.points.length - 1 : HORIZON_DAYS;
    price.setData([
      ...bars.map((b) => ({ time: b.time, value: b.close })),
      ...(bands ? bands.points.slice(1).map((p) => ({ time: p.time })) : []),
    ] as never);
    const state = bands
      ? {
          points: bands.points,
          nodes: bands.nodes,
          show: true,
          c: {
            band80: `color-mix(in srgb, ${c.primary} 13%, transparent)`,
            band50: `color-mix(in srgb, ${c.primary} 30%, transparent)`,
            primary: c.primary,
            text2: c.text2,
          },
        }
      : null;
    const prim = bandPrimitive(() => state);
    price.attachPrimitive(prim);
    const dates = bars.map((b) => b.time);
    let showDots = layers.trades;
    const closes = new Map(bars.map((b) => [b.time, b.close]));
    // Where each trade day's dot sits: on the price line at that day, from the chart's own scales.
    const place = () => {
      const next: Record<string, { x: number; y: number }> = {};
      const left = chart.priceScale("left").width();
      const right = el.clientWidth;
      for (const d of showDots ? tradeDay : []) {
        const at = chart.timeScale().timeToCoordinate(d.time as Time);
        const y = price.priceToCoordinate(closes.get(d.time) ?? 0);
        if (at === null || y === null) continue;
        const x = at + left; // the time scale starts to the right of the price axis
        if (x < left || (right > 0 && x > right)) continue;
        next[d.time] = { x, y };
      }
      setPlaced(next);
      el.dataset.markers = String(Object.keys(next).length);
    };
    // The price scale fits itself to a new range a moment after the range changes, so the dots are placed now and again next frame.
    let frame = 0;
    const settle = () => {
      place();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    let lines: ReturnType<ISeriesApi<"Area">["createPriceLine"]>[] = [];

    const apply = (L: Record<Layer, boolean>) => {
      vol.applyOptions({ visible: L.vol });
      a2.applyOptions({ visible: L.avg });
      a10.applyOptions({ visible: L.avg });
      hi52.applyOptions({ visible: L.range52 });
      lo52.applyOptions({ visible: L.range52 });
      vsNifty.applyOptions({ visible: L.nifty });
      vsSector.applyOptions({ visible: L.sector });
      if (state) state.show = L.band;
      prim.redraw();
      for (const l of lines) price.removePriceLine(l);
      lines = [];
      if (L.levels && levels?.up != null) {
        lines.push(
          price.createPriceLine({
            price: levels.up,
            color: c.gain,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: t("stock.up"),
          }),
        );
      }
      if (L.levels && levels?.down != null) {
        lines.push(
          price.createPriceLine({
            price: levels.down,
            color: c.loss,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: t("stock.down"),
          }),
        );
      }
      showDots = L.trades;
      settle();
      // what a whole-app check reads: the layers on (the dots drawn are `data-markers`, set when they are placed)
      if (host.current) host.current.dataset.layers = LAYERS.filter((k) => L[k]).join(" ");
    };
    const setR = (r: RangeId | null) => {
      if (!r) return;
      const li = dates.length - 1;
      const from = Math.max(0, dates.indexOf(rangeStart(r, dates)));
      // an index line starts on the price at the first day shown, so it reads as "this stock, had it moved with the index"
      vsNifty.setData(rebased(bars, extras.nf ?? [], from) as never);
      vsSector.setData(rebased(bars, extras.sx ?? [], from) as never);
      showWithForecast(chart, li, from, aheadBars.current);
      if (host.current) {
        // what a whole-app check reads: the oldest day held and the first day the range shows
        host.current.dataset.first = dates[0] ?? "";
        host.current.dataset.from = dates[from] ?? "";
      }
    };
    lastIdx.current = dates.length - 1;
    apiRef.current = { apply, setRange: setR };
    apply(layers);
    setR(range);

    chart.subscribeCrosshairMove((p: MouseEventParams<Time>) => {
      const tm = p.time ? String(p.time) : null;
      const b = tm ? bars.find((x) => x.time === tm) : undefined;
      if (b) {
        setReadout(
          `${b.time}  ${t("stock.open")} ${inr(b.open)} · ${t("stock.high")} ${inr(b.high)} · ${t("stock.low")} ${inr(b.low)} · ${t("stock.close")} ${inr(b.close)}`,
        );
      } else if (tm && bands) {
        const f = bands.points.find((x) => x.time === tm);
        setReadout(
          f
            ? `${tm}  ${t("stock.ahead")}: ${t("stock.likely")} ${inr(f.mid)} · ${t("stock.range50")} ${inr(f.lo50)}–${inr(f.hi50)} · ${t("stock.range80")} ${inr(f.lo80)}–${inr(f.hi80)}`
            : "",
        );
      } else setReadout("");
    });
    const onWheel = (e: WheelEvent) => {
      const f = wheelZoom(e);
      if (f === null) return; // plain scroll: the page scrolls, the chart stays
      e.preventDefault();
      zoom(chart, f, dates.length - 1, aheadBars.current);
      setRange(null);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    chart.timeScale().subscribeVisibleLogicalRangeChange(settle);
    const resized = new ResizeObserver(settle);
    resized.observe(el);
    return () => {
      el.removeEventListener("wheel", onWheel);
      resized.disconnect();
      cancelAnimationFrame(frame);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(settle);
      chart.remove();
      chartRef.current = null;
      apiRef.current = null;
    };
  }, [bars, call, tradeDay, extras, levels, theme, t, langKey]);

  useEffect(() => {
    apiRef.current?.apply(layers);
    save("sk-layers-n2", layers);
  }, [layers]);
  useEffect(() => {
    if (range) apiRef.current?.setRange(range);
  }, [range]);

  // The layers menu and an open trade tooltip close on a press outside them and on Esc.
  useEffect(() => {
    if (!menu && !tip) return;
    const out = (e: PointerEvent) => {
      const at = e.target as Element;
      if (menu && !lyr.current?.contains(at)) setMenu(false);
      if (tip && !at.closest?.(".sk-dot, .sk-tip")) setTip(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // this Esc closes the menu or the tooltip only, not the stock pane the page closes on Esc
      setMenu(false);
      setTip(null);
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [menu, tip]);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [full]);

  const step = useCallback((f: number) => {
    if (chartRef.current) zoom(chartRef.current, f, lastIdx.current, aheadBars.current);
    setRange(null);
  }, []);
  const last = bars[bars.length - 1];
  const tipDay = tip ? tradeDay.find((d) => d.time === tip.time) : undefined;
  const tipAt = tip ? placed[tip.time] : undefined;
  const closeOf = (time: string) => bars.find((b) => b.time === time)?.close ?? 0;
  return (
    <div className="sk-chart" data-full={full ? "on" : "off"}>
      <div className="sk-tools">
        {title ? <h3 className="sk-ct">{title}</h3> : null}
        <fieldset className="sk-seg" aria-label={t("stock.chart")}>
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              className="sk-sg"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {r}
            </button>
          ))}
        </fieldset>
        <span className="sk-zm">
          <button
            type="button"
            className="sk-ib"
            aria-label={t("stock.zoomIn")}
            onClick={() => step(0.7)}
          >
            +
          </button>
          <button
            type="button"
            className="sk-ib"
            aria-label={t("stock.zoomOut")}
            onClick={() => step(1.4)}
          >
            −
          </button>
        </span>
        <span className="sk-tr">
          <span className="sk-lyr" ref={lyr}>
            <button
              type="button"
              className="sk-ib"
              aria-label={t("stock.layers")}
              title={t("stock.layers")}
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <path
                  d="M12 3 2 8l10 5 10-5-10-5Zm0 12L4.6 11.3 2 12.6l10 5 10-5-2.6-1.3L12 15Z"
                  fill="currentColor"
                />
              </svg>
            </button>
            {menu && (
              <div className="sk-menu">
                {offered.map((k) => (
                  <label key={k} className="sk-mi">
                    <input
                      type="checkbox"
                      checked={layers[k]}
                      onChange={(e) => setLayers((l) => ({ ...l, [k]: e.target.checked }))}
                    />
                    <span>{t(`stock.layer.${k}`)}</span>
                  </label>
                ))}
              </div>
            )}
          </span>
          <button
            type="button"
            className="sk-ib"
            aria-label={full ? t("stock.fullOff") : t("stock.fullOn")}
            title={full ? t("stock.fullOff") : t("stock.fullOn")}
            aria-pressed={full}
            data-testid="chart-full"
            onClick={() => setFull((f) => !f)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d={
                  full
                    ? "M9 3H7v4H3v2h6V3Zm6 0v6h6V7h-4V3h-2ZM3 15v2h4v4h2v-6H3Zm12 0v6h2v-4h4v-2h-6Z"
                    : "M3 3v6h2V5h4V3H3Zm12 0v2h4v4h2V3h-6ZM5 15H3v6h6v-2H5v-4Zm14 0v4h-4v2h6v-6h-2Z"
                }
                fill="currentColor"
              />
            </svg>
          </button>
          {extra}
        </span>
      </div>
      <div className="sk-cvw">
        <div className="sk-cv" ref={host} data-testid="chart" />
        <div className="sk-readout" aria-live="off">
          {readout}
        </div>
        {tradeDay.map((d) => {
          const at = placed[d.time];
          return at ? (
            <button
              key={d.time}
              type="button"
              className="sk-dot"
              data-testid="trade-dot"
              data-kind={d.kind}
              aria-label={`${shortDay(d.time)}: ${d.trades.length}`}
              style={{ left: `${at.x}px`, top: `${at.y}px` }}
              onMouseEnter={() => setTip((o) => (o?.pinned ? o : { time: d.time, pinned: false }))}
              onMouseLeave={() => setTip((o) => (o?.pinned ? o : null))}
              onClick={() =>
                setTip((o) =>
                  o?.pinned && o.time === d.time ? null : { time: d.time, pinned: true },
                )
              }
            >
              <i />
            </button>
          ) : null;
        })}
        {tipDay && tipAt ? (
          <div
            role="tooltip"
            className="sk-tip"
            data-below={tipAt.y < 150 ? "on" : "off"}
            style={{ "--x": `${tipAt.x}px`, top: `${tipAt.y}px` } as React.CSSProperties}
          >
            <ul>
              {tipDay.trades.map((x, i) => {
                const price = x.price ?? closeOf(tipDay.time);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a day's trades have no id on the chart and never reorder
                  <li key={i} className={x.kind === "buy" ? "up" : "dn"}>
                    {`${shortDay(x.date)} ${x.date.slice(0, 4)} · ${x.kind === "buy" ? t("stock.bought") : t("stock.sold")} ${x.qty} × ${inr(price)} = ${inr(x.qty * price)}`}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="sk-legend">
        <span>
          <i className="ln" style={{ borderColor: "var(--primary)" }} />
          {t("stock.price")}
        </span>
        {offered
          .filter((k) => layers[k])
          .map((k) => (
            <span key={k}>
              {SWATCH[k].map(([cls, color]) => (
                <i
                  key={color}
                  className={cls}
                  style={{ borderColor: color, background: cls.includes("ln") ? undefined : color }}
                />
              ))}
              {t(`stock.layer.${k}`)}
            </span>
          ))}
      </div>
      <p className="note">
        {t("stock.hint")} · Lightweight Charts™ · TradingView
        {last ? "" : ""}
      </p>
    </div>
  );
}

/** The forecast takes the right fifth on a year, shrinks when zoomed out and is cut at the fifth when zoomed in (`viewRange`). */
function showWithForecast(chart: IChartApi, last: number, from: number, ahead: number) {
  chart.timeScale().setVisibleLogicalRange(viewRange(last, from, ahead));
}
function zoom(chart: IChartApi, k: number, last: number, ahead: number) {
  const r = chart.timeScale().getVisibleLogicalRange();
  if (!r) return;
  const hist = (last - r.from) * k;
  if (hist < 4) return;
  showWithForecast(chart, last, Math.max(0, last - hist), ahead); // zooming out past the first day stops at the whole life
}
export { addDays };

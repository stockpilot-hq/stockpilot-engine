// The stock pane's numbers grid (N2): three blocks of rows that have data, and one muted line per block naming the figures this stock has
// none of yet. One pure function from a stock's entry to the blocks; the component only draws them. Only figures a Job collects are listed:
// a figure is a row when its source gave it for this stock, else its label joins the block's line, so a row is never drawn blank.
import type { StockEntry } from "@stockpilot/contract";
import { type T, v } from "../../words";
import { isCompany } from "./company";
import { rangePosition } from "./figures";

/** A mark against the usual range: the shaded `zone` is "usual"; the mark sits at `value`. All in the row's own units. */
export type Bar = { min: number; max: number; value: number; zone: [number, number] | null };
export type Row = {
  key: RowKey;
  label: string;
  value: string;
  /** The plain-words meaning, shown under the grid on hover or focus. */
  mean: string;
  bar: Bar | null;
};
export type Block = {
  id: "valuation" | "growth" | "trading";
  title: string;
  rows: Row[];
  /** Labels of the figures this block has no data for. */
  missing: string[];
};

/** At most this many rows a block shows. */
const MAX_ROWS = 8;
/** A volume ratio needs this many earlier days to mean anything. */
const MIN_VOLUME_DAYS = 10;

/** The rows a numbers block can hold: each has its label (`stock.g.<key>`) and its plain-words meaning (`stock.g.m.<key>`). */
type RowKey =
  | "range"
  | "vol"
  | "deliv"
  | "rank"
  | "flags"
  | "sector"
  | "promo"
  | "insid"
  | "cap"
  | "pe"
  | "peInd"
  | "eps"
  | "pb"
  | "bv"
  | "dy"
  | "salesQ"
  | "profitQ"
  | "pm"
  | "om"
  | "de";

/** Shares today against the mean of the 20 days before: null with too few days or no volume. */
export function volumeRatio(volumes: (number | null)[]): number | null {
  const today = volumes[volumes.length - 1];
  const before = volumes.slice(-21, -1).filter((v): v is number => v !== null && v > 0);
  if (today == null || before.length < MIN_VOLUME_DAYS) return null;
  const avg = before.reduce((a, b) => a + b, 0) / before.length;
  return avg > 0 ? today / avg : null;
}

type Spec = { key: RowKey; label: string; row: Row | null };

/** The rows of one block: those with data, then the labels of the rest. `spec.row` is null when the source has nothing. */
function block(id: Block["id"], title: string, specs: Spec[]): Block {
  const rows = specs.flatMap((s) => (s.row ? [s.row] : []));
  return {
    id,
    title,
    rows: rows.slice(0, MAX_ROWS),
    missing: specs.filter((s) => !s.row).map((s) => s.label),
  };
}

/** The three blocks of a stock, from its entry and the price now (the live overlay's, when there is one). */
export function numberBlocks(e: StockEntry | undefined, price: number | null, t: T): Block[] {
  const n = e?.numbers;
  const val = e?.valuation;
  const res = e?.results;
  const q = res?.quarters[0];
  const f = e?.facts;
  const p = e?.promoters;
  const asOf = (day: string | undefined, stale = false) =>
    day
      ? ` ${t(stale ? "stock.n.older" : "stock.n.asOf", { day: v.day(day, { year: true }) })}.`
      : "";
  const label = (k: RowKey) => t(`stock.g.${k}`);
  const money = (x: number) => t("fig.money", { v: v.money(x) });
  const pct = (x: number | null | undefined, dp = 1) =>
    x == null ? null : t("fig.pct", { v: v.pct(x, dp) });
  const times = (x: number | null | undefined, dp = 1) =>
    x == null ? null : t("stock.g.timesV", { n: v.num(x, dp) });
  const spec = (
    key: RowKey,
    value: string | null,
    o: { bar?: Bar | null; on?: string; stale?: boolean } = {},
  ): Spec => ({
    key,
    label: label(key),
    row:
      value === null
        ? null
        : {
            key,
            label: label(key),
            value,
            mean: t(`stock.g.m.${key}`) + asOf(o.on, o.stale),
            bar: o.bar ?? null,
          },
  });

  const pe = val?.pe ?? res?.valuation?.pe ?? null;
  const peDay = val?.as_of ?? res?.valuation?.price_on;
  const medians = [val?.own?.median, val?.sector?.median].filter((x): x is number => x != null);
  const peBar: Bar | null =
    pe === null
      ? null
      : {
          min: 0,
          max: Math.max(40, pe * 1.2, ...medians.map((m) => m * 1.5)),
          value: pe,
          zone: medians.length ? [Math.min(...medians) * 0.85, Math.max(...medians) * 1.15] : null,
        };
  const growth = (x: number | null | undefined): string | null =>
    x == null ? null : t("fig.signedPct", { v: v.signedPct(x, 0) });
  const gbar = (x: number | null | undefined): Bar | null =>
    x == null ? null : { min: -30, max: 30, value: Math.max(-30, Math.min(30, x)), zone: [0, 10] };
  const vol = e?.chart ? volumeRatio(e.chart.v) : null;
  const delivery = e?.head?.delivery_pct ?? null;
  const own = (x: number | null | undefined): Bar | null =>
    x == null ? null : { min: 0, max: 100, value: x, zone: [40, 75] };
  const latest = p?.quarters[p.quarters.length - 1];
  /** The day a figure from the filings stands for (the Job dates it by the filing, apart from the price-day figures). */
  const filing = { on: n?.filings_as_of ?? undefined, stale: n?.stale };

  const trading = block("trading", t("stock.g.trading"), [
    spec(
      "range",
      n?.week52
        ? t("stock.g.rangeV", { low: v.num(n.week52.low), high: v.num(n.week52.high) })
        : null,
      {
        bar:
          n?.week52 && price !== null
            ? { min: n.week52.low, max: n.week52.high, value: price, zone: null }
            : null,
        on: n?.as_of,
        stale: n?.stale,
      },
    ),
    spec("vol", vol === null ? null : times(vol), {
      bar: vol === null ? null : { min: 0, max: 3, value: Math.min(vol, 3), zone: [0.8, 1.2] },
      on: e?.chart?.as_of,
    }),
    spec("deliv", pct(delivery, 0), {
      bar: delivery === null ? null : { min: 0, max: 100, value: delivery, zone: [35, 60] },
      on: e?.head?.as_of,
    }),
    spec(
      "rank",
      e?.rank ? t("stock.g.rankV", { n: v.count(e.rank.rank), of: v.count(e.rank.of) }) : null,
      { on: e?.rank?.as_of },
    ),
    spec(
      "flags",
      e?.rank?.flags.length ? e.rank.flags.map((x) => t(`stock.flag.${x}`)).join(", ") : null,
      {
        on: e?.rank?.as_of,
      },
    ),
    ...(isCompany(e)
      ? [
          spec("sector", f?.sector ?? null, { on: f?.as_of, stale: f?.stale }),
          spec("promo", latest ? pct(latest.promoter_pct) : null, {
            bar: own(latest?.promoter_pct),
            on: p?.as_of,
          }),
          spec("insid", pct(f?.insiders_pct, 0), {
            bar: own(f?.insiders_pct),
            on: f?.as_of,
            stale: f?.stale,
          }),
        ]
      : []),
  ]);
  // An ETF is not a company: only what its price does is shown, never empty valuation and growth blocks.
  if (!isCompany(e)) return [trading];

  return [
    block("valuation", t("stock.g.valuation"), [
      spec(
        "cap",
        n?.market_cap_cr == null ? null : t("stock.n.capV", { v: v.num(n.market_cap_cr) }),
        { on: n?.as_of, stale: n?.stale },
      ),
      spec("pe", times(pe, 0), { bar: peBar, on: peDay }),
      spec("peInd", times(val?.sector?.median, 0), { on: val?.as_of }),
      spec("eps", res?.valuation ? money(res.valuation.eps_ttm) : null, {
        on: res?.valuation?.price_on,
      }),
      spec("pb", times(n?.pb), { on: n?.as_of, stale: n?.stale }),
      spec("bv", n?.book_value == null ? null : money(n.book_value), filing),
      spec("dy", pct(n?.dividend_yield_pct), { on: n?.as_of, stale: n?.stale }),
    ]),
    block("growth", t("stock.g.growth"), [
      spec("salesQ", growth(q?.revenue_yoy), { bar: gbar(q?.revenue_yoy), on: q?.filed_on }),
      spec("profitQ", growth(q?.profit_yoy), { bar: gbar(q?.profit_yoy), on: q?.filed_on }),
      spec("pm", pct(n?.profit_margin_pct), filing),
      spec("om", pct(n?.operating_margin_pct), filing),
      spec(
        "de",
        n?.debt_to_equity == null ? null : t("fig.num", { v: v.num(n.debt_to_equity, 2) }),
        filing,
      ),
    ]),
    trading,
  ];
}

/** The mark's place on its bar, in percent. */
export const markAt = (b: Bar) => rangePosition(b.min, b.max, b.value);
/** The shaded zone as a left offset and width, in percent. */
export function zoneOf(b: Bar): { left: number; width: number } | null {
  if (!b.zone) return null;
  const a = rangePosition(b.min, b.max, b.zone[0]);
  const z = rangePosition(b.min, b.max, b.zone[1]);
  return { left: a, width: Math.max(0, z - a) };
}

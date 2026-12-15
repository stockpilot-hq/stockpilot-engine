// Live price: which price a stock shows, and is it live. One decision for every screen (the stock head, numbers and chart, the list rows and
// News cards), so one stock reads the same price at the same moment everywhere. It starts from the every-stock bundle's close, call and chance
// (ADR 0029), lays the prices overlay over the close (ADR 0023) and a call recomputed today (the calls overlay) over the call, and decides the
// crossing mark. It is the only reader of the prices overlay and the only place the quote's staleness window lives.
import {
  BUNDLE_SCREEN,
  type BundleStock,
  CALLS_OVERLAY,
  type CallOverlay,
  CallsOverlay,
  type Chip,
  now as clockNow,
  PRICES_OVERLAY,
  PricesOverlay,
  shownCall,
  strengthOf,
} from "@stockpilot/contract";
import { useEffect, useMemo, useState } from "react";
import { OVERLAY_POLL_MS, useOverlay } from "./overlay";
import { useScreen } from "./screenReading";

/** A quote older than this is stale: the quotes run is every 15 minutes and Yahoo is about 15 minutes behind, so a quote this old means
 *  runs are failing, and the screen shows the last close with its date instead. */
export const QUOTE_FRESH_MINUTES = 40;

/** The two prices at which a stock's view moves up or down a step (the call's `up_at` and `down_at`). */
export type Levels = { up_at?: number | null; down_at?: number | null };
export type Crossing = { side: "up" | "down"; level: number };

/** A close and the one before it, with the day it is of. */
export type ScreenPrice = { close: number; prev_close: number | null; as_of: string };

export type LivePrice = {
  /** The price to show, and the close before it. */
  price: number;
  prev: number | null;
  /** The day move in percent; null when the close before is missing. */
  move: number | null;
  /** The day the price is of. */
  asOf: string;
  /** The IST time of the live quote the price is; null when it is a close of `asOf`. */
  at: string | null;
  /** The level the live price has reached, or null (the yellow mark). */
  crossing: Crossing | null;
};

/** A price and the one before it as the day's move in percent; null when either is missing. */
export const dayMove = (price: number | null, prev: number | null): number | null =>
  price === null || prev === null || prev <= 0 ? null : (price / prev - 1) * 100;

/** The prices overlay while it can be trusted: a live quote (one with a time) older than the window is dropped; the morning run's overlay is
 *  a close with no time, so it never ages out. */
function trusted(overlay: PricesOverlay | null | undefined, now: Date): PricesOverlay | null {
  if (!overlay) return null;
  if (!overlay.at) return overlay;
  return now.getTime() - Date.parse(overlay.at) <= QUOTE_FRESH_MINUTES * 60_000 ? overlay : null;
}

/** The level a live price has reached, or null. Only a live quote can cross: a close is what the night's call already read, and the levels
 *  are placed away from it. */
function crossingOf(
  price: number,
  live: boolean,
  levels: Levels | null | undefined,
): Crossing | null {
  if (!live || !levels) return null;
  const { up_at: up, down_at: down } = levels;
  if (up != null && price >= up) return { side: "up", level: up };
  if (down != null && price <= down) return { side: "down", level: down };
  return null;
}

/** A stock's price now: the overlay's when it is trusted and of the screen's day or later, else the screen's own close. */
export function livePrice(
  screen: ScreenPrice,
  symbol: string,
  overlay: PricesOverlay | null | undefined,
  now: Date,
  levels?: Levels | null,
): LivePrice {
  const sound = trusted(overlay, now);
  const quote = sound?.prices[symbol];
  if (!sound || !quote || sound.as_of < screen.as_of) {
    return {
      price: screen.close,
      prev: screen.prev_close,
      move: dayMove(screen.close, screen.prev_close),
      asOf: screen.as_of,
      at: null,
      crossing: null,
    };
  }
  const at = sound.at ?? null;
  return {
    price: quote.close,
    prev: quote.prev_close,
    move: dayMove(quote.close, quote.prev_close),
    asOf: sound.as_of,
    at,
    crossing: crossingOf(quote.close, at !== null, levels),
  };
}

/** What a list row needs for the price decision: the row's own price (the screen's) and call, which the bundle then replaces. */
export type LiveRow = {
  symbol: string;
  verdict: Chip | null;
  strength: number | null;
  price: number | null;
  prev: number | null;
  priceOn: string | null;
  delivery?: number | null;
  /** True for a stock too thinly traded to forecast: the bundle says so (see `StockView.thin`). */
  thin?: boolean;
  /** True for a row with no call behind it (Ideas): it takes the bundle's price and no word. */
  noCall?: boolean;
  levels?: Levels | null;
  /** Set here: the IST time of the live quote the price is (else it is a close of `priceOn`), and the level it has reached. */
  priceAt?: string;
  crossing?: Crossing | null;
};

/** What the rows are laid over: the bundle's lines, the calls overlay, the prices overlay and the moment. */
export type LiveSources = {
  lines: Record<string, BundleStock> | undefined;
  calls: Record<string, CallOverlay> | null | undefined;
  prices: PricesOverlay | null | undefined;
  now: Date;
};

/** The bundle's line laid over a row: its close, previous close, day and delivery always, its word and chance unless the row has no call or
 *  a portfolio rule set the word (Trim); a call recomputed on a later day than the bundle's wins for word, chance and levels. */
function withLine<R extends LiveRow>(row: R, line: BundleStock, fresh: CallOverlay | undefined): R {
  const call = fresh && (!line.call_on || fresh.as_of > line.call_on) ? fresh : null;
  const priced = {
    ...row,
    price: line.close,
    prev: line.prev_close,
    priceOn: line.price_on,
    delivery: line.delivery_pct,
  };
  if (row.noCall) return priced;
  const shown = shownCall({ verdict: call?.verdict ?? line.verdict, thin: line.thin });
  return {
    ...priced,
    ...(row.verdict === "trim"
      ? {}
      : {
          verdict: shown.chip,
          strength: strengthOf(call ? call.chance : line.chance),
          thin: shown.outcome === "too_thin",
        }),
    ...(call ? { levels: { up_at: call.up_at, down_at: call.down_at } } : {}),
  };
}

/** Rows with their shown price: each starts from the bundle's line (a row it has none for keeps the screen's own), the recomputed call and the
 *  live quote are laid over, and the crossing is decided. */
export function layLive<R extends LiveRow>(rows: R[], from: LiveSources): R[] {
  return rows.map((row) => {
    const line = from.lines?.[row.symbol];
    const laid = line ? withLine(row, line, from.calls?.[row.symbol]) : row;
    if (laid.price === null || laid.priceOn === null) return laid;
    const screen = { as_of: laid.priceOn, close: laid.price, prev_close: laid.prev };
    const now = livePrice(screen, laid.symbol, from.prices, from.now, laid.levels);
    if (now.price === laid.price && now.prev === laid.prev && now.asOf === laid.priceOn && !now.at)
      return laid;
    return {
      ...laid,
      price: now.price,
      prev: now.prev,
      priceOn: now.asOf,
      ...(now.at ? { priceAt: now.at } : {}),
      crossing: now.crossing,
    };
  });
}

/** What the page says about its prices: the newest live quote's time, and the newest close among rows that have no live quote. */
export function priceNote(rows: readonly Pick<LiveRow, "price" | "priceOn" | "priceAt">[]) {
  const max = (xs: string[]) =>
    xs.reduce<string | null>((m, x) => (m === null || x > m ? x : m), null);
  return {
    liveAt: max(rows.flatMap((s) => (s.priceAt ? [s.priceAt] : []))),
    closeOn: max(
      rows.flatMap((s) => (s.price !== null && s.priceOn && !s.priceAt ? [s.priceOn] : [])),
    ),
  };
}

/** The prices overlay, kept fresh, and the moment it is judged at (re-read every poll, so a quote ages out on an open screen). */
function usePricesNow(): { prices: PricesOverlay | null | undefined; now: Date } {
  const prices = useOverlay(PRICES_OVERLAY, PricesOverlay);
  const [now, setNow] = useState(() => clockNow());
  useEffect(() => {
    const tick = setInterval(() => setNow(clockNow()), OVERLAY_POLL_MS);
    return () => clearInterval(tick);
  }, []);
  return { prices, now };
}

/** One stock's shown price: its line of the every-stock bundle with the live quote over it. `levels` are the stock's call's, to decide the
 *  crossing. Null until the bundle is read, and for a stock it has no line for. */
export function useLivePrice(symbol: string, levels?: Levels | null): LivePrice | null {
  const line = useScreen(BUNDLE_SCREEN, { select: (b) => b.body.stocks[symbol] ?? null }).data;
  const { prices, now } = usePricesNow();
  return useMemo(
    () =>
      line
        ? livePrice(
            { close: line.close, prev_close: line.prev_close, as_of: line.price_on },
            symbol,
            prices,
            now,
            levels,
          )
        : null,
    [line, symbol, prices, now, levels],
  );
}

/** A list's rows with their shown price, call and chance: the one place a row's price is decided. */
export function useLiveRows<R extends LiveRow>(rows: R[]): R[] {
  const lines = useScreen(BUNDLE_SCREEN, { select: (b) => b.body.stocks }).data;
  const calls = useOverlay(CALLS_OVERLAY, CallsOverlay)?.calls;
  const { prices, now } = usePricesNow();
  return useMemo(
    () => layLive(rows, { lines, calls, prices, now }),
    [rows, lines, calls, prices, now],
  );
}

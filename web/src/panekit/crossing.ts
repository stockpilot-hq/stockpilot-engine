// The live-price decisions the browser makes (spec 426, slice 8): is a quote still fresh enough to show, and has it crossed a level
// that changes our view. Pure, so both are tested on recorded overlays and levels without a screen.
import type { PricesOverlay } from "@stockpilot/contract";
import type { Price } from "./overlay";

/** A quote older than this is stale: the quotes run is every 15 minutes and Yahoo is about 15 minutes behind, so a quote this old means
 *  runs are failing, and the screen shows the last close with its date instead. */
export const QUOTE_FRESH_MINUTES = 40;

/** The prices overlay while it can be trusted: a live quote (one with a time) older than the window is dropped; the morning run's
 *  overlay is a close with no time, so it never ages out. */
export function freshOverlay<O extends PricesOverlay | null | undefined>(
  overlay: O,
  now: Date,
): O | null {
  if (!overlay?.at) return overlay;
  return now.getTime() - Date.parse(overlay.at) <= QUOTE_FRESH_MINUTES * 60_000 ? overlay : null;
}

/** The two prices at which a stock's view moves up or down a step (the call's `up_at` and `down_at`). */
export type Levels = { up_at?: number | null; down_at?: number | null };
export type Crossing = { side: "up" | "down"; level: number };

/** The level a live price has reached, or null. Only a live quote can cross: a close is what the night's call already read, and the
 *  levels are placed away from it. */
export function crossing(price: Price, levels: Levels | null | undefined): Crossing | null {
  if (!price.at || !levels) return null;
  const { up_at: up, down_at: down } = levels;
  if (up != null && price.close >= up) return { side: "up", level: up };
  if (down != null && price.close <= down) return { side: "down", level: down };
  return null;
}

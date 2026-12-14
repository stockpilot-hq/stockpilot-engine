// The overlay layer (ADR 0023): a small bundle of fast-changing data at its own pointer, laid over a screen so a price or an
// Analyse answer changes in place. The Worker caches an overlay for a short while and the browser revalidates it by ETag, so
// polling is cheap. An overlay not written yet is `null`: the screen stands as it is.
import { overlayPath, PRICES_OVERLAY, PricesOverlay } from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { z } from "zod";
import { freshOverlay } from "./crossing";
import { fetchPane, type PaneFetcher, PaneHttpError } from "./fetchPane";
import { overlayKey } from "./keys";

/** The overlay `name`, checked against `schema`; null while nothing is written. Any other failure throws. */
export async function readOverlay<S extends z.ZodType>(
  name: string,
  schema: S,
  fetcher?: PaneFetcher,
): Promise<z.infer<S> | null> {
  try {
    const got = await fetchPane<unknown>(overlayPath(name), undefined, fetcher);
    return schema.parse(got.data);
  } catch (e) {
    if (e instanceof PaneHttpError && e.status === 404) return null;
    throw e;
  }
}

/** How often an open screen looks again for a newer overlay. */
export const OVERLAY_POLL_MS = 60_000;

/** The overlay `name`, kept fresh while the screen is open. `undefined` until read; `null` when none is written. */
export function useOverlay<S extends z.ZodType>(name: string, schema: S, pollMs = OVERLAY_POLL_MS) {
  return useQuery({
    queryKey: overlayKey(name),
    queryFn: () => readOverlay(name, schema),
    refetchInterval: pollMs,
    staleTime: pollMs / 2,
    retry: false,
  }).data;
}

export type Price = { as_of: string; close: number; prev_close: number | null; at?: string };

/** A stock's price now: the prices overlay's when it is of the screen's day or later, else the screen's own. */
export function priceNow<P extends Price>(
  screenPrice: P,
  symbol: string,
  overlay: PricesOverlay | null | undefined,
): P | Price {
  const latest = overlay?.prices[symbol];
  if (!overlay || !latest || overlay.as_of < screenPrice.as_of) return screenPrice;
  return {
    as_of: overlay.as_of,
    close: latest.close,
    prev_close: latest.prev_close,
    ...(overlay.at ? { at: overlay.at } : {}),
  };
}

/** The prices overlay, kept fresh, and null once its quote is stale: the screens then show the last close with its date. */
export function usePrices() {
  const overlay = useOverlay(PRICES_OVERLAY, PricesOverlay);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), OVERLAY_POLL_MS);
    return () => clearInterval(tick);
  }, []);
  return useMemo(() => freshOverlay(overlay, now), [overlay, now]);
}

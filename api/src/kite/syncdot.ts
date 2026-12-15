// The Sync control's yellow dot (R4). The reader logs into Kite and may skip it, so on a trading day the
// dot says "the holdings are from before today's open". Never on a weekend. (No market-holiday list is kept: a holiday weekday
// shows the dot until the next sync, which the owner can ignore.)
import { isMarketDay, istDay, openTime } from "@stockpilot/contract";

/**
 * True when `now` falls on a market day and the last Sync (an IST text)
 * was before that day's open, or there has been none. It shows from midnight, not from the open: the holdings are
 * already a day old at breakfast, and the dot clears the moment he syncs (decision in the R4 commit).
 */
export function syncDot(syncedAt: string | null, now: Date): boolean {
  const today = istDay(now);
  if (!isMarketDay(today)) return false;
  if (!syncedAt) return true;
  return syncedAt.slice(0, 16) < openTime(today).slice(0, 16);
}

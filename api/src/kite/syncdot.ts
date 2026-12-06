// The Sync control's yellow dot (R4). The father logs into Kite himself and may skip it, so on a trading day the
// dot says "the holdings are from before today's open". Never on a weekend. (No market-holiday list is kept: a holiday weekday
// shows the dot until the next sync, which the owner can ignore.)

/** The market opens at 09:15 IST. */
export const MARKET_OPEN_IST = "09:15";
const IST_MS = 5.5 * 3600 * 1000;

/** The IST calendar day of an instant, `YYYY-MM-DD`. */
const istDate = (now: Date) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);
const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/**
 * True when `now` falls on a weekday and the last Sync (an IST text like `2026-11-27T18:00:00+05:30`)
 * was before that day's 09:15, or there has been none. It shows from midnight, not from 09:15: the holdings are
 * already a day old at breakfast, and the dot clears the moment he syncs (decision in the R4 commit).
 */
export function syncDot(syncedAt: string | null, now: Date): boolean {
  const today = istDate(now);
  if (isWeekend(today)) return false;
  if (!syncedAt) return true;
  return syncedAt.slice(0, 16) < `${today}T${MARKET_OPEN_IST}`;
}

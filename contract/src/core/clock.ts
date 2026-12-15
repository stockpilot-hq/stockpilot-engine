// The Market clock: the one place that knows India's offset, the exchange's open and close, and which days trade.
// Every function takes the instant or day it works on, so tests inject "now". Exchange holidays are not known: weekdays trade
// (when a holiday list arrives it goes in `isMarketDay` and everything below follows).

let clock: () => Date = () => new Date();
/** The moment it is now: the one place the page and the Jobs-facing code read the wall clock. A test sets it with `setNow` (`null` restores the real one). */
export const now = (): Date => clock();
export const setNow = (at: Date | (() => Date) | null): void => {
  clock = at === null ? () => new Date() : typeof at === "function" ? at : () => at;
};

/** India Standard Time as an offset text. */
export const IST_OFFSET = "+05:30";
const IST_OFFSET_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;
const OPEN = "09:15";
const CLOSE = "15:30";
/** The timed runs start a quarter-hour after the open, so the first quotes are already in. */
const RUNS_FROM = "09:30";

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** An instant as IST wall-clock fields (read with the UTC getters). */
const wall = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS);
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayText = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(dayMs(day)).getUTCDay();

/** The IST calendar day of an instant, `YYYY-MM-DD`. */
export const istDay = (at: Date): string => wall(at).toISOString().slice(0, 10);

/** An instant as IST text, `2026-11-25T09:15:00+05:30`. */
export const istText = (at: Date): string => `${wall(at).toISOString().slice(0, 19)}${IST_OFFSET}`;

/** The moment the exchange closes on a day, as IST text. A plain day's data is as fresh as this. */
export const closeTime = (day: string): string => `${day}T${CLOSE}:00${IST_OFFSET}`;

/** The moment the exchange opens on a day, as IST text. */
export const openTime = (day: string): string => `${day}T${OPEN}:00${IST_OFFSET}`;

/** True on a weekday. */
export const isMarketDay = (day: string): boolean => weekday(day) % 6 !== 0;

/** The latest market day on or before `day`. */
const onOrBefore = (day: string): string => {
  let ms = dayMs(day);
  while (!isMarketDay(dayText(ms))) ms -= DAY_MS;
  return dayText(ms);
};

/** The newest market day whose close has passed at `now`: today after the close on a weekday, else the market day before. */
export function lastMarketDay(now: Date): string {
  const today = istDay(now);
  const t = wall(now);
  const closed = t.getUTCHours() * 60 + t.getUTCMinutes() >= minutesOf(CLOSE);
  const ms = dayMs(today);
  return isMarketDay(today) && closed ? today : onOrBefore(dayText(ms - DAY_MS));
}

/** The market day `n` market days before `day` (a weekend `day` counts from the market day before it). */
export function tradingDaysBack(day: string, n: number): string {
  let out = onOrBefore(day);
  for (let left = n; left > 0; left -= 1) out = onOrBefore(dayText(dayMs(out) - DAY_MS));
  return out;
}

/** True on a weekday from 09:30 to 15:30 IST: when the timed news and quotes runs go. */
export function inMarketHours(at: Date): boolean {
  const t = wall(at);
  const minutes = t.getUTCHours() * 60 + t.getUTCMinutes();
  return isMarketDay(istDay(at)) && minutes >= minutesOf(RUNS_FROM) && minutes <= minutesOf(CLOSE);
}

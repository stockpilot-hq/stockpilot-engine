// The freshness chip's words come from the dataset's updated time (IST text) and its window.
export type Freshness = { stale: boolean; label: { key: string; vars: Record<string, string> } };

import { clock, shortDay } from "../format";

const IST = "+05:30";
const toMs = (t: string) => Date.parse(t.endsWith(IST) ? t : `${t}${IST}`);

export function freshness(
  updatedAt: string | null | undefined,
  windowHours: number,
  now: Date,
): Freshness {
  if (!updatedAt || Number.isNaN(toMs(updatedAt)))
    return { stale: true, label: { key: "panes.fresh.never", vars: {} } };
  const at = toMs(updatedAt);
  const mins = Math.max(0, Math.round((now.getTime() - at) / 60000));
  const stale = mins > windowHours * 60;
  const hhmm = clock(updatedAt);
  const day = updatedAt.slice(0, 10);
  const today = new Date(now.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
  if (mins < 2) return { stale, label: { key: "panes.fresh.now", vars: {} } };
  if (day === today) return { stale, label: { key: "panes.fresh.today", vars: { time: hhmm } } };
  return { stale, label: { key: "panes.fresh.on", vars: { day: shortDay(day), time: hhmm } } };
}

export const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

/** True when the time is missing or older than its window. */
export const isStale = (updatedAt: string | null | undefined, windowHours: number): boolean =>
  freshness(updatedAt, windowHours, new Date()).stale;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Fri 3:30 pm" in IST from an IST text or a UTC/offset time; a time over six days old gets its date too
 * ("Fri 27 Nov 3:30 pm"). Undefined when there is no usable time. */
export function asOfWhen(
  time: string | null | undefined,
  now: Date = new Date(),
): string | undefined {
  if (!time) return undefined;
  const ms = Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(time) ? time : `${time}${IST}`);
  if (Number.isNaN(ms)) return undefined;
  const d = new Date(ms + 5.5 * 3600000);
  const h = d.getUTCHours();
  const clockText = `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
  const old = now.getTime() - ms > 6 * 24 * 3600000;
  const date = old ? ` ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : "";
  return `${DAYS[d.getUTCDay()]}${date} ${clockText}`;
}

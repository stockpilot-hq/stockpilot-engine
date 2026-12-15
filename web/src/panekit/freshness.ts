// The freshness chip's words come from the dataset's updated time (IST text) and its window.
export type Freshness = { stale: boolean; label: { key: string; vars: Record<string, string> } };

import { closeTime, IST_OFFSET, istDay, istText } from "@stockpilot/contract";
import { clock, shortDay } from "../format";
import { getLang } from "../theme/theme";

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A dataset's time: IST text, or a plain day, which is as fresh as that day's close (the Market clock). */
const inIst = (t: string) =>
  PLAIN_DAY.test(t) ? closeTime(t) : t.endsWith(IST_OFFSET) ? t : `${t}${IST_OFFSET}`;
const toMs = (t: string) => Date.parse(inIst(t));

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
  const hhmm = clock(inIst(updatedAt));
  const day = updatedAt.slice(0, 10);
  const today = istDay(now);
  if (mins < 2) return { stale, label: { key: "panes.fresh.now", vars: {} } };
  if (day === today) return { stale, label: { key: "panes.fresh.today", vars: { time: hhmm } } };
  return { stale, label: { key: "panes.fresh.on", vars: { day: shortDay(day), time: hhmm } } };
}

export const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

/** True when the time is missing or older than its window. */
export const isStale = (updatedAt: string | null | undefined, windowHours: number): boolean =>
  freshness(updatedAt, windowHours, new Date()).stale;

/** "Fri 3:30 pm" in IST from an IST text or a UTC/offset time; a time over six days old gets its date too
 * ("Fri 27 Nov 3:30 pm"). Day and month names follow the UI language (Intl), the clock is `clock()`.
 * Undefined when there is no usable time. */
export function asOfWhen(
  time: string | null | undefined,
  now: Date = new Date(),
): string | undefined {
  if (!time) return undefined;
  const ms = /(Z|[+-]\d\d:\d\d)$/.test(time) ? Date.parse(time) : toMs(time);
  if (Number.isNaN(ms)) return undefined;
  const old = now.getTime() - ms > 6 * 24 * 3600000;
  const parts = new Intl.DateTimeFormat(getLang() === "bn" ? "bn-IN" : "en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    ...(old ? { day: "numeric", month: "short" } : {}),
  }).formatToParts(new Date(ms));
  const text = parts
    .filter((p) => p.type !== "literal")
    .map((p) => p.value)
    .join(" ");
  return `${text} ${clock(istText(new Date(ms)))}`;
}

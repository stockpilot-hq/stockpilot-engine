// The freshness chip's words come from the dataset's updated time (IST text) and its window.
import { now as clockNow, closeTime, IST_OFFSET, istDay, istText } from "@stockpilot/contract";
import { type T, v } from "../words/t";

export type Freshness = { stale: boolean; say: (t: T) => string };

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
    return { stale: true, say: (t) => t("panes.fresh.never") };
  const at = toMs(updatedAt);
  const mins = Math.max(0, Math.round((now.getTime() - at) / 60000));
  const stale = mins > windowHours * 60;
  const ist = inIst(updatedAt);
  if (mins < 2) return { stale, say: (t) => t("panes.fresh.now") };
  if (updatedAt.slice(0, 10) === istDay(now))
    return { stale, say: (t) => t("panes.fresh.today", { time: v.time(ist) }) };
  return {
    stale,
    say: (t) => t("panes.fresh.on", { day: v.day(updatedAt), time: v.time(ist) }),
  };
}

/** True when the time is missing or older than its window. */
export const isStale = (updatedAt: string | null | undefined, windowHours: number): boolean =>
  freshness(updatedAt, windowHours, clockNow()).stale;

/** A dataset's time as IST text (a plain day is its close), for `v.dayTime`. Undefined when there is no usable time. */
export function asOfAt(time: string | null | undefined): string | undefined {
  if (!time) return undefined;
  const ms = /(Z|[+-]\d\d:\d\d)$/.test(time) ? Date.parse(time) : toMs(time);
  return Number.isNaN(ms) ? undefined : istText(new Date(ms));
}

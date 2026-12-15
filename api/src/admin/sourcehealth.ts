// Source health (spec #640, ADR 0030): each run sends one row per outside source; the health table (healthtable.ts) keeps them as kind `source`
// (no KV write). The colour is worked out here from the last days of rows, never stored.
import {
  type AdminSource,
  inMarketHours,
  isMarketDay,
  istDay,
  istText,
  SOURCES,
  type SourceName,
  type SourceRowIn,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { writeHealth } from "./healthtable";

type Where = Pick<Ctx, "d1" | "now">;

/** One run of a source, as stored: the newest first when given as a list. */
export type SourceRun = {
  at: string;
  asked: number;
  answered: number;
  absent: number;
  refused: number;
  changed: string | null;
  short: boolean;
  issue: number | null;
};

const LABELS: Record<SourceName, string> = {
  nse_archives: "NSE daily files",
  bse: "BSE",
  nse_api: "NSE data service",
  yahoo: "Yahoo quotes",
  news_feeds: "News feeds",
  amfi: "AMFI fund prices",
  raw_store: "Raw file store",
};

/** How often a source is expected to answer: a trading day, 15 minutes in market hours, or once a run. Red after twice that. */
type Interval = { kind: "day" } | { kind: "market"; minutes: number } | { kind: "run" };
export const INTERVALS: Record<SourceName, Interval> = {
  nse_archives: { kind: "day" },
  bse: { kind: "day" },
  nse_api: { kind: "day" },
  amfi: { kind: "day" },
  yahoo: { kind: "market", minutes: 15 },
  news_feeds: { kind: "market", minutes: 15 },
  raw_store: { kind: "run" },
};

/** Amber when refusals fall on this many of the last 7 days. */
export const REFUSAL_DAYS = 2;
const HOUR = 3_600_000;
const MINUTE = 60_000;
const day = (at: string) => istDay(new Date(at));

/** Some answer came back (a file, or nothing there, which is normal) and it was in a shape the adapter knows. */
export const isGood = (r: SourceRun) => r.changed === null && r.asked > 0 && r.refused < r.asked;

/** A run that read the source properly: files came back and none was in a shape the adapter does not know. A run of only Absent or Refused answers proves nothing. */
const reads = (r: SourceRun) => isGood(r) && r.answered > 0;

/** The Changed row still in force (newest first): the newest Changed row with no later run that read the source properly. */
export function changedInForce(runs: SourceRun[]): SourceRun | null {
  for (const r of runs) {
    if (r.changed !== null) return r;
    if (reads(r)) return null;
  }
  return null;
}

/** Milliseconds from `from` to `to` that fall on a market day (IST), in 5-minute steps: a weekend does not count against a daily source. */
function weekdayMs(from: Date, to: Date): number {
  const STEP = 5 * MINUTE;
  let ms = 0;
  for (let t = from.getTime(); t < to.getTime(); t += STEP)
    if (isMarketDay(istDay(new Date(t)))) ms += Math.min(STEP, to.getTime() - t);
  return ms;
}

/** Market minutes between two times (3 days back at most: a longer quiet is red whatever it holds). */
function marketMinutes(from: Date, to: Date): number {
  let n = 0;
  const start = Math.max(from.getTime(), to.getTime() - 3 * 24 * HOUR);
  for (let t = Math.ceil(start / MINUTE) * MINUTE; t < to.getTime(); t += MINUTE)
    if (inMarketHours(new Date(t))) n += 1;
  return n;
}

function overdue(source: SourceName, runs: SourceRun[], now: Date): boolean {
  const iv = INTERVALS[source];
  if (iv.kind === "run") return runs.length >= 2 && !runs.slice(0, 2).some(isGood);
  const last = runs.find(isGood);
  if (!last) return true;
  const from = new Date(last.at);
  return iv.kind === "day"
    ? weekdayMs(from, now) > 2 * 24 * HOUR
    : marketMinutes(from, now) > 2 * iv.minutes;
}

/** The colour of a source from its runs of the last days, newest first. Red: Changed and not read properly since, or no good answer for twice
 *  its interval. Amber: the latest run was under a Job's coverage threshold, or refusals fell on 2 of the last 7 days. */
export function sourceColour(
  runs: SourceRun[],
  now: Date,
  source: SourceName,
): { colour: AdminSource["colour"]; text: string } {
  const latest = runs[0];
  if (!latest) return { colour: "unknown", text: "No run has used this source yet." };
  const changed = changedInForce(runs);
  if (changed)
    return { colour: "red", text: `The source changed its format: ${changed.changed}.` };
  if (overdue(source, runs, now))
    return { colour: "red", text: "It has given no good answer for too long." };
  if (latest.short)
    return { colour: "amber", text: "Too few of its answers came back to trust the last run." };
  const cutoff = istDay(new Date(now.getTime() - 6 * 24 * HOUR));
  const refusedDays = new Set(
    runs.filter((r) => r.refused > 0 && day(r.at) >= cutoff).map((r) => day(r.at)),
  );
  if (refusedDays.size >= REFUSAL_DAYS)
    return {
      colour: "amber",
      text: `It refused requests on ${refusedDays.size} of the last 7 days.`,
    };
  return { colour: "green", text: "Answering as expected." };
}

type Stored = Pick<SourceRun, "asked" | "answered" | "absent" | "refused" | "changed" | "issue">;

/** The issue number of the Changed row still in force for a source (no row since it read the source properly), carried forward. */
async function latestIssue(c: Where, source: string): Promise<number | null> {
  const { results } = (await c.d1
    .prepare(
      "select detail from run_health where kind = 'source' and name = ? order by run desc limit 30",
    )
    .bind(source)
    .all()) as { results: { detail: string | null }[] };
  for (const row of results) {
    if (!row.detail) continue;
    try {
      const d = JSON.parse(row.detail) as Stored;
      if (d.changed !== null) return typeof d.issue === "number" ? d.issue : null;
      if (d.answered > 0 && d.refused < d.asked) return null;
    } catch {
      // a row nobody can read is skipped
    }
  }
  return null;
}

/** Record one run's rows: one health row per source (kind `source`), the database only. A Changed row keeps the open issue number of the one before. */
export async function recordSources(c: Where, rows: SourceRowIn[]): Promise<void> {
  const at = istText(c.now());
  for (const r of rows) {
    const issue = r.issue ?? (r.changed !== null ? await latestIssue(c, r.source) : null);
    const detail: Stored & { short: boolean } = {
      asked: r.asked,
      answered: r.answered,
      absent: r.absent,
      refused: r.refused,
      changed: r.changed,
      issue,
      short: r.short,
    };
    await writeHealth(
      c,
      r.source,
      {
        status: r.changed !== null ? "red" : r.short ? "skipped" : "ok",
        rows: r.answered,
        at,
        detail: JSON.stringify(detail),
      },
      "source",
    );
  }
}

/** The rows of the last 30 days (the table's keep), newest first, by source. */
async function runsBySource(c: Where): Promise<Map<string, SourceRun[]>> {
  const since = istDay(new Date(c.now().getTime() - 30 * 24 * HOUR));
  const { results } = (await c.d1
    .prepare(
      "select name, at, detail from run_health where kind = 'source' and at >= ? order by run desc",
    )
    .bind(since)
    .all()) as { results: { name: string; at: string; detail: string | null }[] };
  const out = new Map<string, SourceRun[]>();
  for (const r of results) {
    if (!r.detail) continue;
    try {
      const d = JSON.parse(r.detail) as Stored & { short?: boolean };
      const list = out.get(r.name) ?? [];
      list.push({ ...d, at: r.at, short: d.short === true, issue: d.issue ?? null });
      out.set(r.name, list);
    } catch {
      // a row nobody can read is skipped
    }
  }
  return out;
}

/** Admin's Sources: one entry per source, in `SOURCES` order. */
export async function adminSources(c: Where): Promise<AdminSource[]> {
  const now = c.now();
  const all = await runsBySource(c);
  const today = istDay(now);
  const days = Array.from({ length: 7 }, (_, i) =>
    istDay(new Date(now.getTime() - (6 - i) * 24 * HOUR)),
  );
  return SOURCES.map((source): AdminSource => {
    const runs = all.get(source) ?? [];
    const { colour, text } = sourceColour(runs, now, source);
    const mine = runs.filter((r) => day(r.at) === today);
    const asked = mine.reduce((n, r) => n + r.asked, 0);
    const answered = mine.reduce((n, r) => n + r.answered + r.absent, 0);
    const changed = changedInForce(runs);
    return {
      source,
      label: LABELS[source],
      colour,
      text,
      last_good: runs.find(isGood)?.at ?? null,
      today: { asked, answered, share: asked ? answered / asked : null },
      refusals: days.map((d) => ({
        day: d,
        refused: runs.filter((r) => day(r.at) === d).reduce((n, r) => n + r.refused, 0),
      })),
      changed:
        changed?.changed != null ? { at: changed.at, what: changed.changed } : null,
      issue: changed?.issue ?? null,
    };
  });
}

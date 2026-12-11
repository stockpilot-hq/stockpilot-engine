// The one place the schedule lives (spec #510, ticket #518). The Worker's cron only dispatches GitHub runs; it does no work itself (ADR 0018).
// `wrangler.account2.toml` lists the same cron strings under [triggers] (the free plan allows 5); a test keeps the two equal.
// Each due run is a `workflow_dispatch` of the group's workflow, with the scheduled time as the `scheduled` input so the run summary can print it.
import type { GithubBot } from "../../adapters/src/github";
import { ENGINE_REPO } from "./dispatch";

const IST_MS = 5.5 * 3600 * 1000;
/** The date as IST wall-clock fields (read with the UTC getters). */
const ist = (at: Date) => new Date(at.getTime() + IST_MS);

/** Monday to Friday, 09:30 to 15:30 IST (no exchange-holiday calendar: a holiday run finds nothing new and writes nothing). */
export function inMarketHours(at: Date): boolean {
  const t = ist(at);
  const day = t.getUTCDay();
  const minutes = t.getUTCHours() * 60 + t.getUTCMinutes();
  return day >= 1 && day <= 5 && minutes >= 9 * 60 + 30 && minutes <= 15 * 60 + 30;
}

const isSaturday = (at: Date) => ist(at).getUTCDay() === 6;

/** Quarterly results seasons, as [month, day] to [month, day] in IST (months 1-12): mid-Jan to Feb, mid-Apr to May, mid-Jul to Aug, mid-Oct to Nov. */
const RESULTS_SEASONS: [[number, number], [number, number]][] = [
  [
    [1, 15],
    [2, 28],
  ],
  [
    [4, 15],
    [5, 31],
  ],
  [
    [7, 15],
    [8, 31],
  ],
  [
    [10, 15],
    [11, 30],
  ],
];
export function inResultsSeason(at: Date): boolean {
  const t = ist(at);
  const md = (t.getUTCMonth() + 1) * 100 + t.getUTCDate();
  return RESULTS_SEASONS.some(([[m1, d1], [m2, d2]]) => md >= m1 * 100 + d1 && md <= m2 * 100 + d2);
}

/** Until this day the results group runs every day, season or not: its first pass over every stock takes about five resumable runs (#536), and the
 *  company numbers (market value, P/E, margins) are worked out from what it files, so they stay empty until it has finished. */
const RESULTS_BACKFILL_UNTIL = Date.parse("2026-12-24T00:00:00Z");
/** Switch for the 15-minute quotes run. Yahoo answered 429 to a script's TLS from a runner (#535); its requests now present a browser's TLS
 *  (`curl_cffi`, py/stockpilot/platform/client.py) and a dry run on a runner passed. Set false to pause the runs if it refuses again. */
const QUOTES_SOURCE_WORKS = true;

type Entry = {
  group: string;
  workflow: string;
  /** Cloudflare cron (UTC). */
  cron: string;
  /** Whether a firing at this time should dispatch. */
  due: (at: Date) => boolean;
};

export const SCHEDULE: readonly Entry[] = [
  { group: "morning", workflow: "morning.yml", cron: "10 2 * * *", due: () => true }, // 07:40 IST daily
  { group: "weekly", workflow: "weekly.yml", cron: "30 0 * * SAT", due: isSaturday }, // Saturday 06:00 IST
  // Daily at 17:00 IST, after the 15:30 close (story 16): runs every day in a results season, otherwise only on Saturday.
  {
    group: "results",
    workflow: "results.yml",
    cron: "30 11 * * *",
    due: (at) => inResultsSeason(at) || isSaturday(at) || at.getTime() < RESULTS_BACKFILL_UNTIL,
  },
  // Market hours: 09:30 to 15:15 IST, every 15 minutes, weekdays. The Worker starts news and quotes (GitHub's own `schedule:` lines hardly fire, so
  // news.yml and quotes.yml have none: a test and `tools/gates/workflow_triggers.py` keep it so), in market hours only.
  {
    group: "news",
    workflow: "news.yml",
    cron: "*/15 4-9 * * MON-FRI",
    due: inMarketHours,
  },
  {
    group: "quotes",
    workflow: "quotes.yml",
    cron: "5,20,35,50 4-9 * * MON-FRI",
    due: (at) => QUOTES_SOURCE_WORKS && inMarketHours(at),
  },
];

/** The Worker's `scheduled()` body: dispatch the workflow of the entry whose cron fired, if it is due. A refused dispatch throws (Cloudflare logs it). */
export async function runScheduled(
  event: { cron: string; scheduledTime: number },
  github: GithubBot,
): Promise<void> {
  const at = new Date(event.scheduledTime);
  const entry = SCHEDULE.find((e) => e.cron === event.cron);
  if (!entry || !entry.due(at)) return;
  await github.dispatchWorkflow({
    repo: ENGINE_REPO,
    workflow: entry.workflow,
    ref: "main",
    inputs: { scheduled: at.toISOString() },
  });
}

// The one place the schedule lives (spec #510, ticket #518). The Worker's cron only dispatches GitHub runs; it does no work itself (ADR 0018).
// `wrangler.account2.toml` lists the same cron strings under [triggers] (the free plan allows 5); a test keeps the two equal.
// Each due run is a `workflow_dispatch` of the group's workflow, with the scheduled time as the `scheduled` input so the run summary can print it.
import type { GithubBot } from "../../adapters/src/github";
import { ENGINE_REPO } from "./dispatch";

/**
 * Who starts the news and quotes refreshes. false: GitHub's `schedule:` lines in news.yml and quotes.yml (the Worker's entries below stay
 * in the table and dispatch nothing, so a run never starts twice). After 3 on-time days of the Worker's morning, weekly and results runs,
 * set it true and delete those two `schedule:` lines in the same change (docs/adr/0021-merge-goes-live.md, "Scheduling").
 */
export const WORKER_OWNS_MARKET_HOURS = false;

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

type Entry = {
  group: string;
  workflow: string;
  /** Cloudflare cron (UTC). */
  cron: string;
  /** Whether a firing at this time should dispatch. */
  due: (at: Date, ownsMarketHours: boolean) => boolean;
};

export const SCHEDULE: readonly Entry[] = [
  { group: "morning", workflow: "morning.yml", cron: "10 2 * * *", due: () => true }, // 07:40 IST daily
  { group: "weekly", workflow: "weekly.yml", cron: "30 0 * * 6", due: isSaturday }, // Saturday 06:00 IST
  // Daily at 17:00 IST, after the 15:30 close (story 16): runs every day in a results season, otherwise only on Saturday.
  {
    group: "results",
    workflow: "results.yml",
    cron: "30 11 * * *",
    due: (at) => inResultsSeason(at) || isSaturday(at),
  },
  // Market hours: 09:30 to 15:15 IST, every 15 minutes, weekdays; dispatched only once the Worker owns them.
  {
    group: "news",
    workflow: "news.yml",
    cron: "*/15 4-9 * * 1-5",
    due: (at, owns) => owns && inMarketHours(at),
  },
  {
    group: "quotes",
    workflow: "quotes.yml",
    cron: "5,20,35,50 4-9 * * 1-5",
    due: (at, owns) => owns && inMarketHours(at),
  },
];

/** The Worker's `scheduled()` body: dispatch the workflow of the entry whose cron fired, if it is due. A refused dispatch throws (Cloudflare logs it). */
export async function runScheduled(
  event: { cron: string; scheduledTime: number },
  github: GithubBot,
  opts: { ownsMarketHours?: boolean } = {},
): Promise<void> {
  const at = new Date(event.scheduledTime);
  const entry = SCHEDULE.find((e) => e.cron === event.cron);
  if (!entry || !entry.due(at, opts.ownsMarketHours ?? WORKER_OWNS_MARKET_HOURS)) return;
  await github.dispatchWorkflow({
    repo: ENGINE_REPO,
    workflow: entry.workflow,
    ref: "main",
    inputs: { scheduled: at.toISOString() },
  });
}

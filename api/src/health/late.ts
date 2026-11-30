// The missed-run check (#272). A Job whose last result is older than its schedule allows is late: Admin lists it and one
// engine issue is raised for it, not repeated while that issue is open. It reads the Job health already kept per Job (KV)
// and adds no timer: the issue is raised when any Job reports its result, the Admin read lists it.
import type { GithubBot } from "../../../adapters/src/github";
import type { Ctx } from "../app";
import { readHealth } from "../controls/controls";
import { ENGINE_REPO } from "../schedule/dispatch";

type Where = Pick<Ctx, "d1" | "env" | "now">;

/**
 * Each scheduled Job and when it should run, in UTC. A `cron` is the workflow's own expression (a test pins them together);
 * news runs every 15 minutes or hourly, so it is late after `maxGapHours` of silence.
 */
export const JOB_SCHEDULES: Record<string, { cron: string } | { maxGapHours: number }> = {
  usprices: { cron: "0 1 * * *" },
  dividends: { cron: "15 1 * * *" },
  calendar: { cron: "30 1 * * *" },
  universe: { cron: "0 2 * * *" },
  history: { cron: "30 15 * * 1-5" },
  mechanical: { cron: "0 16 * * 1-5" },
  market: { cron: "30 16 * * 1-5" },
  screen: { cron: "0 17 * * 1-5" },
  forecast: { cron: "30 17 * * 1-5" },
  lists: { cron: "0 18 * * 1-5" },
  funds: { cron: "30 18 * * *" },
  record: { cron: "0 19 * * 1-5" },
  fundholdings: { cron: "30 4 * * 0" },
  facts: { cron: "30 21 * * *" },
  news: { maxGapHours: 3 },
};

/** GitHub starts a scheduled run late and a Job takes time: a run is only missed this long after its slot. */
export const GRACE_HOURS = 3;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The latest fire time of "M H * * D" (UTC) at or before `cutoff`. */
function latestSlot(cron: string, cutoff: number): number {
  const m = /^(\d+) (\d+) \* \* (\*|1-5|0)$/.exec(cron);
  if (!m) throw new Error(`unsupported cron ${cron}`);
  const [, min, hour, days] = m;
  const midnight = Math.floor(cutoff / DAY) * DAY;
  for (let back = 0; back < 8; back++) {
    const t = midnight - back * DAY + Number(hour) * HOUR + Number(min) * 60_000;
    const dow = new Date(t).getUTCDay();
    const on =
      days === "*" || (days === "1-5" && dow >= 1 && dow <= 5) || (days === "0" && dow === 0);
    if (on && t <= cutoff) return t;
  }
  return Number.NEGATIVE_INFINITY;
}

export type LateJob = { job: string; last: string | null; expected: string };

/** Jobs whose last result is older than their schedule allows. `last` is null for a Job that never reported. */
export async function lateJobs(c: Where): Promise<LateJob[]> {
  const now = c.now().getTime();
  const out: LateJob[] = [];
  for (const [job, s] of Object.entries(JOB_SCHEDULES)) {
    const due =
      "cron" in s ? latestSlot(s.cron, now - GRACE_HOURS * HOUR) : now - s.maxGapHours * HOUR;
    const h = await readHealth(c, job).catch(() => null);
    if (h && Date.parse(h.at) >= due) continue;
    out.push({
      job,
      last: h?.at ?? null,
      expected: "cron" in s ? `the ${s.cron} schedule (UTC)` : `every ${s.maxGapHours} hours`,
    });
  }
  return out;
}

/** What Admin shows for one late Job. */
export const lateText = (l: LateJob) =>
  l.last
    ? `${l.job} has not run since ${l.last}; it is due on ${l.expected}.`
    : `${l.job} has not reported a run yet; it is due on ${l.expected}.`;

export const lateTitle = (job: string) => `Job ${job} missed its run`;

/**
 * Open one engine issue per late Job that has reported before, unless one is already open. A Job with no result at all is
 * shown on Admin only: right after a deploy that is expected until its first run. Best effort: a GitHub error raises nothing.
 */
export async function raiseLateJobs(c: Where, github: GithubBot): Promise<number[]> {
  const late = (await lateJobs(c)).filter((l) => l.last !== null);
  if (!late.length) return [];
  const open = await github
    .openIssuesWithLabel({ repo: ENGINE_REPO, label: "job-late" })
    .catch(() => null);
  if (!open) return [];
  const opened: number[] = [];
  for (const l of late) {
    if (open.some((i) => i.title === lateTitle(l.job))) continue;
    const n = await github
      .openIssue({
        repo: ENGINE_REPO,
        title: lateTitle(l.job),
        body: `${lateText(l)}\n\nSee the Jobs README (py/stockpilot/jobs/README.md) for how to run it by hand. One issue per Job: no new one opens while this one is open.`,
        labels: ["job-late"],
      })
      .catch(() => null);
    if (n !== null) opened.push(n);
  }
  return opened;
}

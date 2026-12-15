// A Job's own result, written as one database row when it ends (spec #640; health table in healthtable.ts). A Job refused
// by the database or the write door reports `skipped` (amber), never red; only a real failure is red, and only a red that
// was not red before opens a GitHub issue. The morning group's reports also prune rows older than 30 days.
import type { JobHealth } from "@stockpilot/contract";
import { istText } from "@stockpilot/contract";
import { z } from "zod";
import type { GithubBot } from "../../../adapters/src/github";
import registry from "../../../config/jobs.json";
import type { Ctx } from "../app";
import { PRIVATE_REPO } from "../dispatch";
import { pruneHealth, readHealth, writeHealth } from "./healthtable";

type Where = Pick<Ctx, "d1" | "env" | "now">;
const GROUPS = registry as Record<string, { group: string }>;

export type Colour = "green" | "amber" | "red" | "unknown";

/** The longest detail a Job may report: a private-list Job names every item it missed here (the Python client cuts to the same). */
export const DETAIL_MAX = 2000;

/** What a Job reports when it ends: it ran, a door refused it (`refused`), it covered too little of its asks (`partial`), or it broke. Both of the middle two are amber. */
export const JobOutcome = z.object({
  job: z.string().regex(/^[a-z0-9_.-]{1,40}$/),
  outcome: z.enum(["ok", "refused", "partial", "error"]),
  rows: z.number().int().min(0).default(0),
  detail: z.string().max(DETAIL_MAX).optional(),
});
export type JobOutcome = z.infer<typeof JobOutcome>;

export const statusOf = (o: JobOutcome["outcome"]): JobHealth["status"] =>
  o === "ok" ? "ok" : o === "refused" || o === "partial" ? "skipped" : "red";
export const colourOf = (h: JobHealth | null): Colour =>
  !h ? "unknown" : h.status === "ok" ? "green" : h.status === "skipped" ? "amber" : "red";

export async function recordJobResult(
  c: Where,
  o: JobOutcome,
  github?: GithubBot | null,
): Promise<{ status: JobHealth["status"]; issue: number | null }> {
  const before = await readHealth(c, o.job).catch(() => null);
  const status = statusOf(o.outcome);
  await writeHealth(c, o.job, {
    status,
    rows: o.rows,
    at: istText(c.now()),
    ...(o.detail ? { detail: o.detail } : {}),
  });
  if (GROUPS[o.job]?.group === "morning")
    await pruneHealth(c, istText(c.now())).catch(() => undefined);
  let issue: number | null = null;
  // One issue per episode: a red that follows a red stays quiet.
  if (status === "red" && before?.status !== "red" && github)
    issue = await github
      .openIssue({
        repo: PRIVATE_REPO,
        title: `Job ${o.job} failed`.slice(0, 120),
        body: `${o.detail ?? "no detail"}\n\nReported ${istText(c.now())}. One issue per episode; it stays quiet until the Job is not red and fails again.`,
        labels: ["job-red"],
      })
      .catch(() => null);
  return { status, issue };
}

export type HealthLine = { job: string; colour: Colour; text: string };

/** The day's Job health for the morning email, in the order given; a Job with no result yet is "unknown". */
export async function jobHealthLines(c: Where, jobs: readonly string[]): Promise<HealthLine[]> {
  return Promise.all(
    jobs.map(async (job) => {
      const h = await readHealth(c, job).catch(() => null);
      const colour = colourOf(h);
      const text = !h
        ? "no result yet"
        : `${h.status === "ok" ? "ok" : h.status === "skipped" ? "skipped" : "FAILED"}, ${h.rows} rows, ${h.at}${h.detail ? `: ${h.detail}` : ""}`;
      return { job, colour, text };
    }),
  );
}

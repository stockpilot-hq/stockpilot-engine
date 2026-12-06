// Admin's Jobs: the registry's Jobs (config/jobs.json), each with the health summary it last posted (KV, no database row),
// and Try again, which dispatches run.yml for one of them. A Job that is not in the registry is neither shown nor started.
import type { AdminJob } from "@stockpilot/contract";
import type { GithubBot } from "../../../adapters/src/github";
import registry from "../../../config/jobs.json";
import { type Ctx, istText } from "../app";
import { kvOf, readHealth } from "../controls/controls";
import { ENGINE_REPO, RUN_WORKFLOW } from "../schedule/dispatch";

const REQUESTED = "requested:";
/** A request outlives a day at most: a Job that never answers stops showing as requested. */
const REQUESTED_TTL = 86_400;

const GROUPS = registry as Record<string, { group: string }>;
export const isRegistered = (job: string) => Object.hasOwn(GROUPS, job);

async function requestedAt(ctx: Ctx, job: string): Promise<string | null> {
  return (
    (await kvOf(ctx)
      ?.get(`${REQUESTED}${job}`)
      .catch(() => null)) ?? null
  );
}

export async function adminJobs(ctx: Ctx): Promise<AdminJob[]> {
  return Promise.all(
    Object.entries(GROUPS).map(async ([job, { group }]) => {
      const [h, asked] = await Promise.all([
        readHealth(ctx, job).catch(() => null),
        requestedAt(ctx, job),
      ]);
      return {
        job,
        group,
        status: h?.status ?? "none",
        rows: h?.rows ?? null,
        at: h?.at ?? null,
        detail: h?.detail ?? null,
        // Newer than the Job's last word: the request is still open.
        requested_at: asked && (!h || Date.parse(asked) > Date.parse(h.at)) ? asked : null,
      };
    }),
  );
}

/** Dispatch run.yml for a registry Job and remember that it was asked for. False when the Job is not in the registry. */
export async function requestJob(ctx: Ctx, bot: GithubBot, job: string): Promise<boolean> {
  if (!isRegistered(job)) return false;
  await bot.dispatchWorkflow({
    repo: ENGINE_REPO,
    workflow: RUN_WORKFLOW,
    ref: "main",
    inputs: { jobs: job },
  });
  await kvOf(ctx)?.put(`${REQUESTED}${job}`, istText(ctx.now()), { expirationTtl: REQUESTED_TTL });
  return true;
}

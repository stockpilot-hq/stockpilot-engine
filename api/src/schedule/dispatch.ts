// Starting a Job by `workflow_dispatch`: the one way the app starts one, when a person presses a button.
// Nothing here runs on a timer (v3.2, #297). The unique job key decides "once": the row is inserted first and only the insert that won dispatches.
import type { GithubBot } from "../../../adapters/src/github";
import { istText } from "../app";
import type { Core, JobRow } from "../jobs/runtime";

export const ENGINE_REPO = "stockpilot-hq/stockpilot-engine";
/** Every registered Job that a button starts runs in this workflow, named in its `jobs` input (config/jobs.json). */
export const REGISTERED_JOBS_WORKFLOW = "morning.yml";
export const PRIVATE_REPO = "stockpilot-hq/stockpilot";
/** Button Jobs whose workflow is not `<kind>.yml` in the engine repo. `documents` (Refresh) runs privately. */
export const BUTTON_JOBS: Record<string, { repo: string; workflow: string }> = {
  documents: { repo: PRIVATE_REPO, workflow: "documents.yml" },
};

export type DispatchDeps = {
  github: GithubBot;
  /** The workflow file that runs a kind (default: the registry workflow, morning.yml). */
  workflowFor?: (kind: string) => string;
  ref?: string;
};
export async function dispatchJob(
  deps: Pick<DispatchDeps, "github" | "workflowFor" | "ref">,
  job: Pick<JobRow, "kind" | "subject" | "day" | "range_from" | "range_to">,
): Promise<void> {
  const button = BUTTON_JOBS[job.kind];
  await deps.github.dispatchWorkflow({
    repo: button?.repo ?? ENGINE_REPO,
    workflow: button?.workflow ?? (deps.workflowFor ?? (() => REGISTERED_JOBS_WORKFLOW))(job.kind),
    ref: deps.ref ?? "main",
    inputs: {
      jobs: job.kind,
      subject: job.subject,
      day: job.day,
      from: job.range_from,
      to: job.range_to,
    },
  });
}

/** Queue a Job's key if it has none. True when this call created it (and so must dispatch it). */
export async function queueJob(
  core: Core,
  job: { kind: string; subject: string; day: string; from?: string; to?: string },
): Promise<boolean> {
  const now = istText(core.now());
  const r = await core.d1
    .prepare(
      `insert or ignore into job_runs (key, kind, subject, day, status, range_from, range_to, queued_at)
       values (?, ?, ?, ?, 'queued', ?, ?, ?)`,
    )
    .bind(
      `${job.kind}|${job.subject}|${job.day}`,
      job.kind,
      job.subject,
      job.day,
      job.from ?? job.day,
      job.to ?? job.from ?? job.day,
      now,
    )
    .run();
  return r.meta.changes > 0;
}

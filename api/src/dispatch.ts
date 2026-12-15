// Starting a Job: the Worker dispatches a GitHub workflow when a person presses a button. There is no queue and no run record;
// the workflow's own concurrency group runs one at a time, and the Job reports how it ended to Admin's health (a database row).
import type { GithubBot } from "../../adapters/src/github";

export const ENGINE_REPO = "stockpilot-hq/stockpilot-engine";
export const PRIVATE_REPO = "stockpilot-hq/stockpilot";
/** The one workflow every Job starts from (ADR 0026 B2). */
export const RUN_WORKFLOW = "run.yml";

/** Dispatch `run.yml` for a Job or group named in `config/jobs.json`; `subject` is a Job's subject (Analyse: the symbol; Documents: the upload id). */
export async function startRun(
  github: GithubBot,
  run: { jobs: string; subject?: string },
): Promise<void> {
  await github.dispatchWorkflow({
    repo: ENGINE_REPO,
    workflow: RUN_WORKFLOW,
    ref: "main",
    inputs: { jobs: run.jobs, ...(run.subject ? { subject: run.subject } : {}) },
  });
}

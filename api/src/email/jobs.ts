// The Jobs the morning run starts: the `morning` group of the Job registry (config/jobs.json), in registry order.
// The owner's copy of the email lists the ones that did not run well.
import registry from "../../../config/jobs.json";

export const MORNING_JOBS: string[] = Object.entries(registry as Record<string, { group: string }>)
  .filter(([, job]) => job.group === "morning")
  .map(([name]) => name);

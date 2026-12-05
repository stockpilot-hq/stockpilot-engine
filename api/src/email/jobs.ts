// The Jobs the morning run (.github/workflows/morning.yml) starts: the `morning` group of the Job registry, in its order
// (the registry lists a Job after the Jobs it follows). The owner's copy of the email lists the ones that did not run well.
import registry from "../../../config/jobs.json";

export const MORNING_JOBS: readonly string[] = Object.entries(registry)
  .filter(([, job]) => job.group === "morning")
  .map(([name]) => name);

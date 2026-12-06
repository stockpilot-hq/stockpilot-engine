import { z } from "zod";
import registry from "../../../config/jobs.json";
import { IstTime } from "./time";

/** Job kinds: the Jobs in the registry (config/jobs.json), nothing else. A new Job is added there and gets its kind here. */
const KINDS = Object.keys(registry) as [keyof typeof registry, ...(keyof typeof registry)[]];
export const JobKind = z.enum(KINDS);
export type JobKind = z.infer<typeof JobKind>;

export const JobStatus = z.enum(["queued", "running", "done", "failed"]);

export const Job = z.object({
  id: z.string(),
  kind: JobKind,
  asked_by: z.enum(["owner", "father", "system"]),
  status: JobStatus,
  result: z.string().nullable(),
  error: z.string().nullable(),
  error_bn: z.string().nullable(),
  created_at: IstTime,
  started_at: IstTime.nullable(),
  finished_at: IstTime.nullable(),
});
export type Job = z.infer<typeof Job>;

/** A writer appends progress lines and never edits one; seq starts at 1 with no gaps. */
export const ProgressLine = z.object({
  run_id: z.string(),
  seq: z.number().int().min(1),
  at: IstTime,
  state: z.enum(["info", "ok", "fail"]),
  text: z.string(),
  text_bn: z.string().nullable(),
});
export type ProgressLine = z.infer<typeof ProgressLine>;

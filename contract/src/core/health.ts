import { z } from "zod";
import { IstTime } from "./time";

/** Every part that must beat. A part that is missing from this list is not watched. */
export const PARTS = ["worker", "job.ping"] as const;
export type Part = (typeof PARTS)[number];

export const Colour = z.enum(["green", "amber", "red"]);
export type Colour = z.infer<typeof Colour>;

export const HealthPart = z.object({
  part: z.string(),
  status: Colour,
  version: z.string().nullable(),
  last_beat: IstTime.nullable(),
  last_success: IstTime.nullable(),
  error: z.string().nullable(),
  next_expected_by: IstTime.nullable(),
  overdue: z.boolean(),
});
export type HealthPart = z.infer<typeof HealthPart>;

/** Behind the health secret header: every part's colour and the running version. */
export const HealthResponse = z.object({
  at: IstTime,
  version: z.string(),
  overall: Colour,
  parts: z.array(HealthPart),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

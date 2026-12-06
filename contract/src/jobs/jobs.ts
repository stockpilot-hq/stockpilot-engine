import { z } from "zod";
import { JobKind } from "../core/jobs";

/** The model gate: a Job asks before spending a model call, and stores the answer after. */
export const ModelClaimRequest = z.object({
  kind: JobKind,
  model: z.string().min(1),
  /** sha256 of the brief, computed by the caller. */
  brief_hash: z.string().min(1).max(200),
});
export const ModelAnswerRequest = ModelClaimRequest.extend({ answer: z.string() });

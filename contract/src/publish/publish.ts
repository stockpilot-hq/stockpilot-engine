import { z } from "zod";
import { IsoDate, IstTime } from "../core/time";

/** The one file a big dataset publishes per run: its name carries the first 12 hex digits of its sha256. */
export const PublishedFile = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*\.[0-9a-f]{12}\.json$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  rows: z.number().int().min(0),
});

/** The end of a run (ADR 0011): its Parts (or its file) are already stored under the run id; this moves the dataset's run
 * record to it when the run's checks pass. The door takes Parts and files only; no row is published. */
export const PublishFinishRequest = z.object({
  dataset: z.string().min(1),
  run_id: z.string().min(1),
  /** Where the data came from, when it was fetched and what date it describes: kept in the run record's summary. */
  source: z.string().min(1),
  fetched_at: IstTime,
  as_of: z.union([IsoDate, IstTime]),
  /** Rows the run holds (the Job counts them), for a dataset published as Parts. A file dataset says it in `file.rows`. */
  rows: z.number().int().min(0).optional(),
  file: PublishedFile.optional(),
  /** Rows the Job held back, so the threshold still applies. */
  held_back: z.number().int().min(0).optional(),
  /** The run's own summary (a night's calls written, the history window): kept in the run record, read by `/api/data`. */
  summary: z.record(z.string(), z.unknown()).optional(),
});
export const PublishFinishResponse = z.object({
  published: z.boolean(),
  run_id: z.string(),
  reason: z.string().nullable(),
  /** The run screens are served now, with its date. */
  serving: z.object({ run_id: z.string(), as_of: z.string() }).nullable(),
});

/** What a pane or screen reads for one dataset: the current run's rows (or its file) with the run's date. */
export const DatasetAnswer = z.object({
  dataset: z.string(),
  run_id: z.string().nullable(),
  as_of: z.string().nullable(),
  published_at: z.string().nullable(),
  rows: z.array(z.unknown()),
  file: z.string().nullable(),
  summary: z.record(z.string(), z.unknown()),
});

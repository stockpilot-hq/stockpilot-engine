import { z } from "zod";

/** A file is at most 10 MB, sent in chunks of at most 500 KB, so at most 20 chunk rows (25 is the cap the Job reads). */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
export const UPLOAD_CHUNK_BYTES = 500 * 1024;
export const UPLOAD_MAX_CHUNKS = 25;
/** Longest base64 text of one chunk (500 KB of bytes is 4/3 as many letters). */
export const UPLOAD_CHUNK_TEXT = Math.ceil(UPLOAD_CHUNK_BYTES / 3) * 4;
export const UPLOAD_EXTENSIONS = ["pdf", "xlsx", "csv"] as const;

const UploadId = z.string().regex(/^[a-z0-9-]{8,40}$/);

/** One piece of one file, sent by the page (POST /api/documents). The last piece to arrive starts the reading. */
export const UploadPost = z.object({
  id: UploadId,
  name: z.string().min(1).max(200),
  seq: z
    .number()
    .int()
    .min(0)
    .max(UPLOAD_MAX_CHUNKS - 1),
  total: z.number().int().min(1).max(UPLOAD_MAX_CHUNKS),
  data: z.string().max(UPLOAD_CHUNK_TEXT),
});
export type UploadPost = z.infer<typeof UploadPost>;

export const UploadState = z.enum(["waiting", "reading", "done", "failed"]);
export type UploadState = z.infer<typeof UploadState>;

/** What a read found, counts only: the kind of document, trades or lots found, and how many were already there. */
export const UploadCounts = z.object({
  kind: z.string(),
  found: z.number().int().min(0),
  already: z.number().int().min(0),
  stored: z.boolean(),
});
export type UploadCounts = z.infer<typeof UploadCounts>;

/** `message` is a reason code the page turns into words (password, unknown, empty, broken), or null. */
export const UploadStatus = z.object({
  id: UploadId,
  state: UploadState,
  message: z.string().nullable(),
  counts: UploadCounts.nullable(),
});
export type UploadStatus = z.infer<typeof UploadStatus>;

/** The Job asks the signed door for one piece of a file. */
export const UploadChunkRequest = z.object({ id: UploadId, seq: z.number().int().min(0) });
export const UploadChunkResponse = z.object({
  total: z.number().int().min(0),
  data: z.string().nullable(),
});

/** The Job ends an upload: its state, reason and counts. The pieces are deleted in the same step. */
export const UploadFinish = z.object({
  id: UploadId,
  state: z.enum(["done", "failed"]),
  message: z.string().max(200).nullable(),
  counts: UploadCounts.nullable(),
});
export const UploadFinishResponse = z.object({ ok: z.literal(true) });

/** The one read the Upload section polls. */
export const documentRoutes = {
  status: { path: "/api/documents/:id", response: UploadStatus },
} as const;

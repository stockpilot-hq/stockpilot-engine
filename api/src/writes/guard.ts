// Which writes can wait. Past NON_URGENT_WRITE_LIMIT rows in a day the app refuses these: a Job re-run, the preview
// rehearsal, a refill of stored series. Everything else (sign-in, Sync, publishing, heartbeats, the morning Jobs,
// people's own stars and notes) keeps working until the database's own limit.

const NON_URGENT_PATHS = new Set([
  "/api/previewseed/reseed",
  "/api/stocks/series",
  "/api/admin/retry",
  "/api/admin/recompute",
]);

/** True for a request that writes and can wait. Reads the body of a Job's begin call (a clone: the route still gets it). */
export async function nonUrgent(req: Request): Promise<boolean> {
  if (req.method === "GET" || req.method === "HEAD") return false;
  const path = new URL(req.url).pathname;
  if (NON_URGENT_PATHS.has(path)) return true;
  if (path === "/api/job/press" || path === "/api/job/begin") {
    try {
      const b = (await req.clone().json()) as { rerun?: unknown };
      return b?.rerun === true;
    } catch {
      return false;
    }
  }
  return false;
}

// The free D1 daily limit. The App marks its answer with this header; the front door's automatic hold looks for it.
export const DB_LIMIT_HEADER = "x-sp-db-limit";

/** True for D1's "daily limit reached" errors (reads or writes). Other errors are not the limit. */
export function isDbLimit(err: unknown): boolean {
  const text =
    err instanceof Error
      ? `${err.message} ${(err as { cause?: unknown }).cause ?? ""}`
      : String(err);
  return /D1.*\b(daily|limit|quota)\b|\b(daily|limit|quota)\b.*D1|reached its .*limit/i.test(text);
}

/** What a database-only feature says while the database refuses (the daily limit resets at 5:30 am IST). */
export const PAUSED_TEXT = "Some data is paused until 5:30 am";

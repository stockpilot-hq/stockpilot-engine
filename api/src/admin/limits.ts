// Admin's Limits card: today's Cloudflare use against the free daily limits, the time to their reset and the model calls
// the Jobs reported today. The analytics read is kept in Worker memory for 10 minutes: no D1 row and no KV key is written.
import type { AdminLimits } from "@stockpilot/contract";
import { istDay } from "@stockpilot/contract";
import registry from "../../../config/jobs.json";
import type { Ctx } from "../app";
import { writeDoor } from "../screenstore/door";
import { readHealth } from "./healthtable";
import { readCloudflareUsage, type Usage } from "./monitor-usage";

export const LIMIT_CACHE_MS = 600_000;
/** Cloudflare's free daily limits: KV reads, D1 rows read and written. */
const LIMITS = { kvReads: 100_000, rowsRead: 5_000_000, rowsWritten: 100_000 };
const DAY_MS = 86_400_000;

export type UsageCache = { at: number; usage: Usage } | null;
export type LimitsReader = { read(ctx: Ctx): Promise<AdminLimits> };

const MODEL_JOBS = Object.entries(registry as Record<string, { environment?: string }>)
  .filter(([, j]) => j.environment === "models")
  .map(([name]) => name);

/** Rows the model Jobs reported in today's runs (their health summaries; a Job that last ran earlier counts none). */
async function modelCallsToday(ctx: Ctx): Promise<number> {
  const day = istDay(ctx.now());
  const health = await Promise.all(MODEL_JOBS.map((j) => readHealth(ctx, j).catch(() => null)));
  return health.reduce(
    (n, h) => (h?.status === "ok" && h.at.slice(0, 10) === day ? n + h.rows : n),
    0,
  );
}

const meter = (used: number, limit: number) => ({ used, limit });

/** A Limits reader whose analytics answer is held for 10 minutes (a failed read is not held). */
export function limitsReader(f: typeof fetch = (...a) => fetch(...a)): LimitsReader {
  let cache: UsageCache = null;
  return {
    async read(ctx) {
      const now = ctx.now();
      const utcMidnight = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
      const resets = Math.ceil((utcMidnight.getTime() + DAY_MS - now.getTime()) / 60_000);
      let usage: Usage | null = null;
      if (cache && now.getTime() - cache.at < LIMIT_CACHE_MS) usage = cache.usage;
      else {
        try {
          usage = await readCloudflareUsage(ctx.env as never, now, f, utcMidnight);
          cache = { at: now.getTime(), usage };
        } catch {
          cache = null;
        }
      }
      const door = await writeDoor(ctx).usage();
      return {
        available: usage !== null,
        kv_reads: usage && meter(usage.kvReads, LIMITS.kvReads),
        // KV writes are the write door's own count (a database read), so they show even when analytics cannot be read.
        kv_writes: meter(door.used, door.limit),
        kv_writes_by_kind: [...door.byKind].sort((a, b) => b.used - a.used),
        d1_rows_read: usage && meter(usage.rowsRead, LIMITS.rowsRead),
        d1_rows_written: usage && meter(usage.rowsWritten, LIMITS.rowsWritten),
        resets_in_minutes: resets,
        model_calls: await modelCallsToday(ctx),
      };
    },
  };
}

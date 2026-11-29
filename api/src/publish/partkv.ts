// The second place of every Part (#256). Parts live in the database, so a real daily limit refuses their reads too.
// When a Part is published it is also put in the controls KV under `part:<dataset>/<part>`; a Part read the database
// refuses is answered from that copy. Only shared daily datasets are Parts, so no per-person data ever gets here.
//
// KV allows 1,000 puts a day. Part copies and Job health puts share 30% of it: `kvputs:<UTC day>` (KV's day turns at
// 00:00 UTC, which is 5:30 am IST) counts both, and a batch that would pass the cap puts its largest Parts first and
// skips the rest. A KV failure never fails a publish: the copy is a convenience, the database is the truth.
import { CONTROL_KEYS, KV_DAILY_PUTS, PARTS_KV_SHARE } from "@stockpilot/contract";
import type { Ctx } from "../app";
import { type KvLike, kvOf } from "../controls/controls";

type Where = Pick<Ctx, "env" | "now">;

export const PUT_CAP = Math.floor(KV_DAILY_PUTS * PARTS_KV_SHARE);
const countKey = (c: Where) =>
  `${CONTROL_KEYS.putCountPrefix}${c.now().toISOString().slice(0, 10)}`;
const partKey = (dataset: string, part: string) => `${CONTROL_KEYS.partPrefix}${dataset}/${part}`;

/** Puts used so far today by Part copies and health writes (both count their own count-put). */
async function usedToday(kv: KvLike, c: Where): Promise<number> {
  try {
    const n = (JSON.parse((await kv.get(countKey(c))) ?? "{}") as { used?: unknown }).used;
    return typeof n === "number" && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Record `n` more puts (the count's own put included by the caller). Best effort. */
async function addUsed(kv: KvLike, c: Where, before: number, n: number): Promise<void> {
  try {
    await kv.put(countKey(c), JSON.stringify({ used: before + n }));
  } catch {
    // the count is lost for this write; the next one starts from what KV holds
  }
}

/** A Job health put happened (or is about to): count it with the count's own put. */
export async function noteHealthPut(c: Where): Promise<void> {
  const kv = kvOf(c);
  if (kv) await addUsed(kv, c, await usedToday(kv, c), 2);
}

export type KvPart<T = unknown> = { run_id: string; at: string; body: T };

/** Copy changed Parts of one run to KV, the largest first, as many as today's share of puts allows. `bodies` are the
 * Parts' JSON text. Returns how many were put. */
export async function putParts(
  c: Where,
  dataset: string,
  runId: string,
  bodies: { part: string; body: string }[],
): Promise<number> {
  const kv = kvOf(c);
  if (!kv || !bodies.length) return 0;
  const used = await usedToday(kv, c);
  const room = Math.max(0, PUT_CAP - used - 1); // one put is kept for the count itself
  const chosen = [...bodies].sort((a, b) => b.body.length - a.body.length).slice(0, room);
  if (!chosen.length) return 0;
  const at = c.now().toISOString();
  let put = 0;
  for (const p of chosen) {
    try {
      await kv.put(
        partKey(dataset, p.part),
        `{"run_id":${JSON.stringify(runId)},"at":${JSON.stringify(at)},"body":${p.body}}`,
      );
      put++;
    } catch {
      // KV unreachable: the database copy stands
    }
  }
  await addUsed(kv, c, used, put + 1);
  return put;
}

/** The KV copy of one Part, or null (no KV bound, no copy, or an unreadable one). */
export async function kvPart<T = unknown>(
  c: Where,
  dataset: string,
  part: string,
): Promise<KvPart<T> | null> {
  const kv = kvOf(c);
  if (!kv) return null;
  try {
    const raw = await kv.get(partKey(dataset, part));
    if (!raw) return null;
    const e = JSON.parse(raw) as KvPart<T>;
    return typeof e?.run_id === "string" && typeof e.at === "string" ? e : null;
  } catch {
    return null;
  }
}

/** The dataset's last good run as far as KV knows it: its `all` Part (small datasets) or its `meta` Part (per-stock
 * datasets), which every published run has. */
export async function kvHead(c: Where, dataset: string): Promise<KvPart | null> {
  return (await kvPart(c, dataset, "all")) ?? (await kvPart(c, dataset, "meta"));
}

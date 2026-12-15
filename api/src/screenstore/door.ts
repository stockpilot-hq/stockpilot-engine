// The write door (ADR 0029): the only code that writes Workers KV. It counts the writes that land per quota day (Cloudflare
// resets at 00:00 UTC) and key kind in D1, so counting spends no KV write, and it holds low-priority keys as the day fills.
import {
  CONTROL_KEYS,
  isPointerKey,
  isScreenKey,
  type KvKind,
  overlayPointerKey,
  RUN_POINTER_KEY,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { type KvNamespace, screenStoreOf } from "./store";

/** Cloudflare's free KV writes a day. */
export const KV_WRITE_LIMIT = 1_000;
/** The request key prefix (Admin's Try again). */
export const REQUEST_PREFIX = "requested:";

/** The share of the limit past which a kind is held; null: never held. The one place a key kind chooses its priority. */
export const HELD_PAST: Record<KvKind, number | null> = {
  pointer: null,
  today: null,
  bundle: null,
  flag: null,
  request: null,
  screen: 0.85,
  shard: 0.85,
  calls: 0.7,
  archive: 0.5,
};

const overlayKind = (name: string): KvKind =>
  name === "calls" || name.startsWith("call.")
    ? "calls"
    : name.startsWith("news.") || name === "news-days"
      ? "archive"
      : "screen";

/** The kind of a store key: what decides its priority and the line it shows on Admin's Limits card. */
export function keyKind(key: string): KvKind {
  if (key.startsWith(CONTROL_KEYS.flagPrefix)) return "flag";
  if (key.startsWith(REQUEST_PREFIX)) return "request";
  if (key === RUN_POINTER_KEY) return "pointer";
  if (isPointerKey(key)) return overlayKind(key.slice(overlayPointerKey("").length));
  if (isScreenKey(key)) {
    const name = key.split(":")[2] as string;
    return name === "today" || name === "bundle"
      ? name
      : /^stock-\d+$/.test(name)
        ? "shard"
        : "screen";
  }
  return "screen";
}

export type DoorAnswer = { written: string } | { refused: string; kind: KvKind };
export type DoorUsage = { used: number; limit: number; byKind: { kind: KvKind; used: number }[] };

type Where = Pick<Ctx, "env" | "d1" | "now">;
const quotaDay = (now: Date) => now.toISOString().slice(0, 10);

export function writeDoor(ctx: Where) {
  const day = () => quotaDay(ctx.now());

  async function usage(): Promise<DoorUsage> {
    const rows = (await ctx.d1
      .prepare("select kind, n from kv_writes where day = ? order by kind")
      .bind(day())
      .all()) as { results: { kind: KvKind; n: number }[] };
    const byKind = rows.results.map((r) => ({ kind: r.kind, used: r.n }));
    return { used: byKind.reduce((s, r) => s + r.used, 0), limit: KV_WRITE_LIMIT, byKind };
  }

  /** Write `body` at `key` unless its kind is held at today's count. A held write is an answer, not an error. */
  async function put(
    key: string,
    body: string,
    opts: { expirationTtl?: number } = {},
  ): Promise<DoorAnswer> {
    const kind = keyKind(key);
    const share = HELD_PAST[kind];
    if (share !== null && (await usage()).used + 1 > share * KV_WRITE_LIMIT)
      return { refused: key, kind };
    if (kind === "flag" || kind === "request") {
      const kv = (ctx.env as { CONTROLS?: KvNamespace }).CONTROLS;
      if (!kv) throw new Error("controls store (KV) is not bound");
      await kv.put(key, body, opts);
    } else await screenStoreOf(ctx).put(key, body);
    await ctx.d1
      .prepare(
        "insert into kv_writes (day, kind, n) values (?, ?, 1) on conflict(day, kind) do update set n = n + 1",
      )
      .bind(day(), kind)
      .run();
    return { written: key };
  }

  return { put, usage };
}

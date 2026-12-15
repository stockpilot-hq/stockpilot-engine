// The model gate: an answer cache keyed by brief, model and day. A repeat brief costs nothing.
// How many calls a run makes is bounded by the Job that makes them, not here.
import { istDay, istText } from "@stockpilot/contract";
import type { Ctx } from "../app";

type Core = Pick<Ctx, "d1" | "now">;

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export async function cacheKey(kind: string, model: string, brief: string, day: string) {
  const data = new TextEncoder().encode(`${kind}\n${model}\n${brief}\n${day}`);
  return hex(await crypto.subtle.digest("SHA-256", data));
}

export type Claim = { cached: true; answer: string } | { cached: false };

export async function claimModel(
  ctx: Core,
  a: { kind: string; model: string; brief: string },
): Promise<Claim> {
  const hit = (await ctx.d1
    .prepare("select answer from model_cache where key = ?")
    .bind(await cacheKey(a.kind, a.model, a.brief, istDay(ctx.now())))
    .first()) as { answer: string } | null;
  return hit ? { cached: true, answer: hit.answer } : { cached: false };
}

export async function storeAnswer(
  ctx: Core,
  a: { kind: string; model: string; brief: string; answer: string },
) {
  const day = istDay(ctx.now());
  await ctx.d1
    .prepare(
      "insert or replace into model_cache (key, kind, day, answer, at) values (?, ?, ?, ?, ?)",
    )
    .bind(await cacheKey(a.kind, a.model, a.brief, day), a.kind, day, a.answer, istText(ctx.now()))
    .run();
  // Yesterday's answers are never read again (the key carries the day).
  await ctx.d1.prepare("delete from model_cache where day < ?").bind(day).run();
}

// Controls live in KV (ADR 0011): the flags and each Job's health. A database outage can then still show a banner.
import { CONTROL_KEYS, type JobHealth, JobHealth as JobHealthSchema } from "@stockpilot/contract";
import type { Ctx } from "../app";

/** The two calls of a Workers KV namespace that the controls use; a `Map`-backed one stands in elsewhere. */
export type KvLike = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
};
export const memoryKv = (): KvLike => {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => void m.set(k, v),
  };
};

type Where = Pick<Ctx, "env">;
export const kvOf = (c: Pick<Ctx, "env">): KvLike | undefined =>
  (c.env as { CONTROLS?: KvLike }).CONTROLS;

const FLAGS_KEY = `${CONTROL_KEYS.flagPrefix}all`;

type FlagMap = Record<string, boolean>;
const parseFlags = (raw: string | null): FlagMap => {
  if (raw === null) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as FlagMap) : {};
  } catch {
    return {};
  }
};

/** Every flag, from KV. No store bound (Node without one) or a KV failure reads as no flag set. */
export async function getFlags(c: Where): Promise<FlagMap> {
  try {
    const kv = kvOf(c);
    return kv ? parseFlags(await kv.get(FLAGS_KEY)) : {};
  } catch {
    return {};
  }
}

/** Set a flag in KV, the only place flags live. Throws when KV is not bound or refuses the write. */
export async function setFlag(c: Where, key: string, enabled: boolean): Promise<void> {
  const kv = kvOf(c);
  if (!kv) throw new Error("controls store (KV) is not bound");
  const current = parseFlags(await kv.get(FLAGS_KEY));
  await kv.put(FLAGS_KEY, JSON.stringify({ ...current, [key]: enabled }));
}

/** A Job's own result, written when it ends (spec 194 D16). Held in KV only: a database outage must not hide it. */
export async function writeHealth(c: Where, job: string, h: JobHealth): Promise<void> {
  const kv = kvOf(c);
  if (!kv) throw new Error("controls store (KV) is not bound");
  await kv.put(`${CONTROL_KEYS.healthPrefix}${job}`, JSON.stringify(JobHealthSchema.parse(h)));
}
export async function readHealth(c: Where, job: string): Promise<JobHealth | null> {
  const raw = await kvOf(c)?.get(`${CONTROL_KEYS.healthPrefix}${job}`);
  if (!raw) return null;
  const p = JobHealthSchema.safeParse(JSON.parse(raw));
  return p.success ? p.data : null;
}

// The screen store port (ADR 0020): `put(key, bytes)` and `get(key)`, three adapters. Workers KV is live, D1 is the
// fallback when no namespace is bound, in-memory is the test fixture. The keys are made in contract/src/keys. Jobs write
// them; the Worker only reads.
import type { Ctx, D1Like } from "../app";

export type ScreenStore = {
  put(key: string, body: string): Promise<void>;
  get(key: string): Promise<string | null>;
};

export function memoryScreenStore(): ScreenStore {
  const m = new Map<string, string>();
  return {
    put: async (k, v) => void m.set(k, v),
    get: async (k) => m.get(k) ?? null,
  };
}

/** The two calls of a Workers KV namespace (screens, flags and requests all go through this one helper type). */
export type KvNamespace = {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
};
/** A `Map`-backed namespace: the test fixture and the local stand-in. */
export const memoryKv = (): KvNamespace => {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    put: async (k, v) => void m.set(k, v),
  };
};
export function kvScreenStore(kv: KvNamespace): ScreenStore {
  return { put: (k, v) => kv.put(k, v), get: (k) => kv.get(k) };
}

export function d1ScreenStore(d1: D1Like): ScreenStore {
  return {
    put: async (k, v) => {
      await d1
        .prepare(
          "insert into screen_store (key, body) values (?, ?) on conflict(key) do update set body = excluded.body",
        )
        .bind(k, v)
        .run();
    },
    get: async (k) => {
      const row = (await d1
        .prepare("select body from screen_store where key = ?")
        .bind(k)
        .first()) as {
        body: string;
      } | null;
      return row?.body ?? null;
    },
  };
}

/** The store this Worker uses: the bound KV namespace (`SCREENS`), else D1. */
export function screenStoreOf(ctx: Pick<Ctx, "env" | "d1">): ScreenStore {
  const kv = (ctx.env as { SCREENS?: KvNamespace }).SCREENS;
  return kv ? kvScreenStore(kv) : d1ScreenStore(ctx.d1);
}

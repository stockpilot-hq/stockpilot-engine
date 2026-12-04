// Serving a screen payload (ADR 0019): one session check, one pointer-plus-Part read, ETag = content hash, 304 on a
// match, and a cache seam that takes the payload read to zero when it holds the answer.
import { type MarketPayload, payloadDataset } from "@stockpilot/contract";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Ctx } from "../app";
import { MeasuredD1 } from "../db/rowsread";
import { makeApp } from "../testkit";
import { type PayloadCache, payloadApp } from "./routes";

const HASH = "a".repeat(64);
const ENVELOPE: MarketPayload = {
  key: "market",
  as_of: "2026-11-20",
  built_at: "2026-11-20T20:00:00+05:30",
  hash: HASH,
  body: {
    version: 1,
    sections: {
      indices: {
        as_of: "2026-11-20",
        missing_days: [],
        breadth: { advances: 90, declines: 50, unchanged: 10 },
        indices: [
          {
            name: "Nifty 50",
            close: 25800.6,
            change_pct: 1.12,
            pe: 21.02,
            pb: 3.17,
            div_yield: 1.32,
          },
        ],
      },
    },
  },
};

async function withPayload(envelope: unknown | null = ENVELOPE) {
  const db = new MeasuredD1();
  const t = await makeApp({ now: () => new Date("2026-11-21T06:00:00Z"), db });
  await t.app.request("/api/ping"); // applies the migrations
  if (envelope) {
    const ds = payloadDataset("market");
    await db
      .prepare(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values (?,'r1',null,'2026-11-20','2026-11-20T20:00:00+05:30',1,null,'{}')",
      )
      .bind(ds)
      .run();
    await db
      .prepare("insert into parts (dataset, run_id, part, body) values (?,'r1','body',?)")
      .bind(ds, JSON.stringify(envelope))
      .run();
  }
  db.reset();
  return { ...t, db };
}

describe("GET /api/payload/:key", () => {
  it("answers the envelope with its hash as ETag, from one statement", async () => {
    const { app, db } = await withPayload();
    const res = await app.request("/api/payload/market");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(ENVELOPE);
    expect(res.headers.get("etag")).toBe(`"${HASH}"`);
    expect(db.log.length).toBeLessThanOrEqual(2); // a cold open: the session check plus the payload read
    expect(db.log.filter((s) => /parts/.test(s.sql))).toHaveLength(1);
  });

  it("answers 304 with no body when If-None-Match carries the hash", async () => {
    const { app } = await withPayload();
    const res = await app.request("/api/payload/market", {
      headers: { "if-none-match": `"${HASH}"` },
    });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
  });

  it("is 404 for an unknown key and empty-but-honest before the first run", async () => {
    const { app } = await withPayload(null);
    expect((await app.request("/api/payload/nothing")).status).toBe(404);
    const res = await app.request("/api/payload/market");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no payload published yet" });
  });
});

describe("the cache seam", () => {
  function fakeCache(): PayloadCache & { puts: number; hits: number } {
    const kept = new Map<string, Response>();
    return {
      puts: 0,
      hits: 0,
      async match(k) {
        const r = kept.get(k);
        if (r) this.hits++;
        return r?.clone();
      },
      async put(k, r) {
        this.puts++;
        kept.set(k, r.clone());
      },
    };
  }
  const withCache = async (cache: PayloadCache) => {
    const t = await withPayload();
    const ctx = {
      guard: { person: async (_c: unknown, next: () => Promise<void>) => next() },
      d1: t.db,
      now: () => new Date("2026-11-21T06:00:00Z"),
    };
    const app = new Hono().route("/", payloadApp(ctx as unknown as Ctx, cache));
    return { app, db: t.db };
  };

  it("the second open reads no payload row and says how long the answer may be reused", async () => {
    const cache = fakeCache();
    const { app, db } = await withCache(cache);
    const first = await app.request("/api/payload/market");
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=600",
    );
    expect(cache.puts).toBe(1);
    db.reset();
    const second = await app.request("/api/payload/market");
    expect(await second.json()).toEqual(ENVELOPE);
    expect(cache.hits).toBe(1);
    expect(db.log).toHaveLength(0); // 0 statements for the payload on a hit
  });
});

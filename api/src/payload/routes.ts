// GET /api/payload/:key (ADR 0019): the one read a screen makes. One session check (the guard), then one pointer-plus-Part
// read (`readCurrent`), or none when the cache holds the answer. ETag = the envelope's content hash; 304 on a match.
//
// Where the payload is kept is a measured choice (ADR 0019). `PAYLOAD_SERVING` is that choice. Until the measurement
// has run (`.github/workflows/measure.yml`), it is "parts": Parts straight from D1 with an ETag, no edge cache.
import {
  PAYLOAD_PART,
  PayloadKey,
  payloadDataset,
  StockSection,
  stockPart,
} from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readCurrent } from "../publish/parts";
import { probeApp } from "./probe";

/** "parts": Parts from D1, ETag only. "cache-api": Parts through the Cache API with a public max-age. */
export const PAYLOAD_SERVING: "parts" | "cache-api" = "parts";

export const CACHE_CONTROL_EDGE = "public, max-age=60, stale-while-revalidate=600";
export const CACHE_CONTROL_PARTS = "private, no-cache";

/** The cache the payload is served through: the Cache API's `caches.default` shape. */
export type PayloadCache = {
  match(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
};

type Envelope = { hash: string };

const STOCK_DATASET = "payload_stock";
const STOCK_SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;

const notModified = (etag: string, control: string) =>
  new Response(null, { status: 304, headers: { etag, "cache-control": control } });

export function payloadApp(ctx: Ctx, cache?: PayloadCache) {
  const app = new Hono();
  app.get("/api/payload/:key", ctx.guard.person, async (c) => {
    const key = PayloadKey.safeParse(c.req.param("key"));
    if (!key.success) return c.json({ error: "not found" }, 404);
    const control = cache ? CACHE_CONTROL_EDGE : CACHE_CONTROL_PARTS;
    const asked = c.req.header("if-none-match");
    const url = `https://payload.invalid/${key.data}`;

    const kept = await cache?.match(url);
    if (kept) {
      const etag = kept.headers.get("etag");
      return asked && etag === asked ? notModified(etag, control) : kept;
    }
    const found = await readCurrent<Envelope>(ctx, payloadDataset(key.data), PAYLOAD_PART);
    if (!found) return c.json({ error: "no payload published yet" }, 404);
    const etag = `"${found.body.hash}"`;
    if (asked === etag) return notModified(etag, control);
    const res = new Response(JSON.stringify(found.body), {
      headers: { "content-type": "application/json", etag, "cache-control": control },
    });
    await cache?.put(url, res.clone());
    return res;
  });

  // One section of one stock (the stock pane's header and chart): the Part named for the stock in the run the pointer
  // names. One pointer-plus-Part statement; the section's hash is the ETag.
  app.get("/api/payload/stock/:symbol/:section", ctx.guard.person, async (c) => {
    const section = StockSection.safeParse(c.req.param("section"));
    const symbol = c.req.param("symbol").toUpperCase();
    if (!section.success || !STOCK_SYMBOL.test(symbol)) return c.json({ error: "not found" }, 404);
    const found = await readCurrent<{ hash: string }>(
      ctx,
      STOCK_DATASET,
      stockPart(symbol, section.data),
    );
    if (!found) return c.json({ error: "no payload published yet" }, 404);
    const etag = `"${found.body.hash}"`;
    if (c.req.header("if-none-match") === etag) return notModified(etag, CACHE_CONTROL_PARTS);
    return new Response(JSON.stringify(found.body), {
      headers: { "content-type": "application/json", etag, "cache-control": CACHE_CONTROL_PARTS },
    });
  });
  return app;
}

/** The deployed seam: the Cache API where the measurement said it works, else none. */
export default function routes(ctx: Ctx) {
  const edge =
    PAYLOAD_SERVING === "cache-api"
      ? (globalThis as { caches?: { default?: PayloadCache } }).caches?.default
      : undefined;
  const app = payloadApp(ctx, edge);
  // The measurement probe (measure.yml): remove with probe.ts once ADR 0019 holds the numbers.
  app.route("/", probeApp((globalThis as { caches?: { default?: PayloadCache } }).caches?.default));
  return app;
}

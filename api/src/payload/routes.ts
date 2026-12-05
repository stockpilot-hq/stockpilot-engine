// GET /api/payload/:key (ADR 0019): the one read a screen makes. One session check (the guard), then one pointer-plus-Part
// read (`readCurrent`). ETag = the envelope's content hash; 304 on a match. Served from D1 Parts until the screen store
// (ADR 0020) replaces it.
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

export const CACHE_CONTROL_PARTS = "private, no-cache";

type Envelope = { hash: string };

const STOCK_DATASET = "payload_stock";
const STOCK_SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;

const notModified = (etag: string, control: string) =>
  new Response(null, { status: 304, headers: { etag, "cache-control": control } });

export function payloadApp(ctx: Ctx) {
  const app = new Hono();
  app.get("/api/payload/:key", ctx.guard.person, async (c) => {
    const key = PayloadKey.safeParse(c.req.param("key"));
    if (!key.success) return c.json({ error: "not found" }, 404);
    const control = CACHE_CONTROL_PARTS;
    const asked = c.req.header("if-none-match");

    const found = await readCurrent<Envelope>(ctx, payloadDataset(key.data), PAYLOAD_PART);
    if (!found) return c.json({ error: "no payload published yet" }, 404);
    const etag = `"${found.body.hash}"`;
    if (asked === etag) return notModified(etag, control);
    return new Response(JSON.stringify(found.body), {
      headers: { "content-type": "application/json", etag, "cache-control": control },
    });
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

export default (ctx: Ctx) => payloadApp(ctx);

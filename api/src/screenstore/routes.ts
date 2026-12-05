// The screen routes (ADR 0020, 0023). A screen lives at a run-keyed address and never changes, so it is cached for a
// year. The run pointer and the overlay pointers are tiny, `no-cache` with an ETag, so a warm open is a 304. Owner data
// (watchlist, holdings) never enters a shared screen: `/api/owner-data` is its own small call and the client filters.
import { Hono } from "hono";
import type { Ctx } from "../app";
import { latestHoldings } from "../portfolio/store";
import { overlayPointerKey, RUN_POINTER_KEY, screenKey, screenStoreOf } from "./store";

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const IMMUTABLE = "public, max-age=31536000, immutable";
const JSON_TYPE = "application/json";

const sha256Hex = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

export function screenStoreApp(ctx: Ctx) {
  const app = new Hono();
  const store = () => screenStoreOf(ctx);

  async function pointer(key: string, ifNoneMatch: string | undefined) {
    const body = await store().get(key);
    if (body === null)
      return new Response(JSON.stringify({ error: "not published yet" }), {
        status: 404,
        headers: { "content-type": JSON_TYPE },
      });
    const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
    const headers = { etag, "cache-control": "no-cache" };
    if (ifNoneMatch === etag) return new Response(null, { status: 304, headers });
    return new Response(body, { headers: { ...headers, "content-type": JSON_TYPE } });
  }

  app.get("/api/screen/:run/:name", ctx.guard.person, async (c) => {
    const run = c.req.param("run");
    const name = c.req.param("name");
    if (!TOKEN.test(run) || !TOKEN.test(name)) return c.json({ error: "not found" }, 404);
    const body = await store().get(screenKey(run, name));
    if (body === null) return c.json({ error: "not found" }, 404);
    return new Response(body, {
      headers: { "content-type": JSON_TYPE, "cache-control": IMMUTABLE },
    });
  });

  app.get("/api/pointer/run", ctx.guard.person, (c) =>
    pointer(RUN_POINTER_KEY, c.req.header("if-none-match")),
  );

  app.get("/api/pointer/overlay/:name", ctx.guard.person, (c) => {
    const name = c.req.param("name");
    if (!TOKEN.test(name)) return c.json({ error: "not found" }, 404);
    return pointer(overlayPointerKey(name), c.req.header("if-none-match"));
  });

  // What the client needs to filter a shared screen down to this owner: the symbols watched and held now.
  app.get("/api/owner-data", ctx.guard.person, async (c) => {
    const [{ results: watched }, rows] = await Promise.all([
      ctx.d1.prepare("select id from watchlist where kind = 'stock'").all() as Promise<{
        results: { id: string }[];
      }>,
      latestHoldings(ctx),
    ]);
    const held = [...new Set(rows.filter((r) => r.kind === "stock").map((r) => String(r.symbol)))];
    return c.json({ watched: watched.map((r) => r.id), held }, 200, {
      "cache-control": "private, no-cache",
    });
  });

  return app;
}

export default (ctx: Ctx) => screenStoreApp(ctx);

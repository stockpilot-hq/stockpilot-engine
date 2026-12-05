// The screen routes (ADR 0020, 0023). A screen lives at a run-keyed address and never changes, so it is cached for a
// year. The run pointer is tiny, `no-cache` with an ETag, so a warm open is a 304; an overlay is one bundle at its own pointer, cached 30 s. Owner data
// (watchlist, holdings) never enters a shared screen: `/api/owner-data` is its own small call and the client filters.
import { Hono } from "hono";
import { type Ctx, rawBody } from "../app";
import { latestHoldings } from "../portfolio/store";
import { overlayPointerKey, RUN_POINTER_KEY, screenKey, screenStoreOf } from "./store";

// What a Job may write: a screen at its run address, the run pointer, an overlay pointer.
const SCREEN_KEY = /^screen:[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const POINTER_KEY = /^pointer:(run|overlay:[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/;
const MAX_BODY = 5_000_000;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const IMMUTABLE = "public, max-age=31536000, immutable";
const JSON_TYPE = "application/json";
/** An overlay is cached for a short while by the browser; the client revalidates it by ETag after that. */
const OVERLAY_CACHE = "private, max-age=30";

const sha256Hex = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

export function screenStoreApp(ctx: Ctx) {
  const app = new Hono();
  const store = () => screenStoreOf(ctx);

  async function pointer(key: string, ifNoneMatch: string | undefined, cache = "no-cache") {
    const body = await store().get(key);
    if (body === null)
      return new Response(JSON.stringify({ error: "not published yet" }), {
        status: 404,
        headers: { "content-type": JSON_TYPE },
      });
    const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
    const headers = { etag, "cache-control": cache };
    if (ifNoneMatch === etag) return new Response(null, { status: 304, headers });
    return new Response(body, { headers: { ...headers, "content-type": JSON_TYPE } });
  }

  // The Job's write (signed, like the publish door): one key and its JSON text. The Job writes screens first and the run
  // pointer last, so a crash between them leaves the previous run served.
  app.post("/api/screens/put", ctx.guard.ingest, async (c) => {
    let req: { key?: unknown; body?: unknown };
    try {
      req = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const { key, body } = req;
    if (typeof key !== "string" || !(SCREEN_KEY.test(key) || POINTER_KEY.test(key)))
      return c.json({ error: "bad key" }, 400);
    if (typeof body !== "string" || body.length > MAX_BODY)
      return c.json({ error: "bad body" }, 400);
    try {
      JSON.parse(body);
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    await store().put(key, body);
    return c.json({ written: key });
  });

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
    return pointer(overlayPointerKey(name), c.req.header("if-none-match"), OVERLAY_CACHE);
  });

  // What the client needs to filter a shared screen down to this owner: the symbols watched and held now.
  app.get("/api/owner-data", ctx.guard.person, async (c) => {
    const [{ results: watched }, rows] = await Promise.all([
      ctx.d1.prepare("select id, isin from watchlist where kind = 'stock'").all() as Promise<{
        results: { id: string; isin: string | null }[];
      }>,
      latestHoldings(ctx),
    ]);
    const held = [...new Set(rows.filter((r) => r.kind === "stock").map((r) => String(r.symbol)))];
    // A screen carries each stock's ISIN and symbol; the client joins on the ISIN, so a rename keeps the star and the holding.
    const isins = (xs: (string | null | undefined)[]) => [
      ...new Set(xs.filter((x): x is string => !!x)),
    ];
    const body = {
      watched: watched.map((r) => r.id),
      held,
      watched_isins: isins(watched.map((r) => r.isin)),
      held_isins: isins(rows.filter((r) => r.kind === "stock").map((r) => r.isin as string | null)),
    };
    return c.json(body, 200, {
      "cache-control": "private, no-cache",
    });
  });

  return app;
}

export default (ctx: Ctx) => screenStoreApp(ctx);

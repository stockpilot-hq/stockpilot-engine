// What every screen route answers with (brief D12, D14). A successful JSON answer is kept in this isolate's memory,
// per person and URL, and gets a version tag; a request carrying that tag gets a 304. When the database refuses
// with its limit error, the last good answer is served instead of a 503, marked "data as of <time>" in a header.
// The contract types are untouched (D1): the time rides in `x-data-as-of`.
import type { Context, Next } from "hono";
import { DB_LIMIT_HEADER } from "../db/limit";
import { PAUSED_HEADER } from "../db/paused";

export const AS_OF_HEADER = "x-data-as-of";
const MAX_KEPT = 200;
/** A kept answer this young is trusted for a matching tag: the 304 is sent before the route runs, so it reads no
 * row (D12). The memory is per isolate: a write handled by another isolate, a Job or a publish does not clear it, so
 * a screen can be up to this long (plus the pointer's own 30 s) behind. It also answers before the auth guard, so an
 * expired session gets a body-less 304 for this long; no data is sent. */
const FRESH_MS = 30_000;
/** The routes one screen open calls (web/src/panes): Today, Holdings, Watchlist, Market & News, the Stock pane. */
const SCREEN_PATHS =
  /^\/api\/(today|watchlist|flags|portfolio\/(holdings|budget|mix|settings|trades)|stocks\/(info|[A-Za-z0-9._&-]+(\/chart)?)|facts\/[^/]+|calls\/[^/]+|market\/indices|news(\/stock\/[^/]+)?)$/;

type Kept = { body: string; at: string; tag: string };
const memories = new WeakMap<object, Map<string, Kept>>();

function tagOf(body: string): string {
  let h = 2166136261;
  for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 16777619);
  return `"${(h >>> 0).toString(36)}-${body.length.toString(36)}"`;
}

export function screenServe(owner: object, now: () => Date) {
  const store = memories.get(owner) ?? new Map<string, Kept>();
  memories.set(owner, store);
  return async (c: Context, next: Next) => {
    // Whose answer it is: the session cookie (none in dev). A stranger's request never matches another's key, and only
    // answers the guard let through (200) are kept.
    const person = c.req.header("cookie") ?? "dev";
    if (c.req.method !== "GET") {
      await next();
      // A write by this person: what was kept for them may be out of date now.
      if (c.req.method !== "HEAD" && c.req.method !== "OPTIONS")
        for (const k of [...store.keys()]) if (k.startsWith(`${person}|`)) store.delete(k);
      return;
    }
    if (!SCREEN_PATHS.test(c.req.path)) return next();
    const key = `${person}|${c.req.path}${new URL(c.req.url).search}`;
    const held = store.get(key);
    const asked = c.req.header("if-none-match");
    if (held && asked === held.tag && now().getTime() - Date.parse(held.at) < FRESH_MS) {
      c.res = new Response(null, {
        status: 304,
        headers: { etag: held.tag, "cache-control": "private, no-cache" },
      });
      return;
    }
    await next();
    const res = c.res;
    // A paused answer (db/paused.ts) is a thin one: never kept as the last good one, and replaced by it when there is one.
    if (res.status === 200 && res.headers.get(PAUSED_HEADER)) {
      const last = store.get(key);
      if (last)
        c.res = new Response(last.body, {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "private, no-cache",
            etag: last.tag,
            [AS_OF_HEADER]: last.at,
            [PAUSED_HEADER]: res.headers.get(PAUSED_HEADER) as string,
          },
        });
      return;
    }
    if (res.status === 200 && person && res.headers.get("content-type")?.includes("json")) {
      const body = await res.clone().text();
      const tag = tagOf(body);
      if (store.size >= MAX_KEPT) store.clear();
      store.set(key, { body, at: now().toISOString(), tag });
      const headers = new Headers(res.headers);
      headers.set("etag", tag);
      headers.set("cache-control", "private, no-cache");
      c.res =
        c.req.header("if-none-match") === tag
          ? new Response(null, { status: 304, headers })
          : new Response(body, { status: 200, headers });
      return;
    }
    if (res.status === 503 && res.headers.get(DB_LIMIT_HEADER) && person) {
      const last = store.get(key);
      if (last)
        c.res = new Response(last.body, {
          status: 200,
          headers: {
            "content-type": "application/json",
            "cache-control": "private, no-cache",
            etag: last.tag,
            [AS_OF_HEADER]: last.at,
          },
        });
    }
  };
}

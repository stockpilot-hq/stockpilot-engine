// The front door: the `stockpilotgn` Pages project after the v3 switch (docs/cutover-v3.md).
// One small function that passes every request to the App unchanged, so the address people use never changes.
// Deployed by Direct Upload: `wrangler pages deploy frontdoor --project-name stockpilotgn` (no build step).
//
// What it does not do: look at cookies, sign anybody in, or keep anything. Set-Cookie has no Domain (`__Host-` cookies
// cannot), so the browser keeps the cookie for this address. Redirects are handed back as they are, never followed:
// the App's own are relative, and Kite's callback (`/kite/callback`) arrives here and is passed on like any path.
// Plain JavaScript on purpose: Pages runs this file as it is.

/** Where the App lives. `APP_ORIGIN` (a Pages variable) overrides it, for a preview of the front door. */
export const DEFAULT_APP_ORIGIN = "https://stockpilot-app.stockpilotgn.workers.dev";

// Hop-by-hop and platform headers that must not be copied to the App.
const DROP = ["host", "content-length", "connection", "cf-connecting-ip", "x-forwarded-host"];

export function appUrl(request, appOrigin = DEFAULT_APP_ORIGIN) {
  const from = new URL(request.url);
  const to = new URL(appOrigin);
  to.pathname = from.pathname;
  to.search = from.search;
  return to;
}

/** Makes the request the App sees, or the response to give when the front door cannot pass it on. */
export async function passOn(request, env = {}, fetcher = fetch) {
  const origin =
    typeof env.APP_ORIGIN === "string" && env.APP_ORIGIN ? env.APP_ORIGIN : DEFAULT_APP_ORIGIN;
  const url = appUrl(request, origin);
  const headers = new Headers(request.headers);
  for (const name of DROP) headers.delete(name);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let res;
  try {
    res = await fetcher(
      new Request(url, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        duplex: "half",
        redirect: "manual",
      }),
    );
  } catch {
    return new Response("StockPilot is not answering. Try again in a minute.", {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  // A Location that names the App's own address would move the browser off this one: bring it back to a path.
  const loc = res.headers.get("location");
  if (loc) {
    try {
      const target = new URL(loc, url);
      if (target.origin === url.origin) {
        res = new Response(res.body, res);
        res.headers.set("location", target.pathname + target.search + target.hash);
      }
    } catch {
      // leave an unreadable Location alone
    }
  }
  return res;
}

// ---- Hold: read-only switch (docs/hold.md) -----------------------------------------------------------------------
// One KV key, `hold`, bound as `HOLD`. It lives here, not in the database, so it works when the database is down.
// A hold always has an end time: the key carries a KV expiry AND an `until` that is checked on every read.

export const HOLD_KEY = "hold";
export const MAX_HOLD_MINUTES = 240;
const WRITES = ["POST", "PUT", "PATCH", "DELETE"];
const IST_MS = 5.5 * 3600 * 1000;

/** The next 5:30 am IST (00:00 UTC), when D1's daily limits reset. */
export function nextReset(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** The hold that is in force now, or null. Never throws: a broken KV means no hold, not a dead front door. */
export async function currentHold(env, now = new Date()) {
  if (!env?.HOLD) return null;
  try {
    const h = await env.HOLD.get(HOLD_KEY, "json");
    if (!h || typeof h.until !== "string") return null;
    const end = Date.parse(h.until);
    if (!(end > now.getTime())) return null;
    return {
      kind: h.kind === "limit" ? "limit" : "manual",
      until: new Date(end).toISOString(),
      why: h.why ?? "",
    };
  } catch {
    return null;
  }
}

async function putHold(env, hold, now) {
  const secs = Math.max(60, Math.ceil((Date.parse(hold.until) - now.getTime()) / 1000));
  await env.HOLD.put(HOLD_KEY, JSON.stringify(hold), { expirationTtl: secs });
}

/** What GET /api/hold says. No database, no secrets: the `why` stays out. */
export function holdStatus(hold, now = new Date()) {
  if (!hold) return { on: false, kind: null, until: null, minutes: 0 };
  return {
    on: true,
    kind: hold.kind,
    until: hold.until,
    minutes: Math.max(1, Math.ceil((Date.parse(hold.until) - now.getTime()) / 60000)),
  };
}

const istClock = (iso) => {
  const d = new Date(Date.parse(iso) + IST_MS);
  const h = d.getUTCHours();
  return `${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"} IST`;
};

export function bannerText(hold, now = new Date()) {
  if (hold.kind === "limit") return `Data paused until ${istClock(hold.until)}`;
  const n = holdStatus(hold, now).minutes;
  return `Updating, read-only, back in about ${n} minute${n === 1 ? "" : "s"}`;
}

const NO_STORE = { "cache-control": "no-store" };
const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...NO_STORE },
  });

const BANNER_STYLE =
  "position:sticky;top:0;z-index:2147483647;padding:8px 12px;background:#fde68a;color:#451a03;font:14px/1.4 system-ui,sans-serif;text-align:center";

/** Puts the banner at the top of an HTML page. Other responses go back as they are. */
export async function withBanner(res, hold, now = new Date()) {
  if (!hold || !(res.headers.get("content-type") ?? "").includes("text/html")) return res;
  const text = await res.text();
  const bar = `<div id="sp-hold" role="status" style="${BANNER_STYLE}">${bannerText(hold, now)}</div>`;
  const out = /<body[^>]*>/i.test(text) ? text.replace(/<body[^>]*>/i, (m) => m + bar) : bar + text;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.set("cache-control", "no-store");
  return new Response(out, { status: res.status, statusText: res.statusText, headers });
}

function refusal(hold) {
  return new Response(JSON.stringify({ error: "hold", until: hold.until, kind: hold.kind }), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "retry-after": "60",
      ...NO_STORE,
    },
  });
}

/** The App says the database hit its daily limit: a header it sets (api/src/app.ts), nothing is guessed from the body. */
export const isLimitAnswer = (res) => res.headers.get("x-sp-db-limit") === "1";

function pausedPage(until) {
  const msg = `Data paused until ${istClock(until)}`;
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>StockPilot</title></head><body style="font:16px system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>${msg}</h1><p>Nothing is lost. This page comes back by itself after the reset.</p></body></html>`,
    {
      status: 503,
      headers: { "content-type": "text/html; charset=utf-8", "retry-after": "3600", ...NO_STORE },
    },
  );
}

async function sameSecret(expected, given) {
  if (typeof expected !== "string" || expected.length < 16 || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all(
    [expected, given].map(
      async (v) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(v))),
    ),
  );
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Who may set a hold: the move workflow with `HOLD_KEY` as a Bearer, or the signed-in owner (the App says who). */
async function mayHold(request, env, fetcher) {
  const auth = request.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (bearer) return sameSecret(env.HOLD_KEY, bearer);
  if (!request.headers.get("cookie")) return false;
  try {
    const me = await passOn(
      new Request(new URL("/api/me", request.url), {
        headers: { cookie: request.headers.get("cookie") },
      }),
      env,
      fetcher,
    );
    return me.ok && (await me.json()).person === "owner";
  } catch {
    return false;
  }
}

/** POST /api/admin/hold {on, minutes, why}. `minutes` is required to turn it on and capped: a hold never stays on by mistake. */
async function setHold(request, env, fetcher, now) {
  if (!env.HOLD) return jsonRes({ error: "no hold store" }, 503);
  if (!(await mayHold(request, env, fetcher))) return jsonRes({ error: "owner_only" }, 403);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.on !== "boolean") return jsonRes({ error: "bad body" }, 400);
  if (!body.on) {
    await env.HOLD.delete(HOLD_KEY);
    return jsonRes(holdStatus(null, now));
  }
  const m = body.minutes;
  if (!Number.isInteger(m) || m < 1 || m > MAX_HOLD_MINUTES)
    return jsonRes({ error: "bad minutes" }, 400);
  const hold = {
    kind: "manual",
    until: new Date(now.getTime() + m * 60000).toISOString(),
    why: typeof body.why === "string" ? body.why.slice(0, 200) : "",
    set_at: now.toISOString(),
  };
  await putHold(env, hold, now);
  return jsonRes({ ...holdStatus(hold, now), why: hold.why });
}

// ---- Move report (docs/cutover-v3.md) ----------------------------------------------------------------------------
// The `move` workflow posts each step here and Admin reads it back. It lives in the KV beside the hold, not in the
// database, because a move replaces the database's contents.
export const MOVE_KEY = "move";

/** POST /api/admin/move-report: the workflow (Bearer HOLD_KEY) stores the move's steps. GET /api/move: the owner reads them. */
async function moveReport(request, env, fetcher, now) {
  if (!env.HOLD) return jsonRes({ error: "no hold store" }, 503);
  if (!(await mayHold(request, env, fetcher))) return jsonRes({ error: "owner_only" }, 403);
  if (request.method === "GET") return jsonRes((await env.HOLD.get(MOVE_KEY, "json")) ?? { state: "none" });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.state !== "string" || !Array.isArray(body.steps))
    return jsonRes({ error: "bad body" }, 400);
  const doc = { ...body, steps: body.steps.slice(0, 20), seen: now.toISOString() };
  await env.HOLD.put(MOVE_KEY, JSON.stringify(doc), { expirationTtl: 30 * 86400 });
  return jsonRes({ ok: true });
}

/** The whole door. `fetcher` and `now` are for tests. */
export async function handle(request, env = {}, fetcher = fetch, now = new Date()) {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/hold" && (request.method === "GET" || request.method === "HEAD"))
    return jsonRes(holdStatus(await currentHold(env, now), now));
  if (pathname === "/api/admin/hold" && request.method === "POST")
    return setHold(request, env, fetcher, now);
  if (pathname === "/api/admin/move-report" && request.method === "POST")
    return moveReport(request, env, fetcher, now);
  if (pathname === "/api/move" && request.method === "GET")
    return moveReport(request, env, fetcher, now);

  const hold = await currentHold(env, now);
  // Writes stop at the door while a hold is on. Sign-in (`/login`) is a POST too: it is refused like the rest.
  if (hold && WRITES.includes(request.method)) return refusal(hold);

  const res = await passOn(request, env, fetcher);
  if (isLimitAnswer(res)) {
    // Remember the limit until the reset, so later writes stop here and the page says why instead of showing errors.
    const limit = {
      kind: "limit",
      until: nextReset(now).toISOString(),
      why: "database daily limit",
    };
    if (env.HOLD) {
      try {
        if (!hold) await putHold(env, limit, now);
      } catch {
        // KV failing must not hide the answer
      }
    }
    const h = hold ?? limit;
    if ((request.headers.get("accept") ?? "").includes("text/html")) return pausedPage(h.until);
    return new Response(JSON.stringify({ error: "hold", kind: "limit", until: h.until }), {
      status: 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "retry-after": "3600",
        ...NO_STORE,
      },
    });
  }
  return withBanner(res, hold, now);
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};

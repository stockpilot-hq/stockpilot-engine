import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forgetGoogleKeys, GOOGLE_CERTS_URL, JWT_ALG } from "./google";
import { makeAuthApp, OWNER } from "./testkit";

const CLIENT = "client-1.apps.example.test";
const BOT_KEY = "b".repeat(40);
const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? enc.encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let pair: CryptoKeyPair;
const realFetch = globalThis.fetch;
beforeEach(async () => {
  forgetGoogleKeys();
  pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
});
async function googleCerts() {
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const bridge = globalThis.fetch; // makeAuthApp has put its fake mail endpoint here
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === GOOGLE_CERTS_URL
      ? Response.json({ keys: [{ ...jwk, kid: "k1", alg: JWT_ALG, use: "sig" }] })
      : bridge(input, init)) as typeof fetch;
}
async function makeT(auth: Parameters<typeof makeAuthApp>[0] = {}) {
  const t = await makeAuthApp(auth);
  await googleCerts();
  return t;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function idToken(claims: Record<string, unknown>, now: number) {
  const full = {
    iss: "https://accounts.google.com",
    aud: CLIENT,
    exp: Math.floor(now / 1000) + 600,
    iat: Math.floor(now / 1000),
    email: OWNER,
    email_verified: true,
    ...claims,
  };
  const body = `${b64(JSON.stringify({ alg: JWT_ALG, kid: "k1" }))}.${b64(JSON.stringify(full))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, enc.encode(body));
  return `${body}.${b64(sig)}`;
}

describe("bot sign-in", () => {
  it("gives a short session, reads, writes normally, and is kept out of sync, Kite, sign-in and secrets", async () => {
    const t = await makeAuthApp({ auth: { SP_BOT_KEY: BOT_KEY } });
    expect((await t.app.request("/login/bot", { method: "POST" })).status).toBe(401);
    expect(
      (
        await t.app.request("/login/bot", {
          method: "POST",
          headers: { Authorization: "Bearer x" },
        })
      ).status,
    ).toBe(401);
    const res = await t.app.request("/login/bot", {
      method: "POST",
      headers: { Authorization: `Bearer ${BOT_KEY}` },
    });
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie") as string;
    expect(set).toContain("Max-Age=3600");
    const cookie = set.split(";")[0] as string;
    const me = await t.app.request("/api/me", { headers: { cookie } });
    expect(await me.json()).toEqual({ person: "bot" });
    // normal write
    const seen = await t.app.request("/api/marks/seen", {
      method: "POST",
      headers: { cookie, "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ all: true }),
    });
    expect(seen.status).toBe(200);
    // owner-only writes stay out, owner-only reads are open
    const put = await t.app.request("/api/portfolio/budget", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json", origin: "http://localhost" },
      body: "{}",
    });
    expect(put.status).toBe(403);
    expect((await t.app.request("/api/portfolio/settings", { headers: { cookie } })).status).toBe(
      200,
    );
    expect((await t.app.request("/api/sync", { headers: { cookie } })).status).toBe(200); // status only
    expect(
      (
        await t.app.request("/api/refresh", {
          method: "POST",
          headers: { cookie, origin: "http://localhost" },
        })
      ).status,
    ).toBe(401);
    // a page, not an API: signed-out answer is the sign-in redirect
    expect((await t.app.request("/kite/login", { headers: { cookie } })).status).toBe(302);
  });
  it("is off without the key, and a session expires after an hour", async () => {
    let now = Date.parse("2026-11-28T10:00:00Z");
    const t = await makeAuthApp({ auth: { SP_BOT_KEY: BOT_KEY }, now: () => new Date(now) });
    const res = await t.app.request("/login/bot", {
      method: "POST",
      headers: { Authorization: `Bearer ${BOT_KEY}` },
    });
    const cookie = (res.headers.get("set-cookie") as string).split(";")[0] as string;
    now += 3601 * 1000;
    expect((await t.app.request("/api/me", { headers: { cookie } })).status).toBe(401);
    const off = await makeAuthApp({ auth: {} });
    expect(
      (
        await off.app.request("/login/bot", {
          method: "POST",
          headers: { Authorization: `Bearer ${BOT_KEY}` },
        })
      ).status,
    ).toBe(401);
  });
});

describe("Google sign-in", () => {
  const AUTH = { GOOGLE_CLIENT_ID: CLIENT, SITE_URL: "https://site.example.test" };
  async function start(t: Awaited<ReturnType<typeof makeT>>) {
    const res = await t.app.request("/login/google/start?next=/holdings");
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location") as string);
    const set = res.headers.get("set-cookie") as string;
    return { loc, set, cookie: set.split(";")[0] as string };
  }
  const post = (t: Awaited<ReturnType<typeof makeT>>, cookie: string, f: Record<string, string>) =>
    t.app.request("/login/google/callback", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(f).toString(),
    });

  it("login page leads with Google; the start sets a cross-site nonce cookie and asks for an ID token by form post", async () => {
    const t = await makeT({ auth: AUTH });
    const page = await (await t.app.request("/login")).text();
    expect(page.indexOf("Continue with Google")).toBeGreaterThan(-1);
    expect(page.indexOf("Continue with Google")).toBeLessThan(page.indexOf("Send sign-in link"));
    const { loc, set } = await start(t);
    expect(loc.origin + loc.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(loc.searchParams.get("response_mode")).toBe("form_post");
    expect(loc.searchParams.get("response_type")).toBe("id_token");
    expect(loc.searchParams.get("client_id")).toBe(CLIENT);
    expect(loc.searchParams.get("redirect_uri")).toBe(
      "https://site.example.test/login/google/callback",
    );
    expect(set).toContain("SameSite=None");
    expect(set).toContain("Secure");
    expect(set).toContain("HttpOnly");
  });

  it("signs in a person from SP_PEOPLE for a year and goes on to next", async () => {
    const now = Date.now();
    const t = await makeT({ auth: AUTH });
    const { loc, cookie } = await start(t);
    const id_token = await idToken({ nonce: loc.searchParams.get("nonce") }, now);
    const res = await post(t, cookie, { id_token, state: loc.searchParams.get("state") as string });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/holdings");
    const cookies = res.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith("__Host-sp="));
    expect(session).toContain(`Max-Age=${365 * 24 * 3600}`);
    const me = await t.app.request("/api/me", {
      headers: { cookie: (session as string).split(";")[0] as string },
    });
    expect(await me.json()).toEqual({ person: "owner" });
  });

  it.each([
    ["wrong nonce", { nonce: "other" }],
    ["wrong audience", { aud: "someone-else" }],
    ["wrong issuer", { iss: "https://evil.example.test" }],
    ["expired", { exp: 1 }],
    ["email not verified", { email_verified: false }],
    ["a stranger's address", { email: "stranger@example.test" }],
  ])("refuses %s", async (_n, over) => {
    const t = await makeT({ auth: AUTH });
    const { loc, cookie } = await start(t);
    const id_token = await idToken({ nonce: loc.searchParams.get("nonce"), ...over }, Date.now());
    const res = await post(t, cookie, { id_token, state: loc.searchParams.get("state") as string });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("__Host-sp="))).toBe(false);
  });

  it("refuses a bad signature, a wrong state, and a missing nonce cookie", async () => {
    const t = await makeT({ auth: AUTH });
    const { loc, cookie } = await start(t);
    const state = loc.searchParams.get("state") as string;
    const good = await idToken({ nonce: loc.searchParams.get("nonce") }, Date.now());
    const forged = `${good.slice(0, -4)}AAAA`;
    expect((await post(t, cookie, { id_token: forged, state })).status).toBe(403);
    expect((await post(t, cookie, { id_token: good, state: "x" })).status).toBe(403);
    expect((await post(t, "a=b", { id_token: good, state })).status).toBe(403);
  });
});

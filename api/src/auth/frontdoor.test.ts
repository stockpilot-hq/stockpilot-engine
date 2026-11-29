import { expect, it } from "vitest";
import { passOn } from "../../../frontdoor/_worker.js";
import { authEnv, makeAuthApp, OWNER } from "./testkit";

const APP = "https://app.example.test";

it("Front door: path, query, method and body go through; cookies and Location come back right", async () => {
  let seen: Request | undefined;
  const fetcher = async (req: Request) => {
    seen = req;
    return new Response("body", {
      status: 303,
      headers: [
        ["location", `${APP}/sync?synced=1#x`],
        ["set-cookie", "__Host-sp=a; Path=/; Secure"],
        ["set-cookie", "other=b; Path=/"],
      ],
    });
  };
  const res = await passOn(
    new Request("https://front.example.test/kite/callback?request_token=t&status=success", {
      method: "POST",
      headers: {
        cookie: "__Host-sp=v",
        "cf-connecting-ip": "1.2.3.4",
        "x-forwarded-host": "evil.test",
      },
      body: "a=1",
    }),
    { APP_ORIGIN: APP },
    fetcher as typeof fetch,
  );
  expect(seen?.url).toBe(`${APP}/kite/callback?request_token=t&status=success`);
  expect(seen?.method).toBe("POST");
  expect(seen?.redirect).toBe("manual");
  expect(await seen?.text()).toBe("a=1");
  expect(seen?.headers.get("cookie")).toBe("__Host-sp=v");
  expect(seen?.headers.get("x-forwarded-host")).toBeNull();
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/sync?synced=1#x");
  expect(res.headers.getSetCookie()).toHaveLength(2);
});

it("Front door: another site's redirect (Kite) is left alone, and a dead App gives 502", async () => {
  const kite = "https://kite.example.test/connect/login?v=3";
  const res = await passOn(
    new Request("https://front.example.test/kite/login"),
    { APP_ORIGIN: APP },
    (async () => new Response(null, { status: 302, headers: { location: kite } })) as typeof fetch,
  );
  expect(res.headers.get("location")).toBe(kite);
  const down = await passOn(
    new Request("https://front.example.test/"),
    { APP_ORIGIN: APP },
    (async () => {
      throw new Error("down");
    }) as typeof fetch,
  );
  expect(down.status).toBe(502);
});

it("Sign-in behind the front door: the emailed link and the form check use the public address", async () => {
  const front = "https://front.example.test";
  const t = await makeAuthApp({ auth: authEnv({ SITE_URL: `${front}/some/path` }) });
  const bridge = globalThis.fetch;
  let base = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    base = new URL(String(input)).searchParams.get("base") ?? "";
    return bridge(input, init);
  }) as typeof fetch;
  try {
    const signed = await t.signIn(OWNER);
    expect(base).toBe(front);
    const logout = (origin: string) =>
      t.app.request("/logout", {
        method: "POST",
        headers: { cookie: signed?.cookie ?? "", origin },
      });
    expect((await logout("https://evil.example.test")).status).toBe(403);
    expect((await logout(front)).status).toBeLessThan(400);
  } finally {
    globalThis.fetch = bridge;
    t.bridge.restore();
  }
});

it("Without SITE_URL the link uses the request's own address", async () => {
  const t = await makeAuthApp();
  try {
    const res = await t.app.request("http://local.example.test/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: OWNER }).toString(),
    });
    expect(res.status).toBe(200);
  } finally {
    t.bridge.restore();
  }
});

// ---- Hold (docs/hold.md) ----------------------------------------------------------------------------------------
import { handle, MAX_HOLD_MINUTES } from "../../../frontdoor/_worker.js";

class MemKV {
  data = new Map<string, { v: string; ttl?: number }>();
  async get(k: string) {
    const e = this.data.get(k);
    return e ? JSON.parse(e.v) : null;
  }
  async put(k: string, v: string, o?: { expirationTtl?: number }) {
    this.data.set(k, { v, ttl: o?.expirationTtl });
  }
  async delete(k: string) {
    this.data.delete(k);
  }
}
const T0 = new Date("2026-11-29T10:00:00Z");
const HOST = "https://front.example.test";
const KEY = "k".repeat(32);
const appHtml = async (r: Request) => {
  const { pathname } = new URL(r.url);
  if (pathname === "/api/me")
    return Response.json({ person: r.headers.get("cookie") === "owner" ? "owner" : "father" });
  return new Response("<html><body><p>hi</p></body></html>", {
    headers: { "content-type": "text/html" },
  });
};
const door =
  (kv: MemKV, fetcher = appHtml) =>
  (path: string, init: RequestInit = {}, at = T0) =>
    handle(
      new Request(HOST + path, init),
      { APP_ORIGIN: APP, HOLD: kv, HOLD_KEY: KEY },
      fetcher as typeof fetch,
      at,
    );
const turnOn = (go: ReturnType<typeof door>, minutes = 10) =>
  go("/api/admin/hold", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ on: true, minutes, why: "move" }),
  });

it("Hold: writes are refused 503 and reads pass with a banner, then the hold ends at its time", async () => {
  const kv = new MemKV();
  const go = door(kv);
  expect((await turnOn(go, 10)).status).toBe(200);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const res = await go("/api/anything", { method });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "hold", until: "2026-11-29T10:10:00.000Z" });
  }
  for (const method of ["GET", "HEAD"]) expect((await go("/api/x", { method })).status).toBe(200);
  const page = await (await go("/")).text();
  expect(page).toContain("Updating, read-only, back in about 10 minutes");
  expect(await (await go("/api/hold")).json()).toMatchObject({
    on: true,
    kind: "manual",
    minutes: 10,
  });
  // the KV key expires on its own too
  expect(kv.data.get("hold")?.ttl).toBeGreaterThanOrEqual(600);
  // after the end time: writes pass, no banner, status off
  const later = new Date(T0.getTime() + 11 * 60000);
  expect((await go("/api/anything", { method: "POST" }, later)).status).toBe(200);
  expect(await (await go("/", {}, later)).text()).not.toContain("sp-hold");
  expect(await (await go("/api/hold", {}, later)).json()).toMatchObject({ on: false });
});

it("Hold: only the key or the signed-in owner may set it; minutes are required and capped; release works", async () => {
  const kv = new MemKV();
  const go = door(kv);
  const post = (headers: Record<string, string>, body: unknown) =>
    go("/api/admin/hold", { method: "POST", headers, body: JSON.stringify(body) });
  expect((await post({}, { on: true, minutes: 5 })).status).toBe(403);
  expect((await post({ authorization: "Bearer nope" }, { on: true, minutes: 5 })).status).toBe(403);
  expect((await post({ cookie: "father" }, { on: true, minutes: 5 })).status).toBe(403);
  expect((await post({ authorization: `Bearer ${KEY}` }, { on: true })).status).toBe(400);
  expect(
    (await post({ authorization: `Bearer ${KEY}` }, { on: true, minutes: MAX_HOLD_MINUTES + 1 }))
      .status,
  ).toBe(400);
  expect(kv.data.size).toBe(0);
  expect((await post({ cookie: "owner" }, { on: true, minutes: 5 })).status).toBe(200);
  expect((await go("/x", { method: "POST" })).status).toBe(503);
  // the owner releases it while a hold is on (the set call itself is not a refused write)
  expect((await post({ cookie: "owner" }, { on: false })).status).toBe(200);
  expect((await go("/x", { method: "POST" })).status).toBe(200);
});

it("Hold: a database-limit answer sets an automatic hold until 5:30 am IST and shows the paused page", async () => {
  const kv = new MemKV();
  const limited = async () =>
    new Response("{}", {
      status: 503,
      headers: { "x-sp-db-limit": "1", "content-type": "application/json" },
    });
  const go = door(kv, limited as never);
  const page = await go("/", { headers: { accept: "text/html" } });
  expect(page.status).toBe(503);
  expect(await page.text()).toContain("Data paused until 5:30 am IST");
  const status = await (await go("/api/hold")).json();
  expect(status).toMatchObject({ on: true, kind: "limit", until: "2026-11-30T00:00:00.000Z" });
  // later writes stop at the door without reaching the App
  let reached = false;
  const spy = door(kv, (async () => {
    reached = true;
    return new Response("{}");
  }) as never);
  expect((await spy("/api/x", { method: "POST" })).status).toBe(503);
  expect(reached).toBe(false);
  // an ordinary 500 is not the limit
  const plain = door(new MemKV(), (async () => new Response("boom", { status: 500 })) as never);
  expect((await plain("/")).status).toBe(500);
  // it clears itself after the reset
  const next = new Date("2026-11-30T00:01:00Z");
  expect(await (await go("/api/hold", {}, next)).json()).toMatchObject({ on: false });
});

it("Hold: the App marks a D1 limit error with the header; other errors stay plain 500", async () => {
  const { isDbLimit } = await import("../db/limit");
  expect(isDbLimit(new Error("D1_ERROR: daily write limit reached"))).toBe(true);
  expect(isDbLimit(new Error("D1 DB reached its daily limit"))).toBe(true);
  expect(isDbLimit(new Error("UNIQUE constraint failed"))).toBe(false);
});

it("Move report: the workflow stores the steps with the key, the owner reads them, others cannot, and it works during a hold", async () => {
  const kv = new MemKV();
  const go = door(kv);
  const doc = {
    target: "preview",
    state: "running",
    steps: [{ id: "hold", state: "ok", detail: "" }],
  };
  const post = (headers: Record<string, string>) =>
    go("/api/admin/move-report", { method: "POST", headers, body: JSON.stringify(doc) });
  expect((await go("/api/move")).status).toBe(403);
  expect((await post({})).status).toBe(403);
  expect((await post({ cookie: "father" })).status).toBe(403);
  expect((await turnOn(go)).status).toBe(200);
  expect((await post({ authorization: `Bearer ${KEY}` })).status).toBe(200);
  const read = await go("/api/move", { headers: { cookie: "owner" } });
  expect(await read.json()).toMatchObject({ target: "preview", state: "running" });
  expect(
    (
      await go("/api/admin/move-report", {
        method: "POST",
        headers: { authorization: `Bearer ${KEY}` },
        body: "{}",
      })
    ).status,
  ).toBe(400);
});

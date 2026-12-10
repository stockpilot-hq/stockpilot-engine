// A cookie-carrying write must come from this site. The site is served under a public address in front of the Worker, which sees its own
// address, so the public origin is listed in SITE_ORIGINS; any other origin stays refused.
import { expect, it } from "vitest";
import { makeAuthApp } from "./testkit";

const BOT_KEY = "b".repeat(40);
const SITE = "https://site.example.test";

async function star(auth: { SITE_ORIGINS?: string }, origin: string | undefined) {
  const t = await makeAuthApp({ auth: { SP_BOT_KEY: BOT_KEY, ...auth } });
  const login = await t.app.request("/login/bot", {
    method: "POST",
    headers: { Authorization: `Bearer ${BOT_KEY}` },
  });
  const cookie = (login.headers.get("set-cookie") as string).split(";")[0] as string;
  const res = await t.app.request("/api/watchlist", {
    method: "POST",
    headers: { cookie, "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify({ id: "ZZTEST", kind: "stock" }),
  });
  return res.status;
}

it("a write from the site's public origin is accepted when SITE_ORIGINS lists it", async () => {
  expect(await star({ SITE_ORIGINS: SITE }, SITE)).toBe(200);
  expect(await star({ SITE_ORIGINS: `https://other.example.test, ${SITE}/` }, SITE)).toBe(200);
});

it("a write from the Worker's own origin is still accepted", async () => {
  expect(await star({ SITE_ORIGINS: SITE }, "http://localhost")).toBe(200);
});

it("a write from any other origin, or from the public origin when it is not listed, is refused", async () => {
  expect(await star({ SITE_ORIGINS: SITE }, "https://evil.example.test")).toBe(403);
  expect(await star({}, SITE)).toBe(403);
});

// The tracker email: 30 days ahead, once per expiry, to every person, in plain English.
import { expect, it } from "vitest";
import { makeApp } from "../testkit";

it("the email page names the secrets inside the window and how many days are left", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-28T10:00:00+05:30") });
  await t.signed("POST", "/api/secrets", { name: "SP_VM_KEY", expires_on: "2026-12-20" });
  const res = await t.withSecret("/api/email/secrets");
  expect(res.status).toBe(200);
  const html = await res.text();
  expect(html).toContain("SP_VM_KEY");
  expect(html).toContain("22 days");
  expect(html).not.toContain("OWNER_PAN");
});

it("the email page also opens for the header the live bridge sends (x-health-key)", async () => {
  const t = await makeApp({ now: () => new Date("2026-11-28T10:00:00+05:30") });
  const { HEALTH } = await import("../testkit");
  const ok = await t.app.request("/api/email/secrets", { headers: { "x-health-key": HEALTH } });
  expect(ok.status).toBe(200);
  const bad = await t.app.request("/api/email/secrets", {
    headers: { "x-health-key": "x".repeat(24) },
  });
  expect(bad.status).toBe(401);
});

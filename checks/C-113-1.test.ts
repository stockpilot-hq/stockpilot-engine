// C-113-1: the publish door rejects a finished run without source, fetch time and as of.
import { expect, it } from "vitest";
import { items, publishApp } from "../api/src/publish/testkit";

it("C-113-1 a finish without source, fetched_at, as_of or run_id is rejected and nothing is written", async () => {
  const t = await publishApp();
  await t.parts("roomy", "a", items(2));
  const full = { ...t.prov("roomy", "a"), rows: 2 };
  for (const field of ["source", "fetched_at", "as_of", "run_id"] as const) {
    const body: Record<string, unknown> = { ...full };
    delete body[field];
    const res = await t.signed("/api/publish/finish", body);
    expect(res.status, field).toBe(400);
    expect(((await res.json()) as { error: string }).error, field).toContain(field);
  }
  const bad = await t.signed("/api/publish/finish", { ...full, fetched_at: "yesterday" });
  expect(bad.status).toBe(400);
  expect(
    ((await t.db.prepare("select count(*) as n from pointers").first()) as { n: number }).n,
  ).toBe(0);
  expect((await t.signed("/api/publish/finish", full)).status).toBe(200);
});

it("C-113-1 the door takes only signed calls", async () => {
  const t = await publishApp();
  for (const path of ["/api/publish/finish", "/api/publish/parts", "/api/publish/file"]) {
    const res = await t.app.request(path, { method: "POST", body: "{}" });
    expect(res.status, path).toBe(401);
  }
});

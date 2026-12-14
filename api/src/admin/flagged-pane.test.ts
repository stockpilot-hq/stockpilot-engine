// A flagged pane is hidden until switched on. The owner writes a flag through the person guard only.

import { describe, expect, it } from "vitest";
import { paneVisible } from "../../../contract/src";
import { HEALTH, makeApp } from "../testkit";

const put = (
  app: { request: (p: string, i: RequestInit) => Response | Promise<Response> },
  key: string,
  enabled: boolean,
  headers: Record<string, string> = {},
) =>
  app.request("/api/admin/flags", {
    method: "PUT",
    body: JSON.stringify({ key, enabled }),
    headers: { "content-type": "application/json", ...headers },
  });

describe("feature flags", () => {
  it("hides a flagged pane until the owner switches the flag on", async () => {
    const { app } = await makeApp();
    const pane = { flag: "drafts" };
    const read = async () =>
      ((await (await app.request("/api/flags")).json()) as { flags: Record<string, boolean> })
        .flags;
    expect(paneVisible(pane, await read())).toBe(false);
    expect((await put(app, "drafts", true)).status).toBe(200);
    expect(paneVisible(pane, await read())).toBe(true);
    await put(app, "drafts", false);
    expect(paneVisible(pane, await read())).toBe(false);
    expect(paneVisible({}, await read())).toBe(true);
  });

  it("writes a flag through the person guard and through no route that takes the shared secret", async () => {
    const { app } = await makeApp();
    const flags = async () =>
      ((await (await app.request("/api/flags")).json()) as { flags: Record<string, boolean> })
        .flags;
    expect((await put(app, "via-person", true)).status).toBe(200);
    expect((await flags())["via-person"]).toBe(true);
    // The old secret-guarded write is gone, and the person route ignores the secret header.
    for (const [method, path] of [
      ["POST", "/api/flags"],
      ["PUT", "/api/flags"],
    ] as const) {
      const res = await app.request(path, {
        method,
        body: JSON.stringify({ key: "via-secret", enabled: true }),
        headers: { "content-type": "application/json", "x-health-secret": HEALTH },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    expect((await flags())["via-secret"]).toBeUndefined();
  });

  it("refuses a flag write from nobody", async () => {
    const { app } = await makeApp({ env: { SP_ENV: "prod" } as never });
    expect((await put(app, "x", true)).status).toBe(401);
  });
});

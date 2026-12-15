// A click writes one count (story 107). Counts only: no user, no content.
import { istDay, UsageHit } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";

export function clickRoutes(ctx: Ctx) {
  const app = new Hono();
  app.post("/api/usage", ctx.guard.person, async (c) => {
    const hit = UsageHit.safeParse(await c.req.json().catch(() => undefined));
    if (!hit.success) return c.json({ error: "bad body" }, 400);
    await ctx.d1
      .prepare(
        "insert into usage_counts (day, screen, button, n) values (?, ?, ?, 1) on conflict (day, screen, button) do update set n = n + 1",
      )
      .bind(istDay(ctx.now()), hit.data.screen, hit.data.button ?? "")
      .run();
    return c.json({ ok: true });
  });
  return app;
}

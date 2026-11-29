import { FlagWrite } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { getFlags, setFlag } from "../controls/controls";

export default function routes(ctx: Ctx) {
  const app = new Hono();
  app.get("/api/flags", ctx.guard.person, async (c) => {
    return c.json({ flags: await getFlags(ctx) });
  });
  // The owner's write. Until sign-in lands it is behind the same secret header as health.
  app.post("/api/flags", ctx.guard.secret, async (c) => {
    const req = FlagWrite.safeParse(await c.req.json().catch(() => undefined));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await setFlag(ctx, req.data.key, req.data.enabled);
    return c.json({ key: req.data.key, enabled: req.data.enabled });
  });
  return app;
}

// Admin's flags and layout row. A flag is written through the person guard only; no route takes the shared secret for it.
import { AdminLayout, type AdminState, FlagWrite } from "@stockpilot/contract";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { layout } from "../../drizzle/layout";
import { type Ctx, istText } from "../app";
import { getFlags, setFlag } from "./controls";

const json = async (c: { req: { json: () => Promise<unknown> } }) =>
  c.req.json().catch(() => undefined);

export function stateRoutes(ctx: Ctx) {
  const app = new Hono();
  const db = drizzle(ctx.d1);

  app.get("/api/flags", ctx.guard.person, async (c) => c.json({ flags: await getFlags(ctx) }));

  app.get("/api/admin/state", ctx.guard.person, async (c) => {
    const fl = await getFlags(ctx);
    const [l] = await db.select().from(layout).limit(1);
    const parsed = l ? AdminLayout.safeParse(JSON.parse(l.json)) : null;
    const state = {
      flags: fl,
      layout: parsed?.success ? parsed.data : null,
    } as AdminState;
    return c.json(state);
  });

  app.put("/api/admin/flags", ctx.guard.person, async (c) => {
    const req = FlagWrite.safeParse(await json(c));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await setFlag(ctx, req.data.key, req.data.enabled);
    return c.json(req.data);
  });

  app.put("/api/admin/layout", ctx.guard.person, async (c) => {
    const body = AdminLayout.safeParse(await json(c));
    if (!body.success) return c.json({ error: "bad body" }, 400);
    const row = { key: "default", json: JSON.stringify(body.data), updatedAt: istText(ctx.now()) };
    await db.insert(layout).values(row).onConflictDoUpdate({ target: layout.key, set: row });
    return c.json({ layout: body.data });
  });

  return app;
}

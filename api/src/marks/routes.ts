// Marks seen (spec #426). The marks themselves are a screen the publish stage writes; this route only records, per person, which
// ones were opened. The owner-data call reads them back (`marks_seen`).
import { ALL_SEEN, SeenBody } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istText } from "../app";
import { personOf } from "../auth/lib";

export default function routes(ctx: Ctx) {
  const app = new Hono();
  app.post("/api/marks/seen", ctx.guard.person, async (c) => {
    const body = SeenBody.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) return c.json({ error: "say a stock and a run, or all and a run" }, 400);
    const stock = "all" in body.data ? null : body.data.isin;
    await ctx.d1
      .prepare(
        "insert or ignore into mark_seen (person, row_key, run_id, seen_at, isin) values (?, ?, ?, ?, ?)",
      )
      .bind(personOf(c), stock ?? ALL_SEEN, body.data.run, istText(ctx.now()), stock)
      .run();
    return c.json({ seen: stock ?? ALL_SEEN, run: body.data.run });
  });
  return app;
}

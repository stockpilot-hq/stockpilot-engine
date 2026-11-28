import { datasets } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istDay, istText } from "../app";
import { seedScreens } from "./screens";
import { publicSourceFrom, seedPreview } from "./seed";

/** Where a preview reads production's public files (the production Worker's own address). */
const PRODUCTION = "https://stockpilotgn.pages.dev";

export default function routes(ctx: Ctx) {
  const app = new Hono();
  // The reseed duty (the scheduler calls it nightly). It exists on previews only: production answers 404.
  // The preview shares the account's daily write allowance with production, so the seed is small and a week old
  // seed is kept: the nightly call does nothing unless the week changed or the call says {"force": true}.
  app.post("/api/previewseed/reseed", ctx.guard.ingest, async (c) => {
    const env = ctx.env as Record<string, string | undefined>; // SP_ENV and PRODUCTION_URL are Worker vars
    if (env.SP_ENV !== "preview") return c.json({ error: "not found" }, 404);
    const force =
      ((await c.req.json().catch(() => ({}))) as { force?: unknown } | null)?.force === true;
    const week = String(Math.floor(Date.parse(`${istDay(ctx.now())}T00:00:00Z`) / 86_400_000 / 7));
    const done = (await ctx.d1
      .prepare("select seeded_for from preview_seed where id = 1")
      .first()) as { seeded_for: string } | null;
    if (!force && done?.seeded_for === week)
      return c.json({ seeded: [], skipped: "seeded this week" });
    const seeded = await seedPreview(ctx.d1, {
      datasets,
      publicSource: publicSourceFrom(env.PRODUCTION_URL ?? PRODUCTION),
      now: ctx.now,
      seed: Number(week),
    });
    // Then the invented stocks, prices, calls, holdings and watchlist the five screens need (made-up rows only).
    await seedScreens(ctx.d1, { now: ctx.now });
    await ctx.d1
      .prepare(
        "insert into preview_seed (id, seeded_for, seeded_at, rows) values (1, ?, ?, ?) on conflict(id) do update set seeded_for = excluded.seeded_for, seeded_at = excluded.seeded_at, rows = excluded.rows",
      )
      .bind(
        week,
        istText(ctx.now()),
        seeded.reduce((n, s) => n + s.rows, 0),
      )
      .run();
    return c.json({ seeded });
  });
  return app;
}

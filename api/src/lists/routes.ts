// Lists: star, Not now and Never show, the owner's own rows. A star and a Not now are direct row writes here, with no Job row;
// Not now rows end after a week or a month and Undo removes them. The screens read them back through
// `GET /api/owner-data`; nothing here reads public data.
import {
  istText,
  NeverShowRequest,
  NOT_NOW_FOR,
  NotNowRequest,
  StarRequest,
} from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";

const DAY_MS = 86400_000;

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/watchlist", ctx.guard.person, async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const req = StarRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const id = req.data.kind === "stock" ? req.data.id.toUpperCase() : req.data.id;
    await ctx.d1
      .prepare(
        "insert or ignore into watchlist (id, kind, name, added_at, isin) values (?, ?, ?, ?, ?)",
      )
      .bind(id, req.data.kind, req.data.name ?? null, istText(ctx.now()), req.data.isin ?? null)
      .run();
    return c.json({ id, starred: true });
  });

  /** Un-star; the screen's Undo is a second POST. */
  app.delete("/api/watchlist/:id", ctx.guard.person, async (c) => {
    const raw = c.req.param("id");
    await ctx.d1
      .prepare("delete from watchlist where id = ? or id = ?")
      .bind(raw, raw.toUpperCase())
      .run();
    return c.json({ id: raw, starred: false });
  });

  app.post("/api/not-now", ctx.guard.person, async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const req = NotNowRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const now = ctx.now();
    const symbol = req.data.symbol.toUpperCase();
    const until = istText(new Date(now.getTime() + NOT_NOW_FOR[req.data.for] * DAY_MS));
    await ctx.d1
      .prepare(
        "insert into not_now (symbol, until, created_at, isin) values (?, ?, ?, ?) on conflict(symbol) do update set until = excluded.until, created_at = excluded.created_at, isin = coalesce(excluded.isin, not_now.isin)",
      )
      .bind(symbol, until, istText(now), req.data.isin ?? null)
      .run();
    return c.json({ symbol, until });
  });

  /** Undo removes the Not now row. */
  app.delete("/api/not-now/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    await ctx.d1.prepare("delete from not_now where symbol = ?").bind(symbol).run();
    return c.json({ symbol, hidden: false });
  });

  app.post("/api/never-show", ctx.guard.person, async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const req = NeverShowRequest.safeParse(body);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const symbol = req.data.symbol.toUpperCase();
    await ctx.d1
      .prepare(
        "insert into never_show (symbol, isin, created_at) values (?, ?, ?) on conflict(symbol) do update set isin = coalesce(excluded.isin, never_show.isin)",
      )
      .bind(symbol, req.data.isin ?? null, istText(ctx.now()))
      .run();
    return c.json({ symbol, never: true });
  });

  /** Undo removes the Never show row. */
  app.delete("/api/never-show/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    await ctx.d1.prepare("delete from never_show where symbol = ?").bind(symbol).run();
    return c.json({ symbol, never: false });
  });

  return app;
}

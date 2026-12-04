// GET /api/today: what to do today (the build is in build.ts, which the morning email reads too).
import { Hono } from "hono";
import type { Ctx } from "../app";
import { buildToday } from "./build";

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/today", ctx.guard.person, async (c) => c.json(await buildToday(ctx)));

  return app;
}

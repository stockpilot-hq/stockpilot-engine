// Admin's backend, one area: flags, layout, the overview and Jobs, usage clicks, ping, browser errors, the budget
// monitor and health. Every route keeps its path and guard; feedback stays its own area.
import { Hono } from "hono";
import type { Ctx } from "../app";
import { clickRoutes } from "./clicks";
import { errorRoutes } from "./errors";
import { healthRoutes } from "./health";
import { layoutRoutes } from "./layout";
import { monitorRoutes } from "./monitor";
import { adminRoutes } from "./overview";
import { pingRoutes } from "./ping";
import { stateRoutes } from "./state";

export default function routes(ctx: Ctx) {
  const app = new Hono();
  for (const part of [
    stateRoutes,
    layoutRoutes,
    adminRoutes,
    clickRoutes,
    pingRoutes,
    errorRoutes,
    monitorRoutes,
    healthRoutes,
  ])
    app.route("/", part(ctx));
  return app;
}

// Calls: one stock's history, for the stock pane. A call row is only ever inserted: no code updates or deletes one
// (checks/C-035-1 scans this folder).
import type { CallHistoryResponse } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { callHistory } from "./latest";

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/calls/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    // The stored history with tonight's parts over it: the same current call every other screen reads.
    const out: CallHistoryResponse = { symbol, calls: await callHistory(ctx, [symbol]) };
    return c.json(out);
  });

  return app;
}

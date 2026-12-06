// The calendar's routes: the day's market status for Python and the Worker's own duties, and the
// calendar's health. The rows are the `calendar` Part of the current run (no Job posts one now; #451 removes the read).
import {
  CALENDAR_MIN_DAYS_AHEAD,
  type CalendarRow,
  type CalendarStatus,
  calendarEntry,
  IsoDate,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istDay } from "../app";
import { type Calendar, daysCovered, isTradingDay } from "./calendar";

/** The current calendar: the rows of the `calendar` Part of the run the pointer names, or an empty calendar before a first run.
 * One row read. A row no entry can be built from is left out. Takes what a request or a cron duty has: the database. */
export async function loadCalendar(ctx: Pick<Ctx, "d1" | "now">): Promise<Calendar> {
  const r = (await ctx.d1
    .prepare(
      "select body from parts where dataset = 'calendar' and part = 'all' and run_id = (select run_id from pointers where dataset = 'calendar')",
    )
    .first()) as { body: string } | null;
  const rows = r ? ((JSON.parse(r.body) as { rows?: CalendarRow[] }).rows ?? []) : [];
  return { rows: rows.map((e) => calendarEntry(e)).filter((e) => e !== null) };
}

export function calendarStatus(cal: Calendar, today: string): CalendarStatus {
  const { until, ahead } = daysCovered(cal, today);
  const low = ahead < CALENDAR_MIN_DAYS_AHEAD;
  return {
    status: low ? "amber" : "green",
    covered_until: until,
    days_ahead: ahead,
    message: low
      ? `The market calendar covers only ${Math.max(ahead, 0)} days ahead (it should cover ${CALENDAR_MIN_DAYS_AHEAD}).`
      : `The market calendar covers ${ahead} days ahead.`,
  };
}

// The one /api/market/status: it knows the holidays.
export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/market/status", ctx.guard.ingest, async (c) => {
    const asked = c.req.query("date");
    const date = asked && IsoDate.safeParse(asked).success ? asked : istDay(ctx.now());
    return c.json({ date, ...isTradingDay(await loadCalendar(ctx), date) });
  });

  return app;
}

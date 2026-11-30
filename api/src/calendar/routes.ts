// The calendar's routes: the day's market status for Python and the Worker's own duties, and the
// calendar's health. The rows are the `calendar` dataset's current run (posted by the calendar Job).
import {
  CALENDAR_MIN_DAYS_AHEAD,
  type CalendarRow,
  type CalendarStatus,
  calendarEntry,
  IsoDate,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istDay } from "../app";
import { readDataset } from "../publish/read";
import { type Calendar, daysCovered, isTradingDay } from "./calendar";

/** The current calendar: the rows of the `calendar` dataset's current run, or an empty calendar before its first run.
 * A row no entry can be built from is left out. Takes what a request or a cron duty has; the read module needs only
 * the database and the clock. */
export async function loadCalendar(ctx: Pick<Ctx, "d1" | "now">): Promise<Calendar> {
  const rows = await readDataset<CalendarRow>(ctx as Ctx, "calendar");
  return { rows: rows.map((r) => calendarEntry(r)).filter((e) => e !== null) };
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

  app.get("/api/calendar/status", ctx.guard.secret, async (c) =>
    c.json(calendarStatus(await loadCalendar(ctx), istDay(ctx.now()))),
  );

  return app;
}

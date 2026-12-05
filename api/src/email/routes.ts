// The morning email as HTML: GET /api/email/owner and /api/email/father (behind the shared secret the Apps Script holds, fetched
// at 08:45 IST), and the same two pages for the owner to preview in the app (GET /api/email/preview/:who). Both read the `today`
// screen through the Worker's screen reader and join it to the owner's data with `todayView`, the function the Today pane uses, so
// the email says what Today says. Nothing is composed per request. `?lang=bn` gives the Bengali copy.
import { todayView } from "@stockpilot/contract";
import type { Context } from "hono";
import { Hono } from "hono";
import { type Ctx, istDay } from "../app";
import { ownerOnly } from "../auth/lib";
import { jobHealthLines } from "../health/jobhealth";
import { readOwner } from "../screenstore/owner";
import { readScreen } from "../screenstore/reader";
import { MORNING_JOBS } from "./jobs";
import { type Lang, renderEmail, type Who } from "./render";

const WHO: Who[] = ["owner", "father"];

export default function routes(ctx: Ctx) {
  const app = new Hono();

  const page = async (c: Context, who: Who) => {
    const lang: Lang = c.req.query("lang") === "bn" ? "bn" : "en";
    const [screen, owner, jobs] = await Promise.all([
      readScreen(ctx, "today"),
      readOwner(ctx),
      who === "owner" ? jobHealthLines(ctx, MORNING_JOBS) : [],
    ]);
    return c.html(
      renderEmail({ date: istDay(ctx.now()), today: todayView(screen, owner), jobs }, who, lang),
    );
  };

  for (const who of WHO) app.get(`/api/email/${who}`, ctx.guard.secret, (c) => page(c, who));
  app.get("/api/email/preview/:who", ownerOnly(ctx), (c) => {
    const who = c.req.param("who") as Who;
    return WHO.includes(who) ? page(c, who) : c.json({ error: "unknown_version" }, 404);
  });

  return app;
}

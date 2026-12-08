// Admin's one read, and Try again. Needs you, the registry's Jobs with their health, Problems, usage.
import type { AdminTicket } from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, istText } from "../app";
import { TICKET_REPO } from "../feedback/feedback";
import { limitsReader } from "../monitor/limits";
import { tracker } from "../secrets/routes";
import { adminJobs, requestJob } from "./jobs";

type Row = Record<string, string | number | null>;
const all = async (ctx: Ctx, sql: string, ...args: unknown[]): Promise<Row[]> =>
  (
    await ctx.d1
      .prepare(sql)
      .bind(...args)
      .all()
  ).results ?? [];

const ticketCache = new WeakMap<object, { at: number; body: unknown }>();

export function adminRoutes(
  ctx: Ctx,
  botOf: () => GithubBot | undefined = () =>
    githubFromEnv(ctx.env as Record<string, string | undefined>),
  analytics?: typeof fetch,
) {
  const app = new Hono();
  const limits = limitsReader(analytics);

  // The Limits card: read when Admin opens, held 10 minutes in memory (api/src/monitor/limits.ts).
  app.get("/api/admin/limits", ctx.guard.person, async (c) => c.json(await limits.read(ctx)));

  app.get("/api/admin", ctx.guard.person, async (c) => {
    const now = ctx.now();
    const jobs = await adminJobs(ctx);
    const problems = (
      await all(
        ctx,
        "select id, at, message, pane, url from browser_errors order by at desc limit 50",
      )
    ).map((e) => ({
      id: String(e.id),
      at: String(e.at),
      message: String(e.message),
      pane: (e.pane as string | null) ?? null,
      url: (e.url as string | null) ?? null,
    }));
    const usage = (
      await all(
        ctx,
        "select screen, button, sum(n) as n from usage_counts group by screen, button order by n desc limit 100",
      )
    ).map((u) => ({ screen: String(u.screen), button: String(u.button), n: Number(u.n) }));

    const needs: { id: string; text: string; kind: string; url?: string }[] = [];
    for (const j of jobs.filter((j) => j.status === "red"))
      needs.push({ id: `job-${j.job}`, kind: "job", text: `${j.job} failed. Try again below.` });
    for (const f of await all(
      ctx,
      "select id, text from feedback where status = 'received' and archived = 0 order by created_at",
    ))
      needs.push({
        id: `feedback-${f.id}`,
        kind: "feedback",
        text: `Feedback to review: ${String(f.text).slice(0, 80)}`,
      });
    // Waiting prototypes: the owner's answer is needed. A GitHub hiccup leaves the rest of the list intact.
    const bot = botOf();
    if (bot) {
      const waiting = await bot
        .openIssuesWithLabel({ repo: TICKET_REPO, label: "prototype-waiting" })
        .catch(() => []);
      for (const i of waiting)
        needs.push({
          id: `prototype-${i.number}`,
          kind: "prototype",
          text: `Prototype waiting for your answer: ${i.title.slice(0, 80)}`,
          url: i.url,
        });
    }
    // Names and dates only: the value of a key never reaches this answer.
    const keys = (await tracker(ctx)).secrets.map(({ name, expires_on, days_left }) => ({
      name,
      expires_on,
      days_left,
    }));
    return c.json({
      at: istText(now),
      needs_you: needs,
      jobs,
      problems,
      usage,
      keys,
    });
  });

  // Try again: run.yml for one registry Job. The card shows it as requested until the Job posts its next summary.
  app.post("/api/admin/jobs/:job/retry", ctx.guard.person, async (c) => {
    const bot = botOf();
    if (!bot) return c.json({ error: "the dispatcher has no bot key yet" }, 503);
    try {
      if (!(await requestJob(ctx, bot, c.req.param("job"))))
        return c.json({ error: "no such Job" }, 404);
    } catch {
      return c.json({ error: "GitHub refused the dispatch; press again" }, 502);
    }
    return c.json({ ok: true });
  });

  // Each open ask's ticket: title, open or closed, its pull request and checks. Cached a minute, so the
  // screen's refresh never costs GitHub more than one pass a minute. A GitHub failure answers `available: false`.
  app.get("/api/admin/tickets", ctx.guard.person, async (c) => {
    const bot = botOf();
    if (!bot) return c.json({ tickets: [], available: false });
    const rows = await all(
      ctx,
      "select ticket from feedback where ticket is not null and status != 'not_planned' order by created_at desc limit 20",
    );
    const at = ctx.now().getTime();
    const hit = ticketCache.get(ctx.d1 as object);
    if (hit && at - hit.at < 60_000) return c.json(hit.body);
    const tickets: AdminTicket[] = [];
    let available = true;
    for (const r of rows) {
      const n = Number(r.ticket);
      try {
        tickets.push({ ticket: n, ...(await bot.ticketState({ repo: TICKET_REPO, issue: n })) });
      } catch {
        available = false;
      }
    }
    const body = { tickets, available };
    ticketCache.set(ctx.d1 as object, { at, body });
    return c.json(body);
  });
  return app;
}

// Admin's one read, and Try again. Needs you, freshness per dataset, recent Job runs, Problems, usage.
import { AdminRetry, type AdminTicket, type Dataset, datasets } from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, istDay, istText } from "../app";
import { latest as latestBackup } from "../backup/routes";
import { type Calendar, isTradingDay } from "../calendar/calendar";
import { loadCalendar } from "../calendar/routes";
import { TICKET_REPO } from "../feedback/feedback";
import { lateJobs, lateText } from "../health/late";
import { expectedSeconds } from "../jobs/runtime";
import { tracker } from "../secrets/routes";

type Row = Record<string, string | number | null>;
const all = async (ctx: Ctx, sql: string, ...args: unknown[]): Promise<Row[]> =>
  (
    await ctx.d1
      .prepare(sql)
      .bind(...args)
      .all()
  ).results ?? [];

const hoursSince = (now: Date, at: string) => (now.getTime() - new Date(at).getTime()) / 3_600_000;

const IST_MS = 5.5 * 3_600_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * When each Job kind next starts on its own, from the dataset registry's `run` entries (the same
 * rule the 5-minute tick uses). A kind with no `run` entry only starts on a press: `at` is null.
 * `due` means today's start time has passed and the kind has no run today yet: the next tick starts it.
 */
/** When the last backup and drill ran and whether they passed; counts and detail stay out of this answer. */
async function backupTimes(ctx: Ctx) {
  const got = (await latestBackup(ctx)) as Record<string, { at: string; ok: boolean } | null>;
  const pick = (k: string) => (got[k] ? { at: istText(new Date(got[k].at)), ok: got[k].ok } : null);
  return { backup: pick("backup"), drill: pick("drill") };
}

export function nextRuns(a: {
  now: Date;
  calendar: Calendar;
  ranToday: Set<string>;
}): { kind: string; at: string | null; due: boolean }[] {
  const today = istDay(a.now);
  const ist = new Date(a.now.getTime() + IST_MS);
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const best = new Map<string, { at: string | null; due: boolean }>();
  for (const ds of Object.values(datasets) as Dataset[]) {
    const prev = best.get(ds.job);
    if (!ds.run) {
      if (!prev) best.set(ds.job, { at: null, due: false });
      continue;
    }
    const [h, m] = ds.run.at.split(":").map(Number);
    const atMin = (h ?? 0) * 60 + (m ?? 0);
    const runs = (d: string) =>
      ds.run?.on === "every" || isTradingDay(a.calendar, d).is_trading_day;
    const due = runs(today) && !a.ranToday.has(ds.job) && nowMin >= atMin;
    let d = today;
    if (!due) {
      if (!runs(today) || nowMin >= atMin) d = day(Date.parse(today) + 86_400_000);
      for (let i = 0; i < 14 && !runs(d); i++) d = day(Date.parse(d) + 86_400_000);
    }
    const at = due ? istText(a.now) : `${d}T${ds.run.at}:00+05:30`;
    if (!prev || prev.at === null || (due && !prev.due) || (!prev.due && at < prev.at))
      best.set(ds.job, { at, due });
  }
  return [...best].map(([kind, v]) => ({ kind, ...v }));
}

const ticketCache = new WeakMap<object, { at: number; body: unknown }>();

export function adminRoutes(
  ctx: Ctx,
  botOf: () => GithubBot | undefined = () =>
    githubFromEnv(ctx.env as Record<string, string | undefined>),
) {
  const app = new Hono();

  app.get("/api/admin", ctx.guard.person, async (c) => {
    const now = ctx.now();
    const freshness = await Promise.all(
      Object.values(datasets).map(async (d) => {
        const [last] = await all(
          ctx,
          "select max(finished_at) as at from job_runs where kind = ? and status = 'done'",
          d.job,
        );
        const at = (last?.at as string | null) ?? null;
        const state = !at ? "never" : hoursSince(now, at) > d.freshnessHours ? "stale" : "fresh";
        return {
          dataset: d.name,
          job: d.job,
          schedule: d.schedule,
          updated_at: at,
          window_hours: d.freshnessHours,
          state,
        } as const;
      }),
    );
    const runRows = await all(
      ctx,
      "select * from job_runs order by coalesce(finished_at, started_at, queued_at) desc limit 30",
    );
    const expected = new Map<string, number | null>();
    for (const k of new Set(
      runRows.filter((r) => r.status === "running").map((r) => String(r.kind)),
    ))
      expected.set(k, await expectedSeconds(ctx, k));
    const runs = runRows.map((r) => ({
      key: String(r.key),
      kind: String(r.kind),
      day: String(r.day),
      status: r.status as "queued" | "running" | "done" | "failed",
      attempts: Number(r.attempts),
      started_at: (r.started_at as string | null) ?? null,
      finished_at: (r.finished_at as string | null) ?? null,
      error: (r.error as string | null) ?? null,
      expected_seconds: expected.get(String(r.kind)) ?? null,
      trail: [
        r.queued_at ? { at: r.queued_at as string, text: "Queued" } : null,
        r.started_at ? { at: r.started_at as string, text: "Started" } : null,
        r.finished_at
          ? { at: r.finished_at as string, text: r.status === "failed" ? "Failed" : "Finished" }
          : null,
        r.retry_at ? { at: r.retry_at as string, text: "Will try again" } : null,
      ].filter((x): x is { at: string; text: string } => x !== null),
    }));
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
    for (const r of runs.filter((r) => r.status === "failed"))
      needs.push({
        id: `run-${r.key}`,
        kind: "job",
        text: `${r.kind} failed on ${r.day}. Try again below.`,
      });
    for (const a of await all(ctx, "select subject from watcher_alerts where closed_at is null"))
      needs.push({ id: `alert-${a.subject}`, kind: "alert", text: `${a.subject} needs a look.` });
    for (const d of await all(ctx, "select dep, detail from dep_checks where ok = 0"))
      needs.push({ id: `dep-${d.dep}`, kind: "dependency", text: `${d.dep}: ${d.detail}` });
    for (const f of await all(
      ctx,
      "select id, text from feedback where status = 'received' order by created_at",
    ))
      needs.push({
        id: `feedback-${f.id}`,
        kind: "feedback",
        text: `Feedback to review: ${String(f.text).slice(0, 80)}`,
      });
    for (const f of freshness.filter((f) => f.state === "stale"))
      needs.push({ id: `stale-${f.dataset}`, kind: "stale", text: `${f.dataset} is out of date.` });
    for (const l of await lateJobs(ctx).catch(() => []))
      needs.push({ id: `late-${l.job}`, kind: "late", text: lateText(l) });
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
    const ranToday = new Set(
      (await all(ctx, "select distinct kind from job_runs where day = ?", istDay(now))).map((r) =>
        String(r.kind),
      ),
    );
    const next_runs = nextRuns({ now, calendar: await loadCalendar(ctx), ranToday });
    // Names and dates only: the value of a key never reaches this answer.
    const keys = (await tracker(ctx)).secrets.map(({ name, expires_on, days_left }) => ({
      name,
      expires_on,
      days_left,
    }));
    return c.json({
      at: istText(now),
      needs_you: needs,
      freshness,
      runs,
      problems,
      usage,
      keys,
      next_runs,
      backup: await backupTimes(ctx),
      writes: await ctx.writes.status(),
    });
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

  // Try again: a failed Job goes back to queued; the 5-minute tick starts it.
  app.post("/api/admin/retry", ctx.guard.person, async (c) => {
    const body = AdminRetry.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) return c.json({ error: "bad body" }, 400);
    const r = await ctx.d1
      .prepare(
        "update job_runs set status = 'queued', queued_at = ?, retry_at = null, error = null, dispatched_at = null where key = ? and status = 'failed'",
      )
      .bind(istText(ctx.now()), body.data.key)
      .run();
    const changed = r?.meta?.changes ?? r?.changes ?? 0;
    if (!changed) return c.json({ error: "only a failed Job can be tried again" }, 409);
    return c.json({ key: body.data.key, status: "queued" });
  });
  return app;
}

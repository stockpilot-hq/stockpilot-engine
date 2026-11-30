import {
  type Colour,
  datasets,
  type HealthPart,
  Heartbeat,
  PARTS,
  type PauseNote,
} from "@stockpilot/contract";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { githubFromEnv } from "../../../adapters/src/github";
import { checkResults, heartbeats, writeBudget } from "../../drizzle/core";
import { depChecks, promiseResults } from "../../drizzle/ops";
import { type Ctx, istDay, istText, rawBody } from "../app";
import { latest as latestBackup } from "../backup/routes";
import { calendarStatus, loadCalendar } from "../calendar/routes";
import { isReleasePaused, pauseRole, readPauseLog } from "../controls/controls";
import { publicReason } from "../controls/pausenote";
import { JobOutcome, recordJobResult } from "./jobhealth";
import { raiseLateJobs } from "./late";

const RANK: Record<Colour, number> = { green: 0, amber: 1, red: 2 };

export async function healthParts(ctx: Ctx): Promise<HealthPart[]> {
  const beats = new Map((await ctx.db.select().from(heartbeats)).map((b) => [b.part, b]));
  const now = istText(ctx.now());
  return PARTS.map((part): HealthPart => {
    if (part === "worker")
      return {
        part,
        status: "green",
        version: ctx.version,
        last_beat: now,
        last_success: now,
        error: null,
        next_expected_by: null,
        overdue: false,
      };
    const b = beats.get(part);
    if (!b)
      return {
        part,
        status: "amber",
        version: null,
        last_beat: null,
        last_success: null,
        error: "no beat yet",
        next_expected_by: null,
        overdue: false,
      };
    // IST text of one offset sorts as time, so a string compare is a time compare.
    const overdue = b.nextExpectedBy !== null && now > b.nextExpectedBy;
    return {
      part,
      version: b.version,
      last_beat: b.at,
      last_success: b.lastSuccess,
      error: b.error,
      next_expected_by: b.nextExpectedBy,
      overdue,
      status: !b.ok || overdue ? "red" : "green",
    };
  });
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/heartbeat", ctx.guard.ingest, async (c) => {
    const req = Heartbeat.safeParse(JSON.parse(rawBody(c) || "null"));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const b = req.data;
    if (!(PARTS as readonly string[]).includes(b.part))
      return c.json({ error: "unknown part" }, 400);
    const row = {
      part: b.part,
      version: b.version,
      at: b.at,
      ok: b.ok,
      error: b.error,
      nextExpectedBy: b.next_expected_by,
    };
    await ctx.db
      .insert(heartbeats)
      .values({ ...row, lastSuccess: b.ok ? b.at : null })
      .onConflictDoUpdate({
        target: heartbeats.part,
        // a failed beat keeps the last success it had
        set: b.ok ? { ...row, lastSuccess: b.at } : row,
      });
    return c.json({ ok: true });
  });

  // A Job reports its own result when it ends (D16): refused is skipped (amber), only an error is red.
  app.post("/api/health/job", ctx.guard.ingest, async (c) => {
    let json: unknown = null;
    try {
      json = JSON.parse(rawBody(c) || "null");
    } catch {
      // falls to the 400 below
    }
    const req = JobOutcome.safeParse(json);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const github = githubFromEnv(ctx.env as Record<string, string | undefined>);
    const r = await recordJobResult(ctx, req.data, github);
    // The missed-run check rides on every Job's own report: no timer of its own (#272).
    if (github) await raiseLateJobs(ctx, github).catch(() => []);
    return c.json(r);
  });

  // Today's write count, for the Job retry chain: a retry never takes the day past 60% of the limit (D13).
  app.get("/api/health/writes", ctx.guard.ingest, async (c) => {
    const { used, limit } = await ctx.writes.status();
    return c.json({ used, limit });
  });

  app.get("/api/health", ctx.guard.secret, async (c) => {
    const parts = await healthParts(ctx);
    // The calendar's own coverage check folds into its part: too few days ahead turns it amber.
    const cal = calendarStatus(await loadCalendar(ctx), istDay(ctx.now()));
    const calPart = parts.find((p) => p.part === "job.calendar");
    if (calPart && cal.status !== "green") {
      if (RANK[cal.status] > RANK[calPart.status]) calPart.status = cal.status;
      calPart.error = calPart.error ? `${calPart.error}; ${cal.message}` : cal.message;
    }
    const checks = (await ctx.db.select().from(checkResults).orderBy(checkResults.checkId)).map(
      (r) => ({
        id: r.checkId,
        ok: r.ok,
        at: r.at,
        detail: r.detail,
      }),
    );
    // Newest day first, so the first row seen per promise is its latest.
    const seen = new Set<string>();
    const promises = (await ctx.db.select().from(promiseResults).orderBy(desc(promiseResults.day)))
      .filter((r) => !seen.has(r.promise) && seen.add(r.promise))
      .map((r) => ({ promise: r.promise, day: r.day, ok: r.ok, detail: r.detail, at: r.at }))
      .sort((a, b) => a.promise.localeCompare(b.promise));
    const dependencies = (await ctx.db.select().from(depChecks).orderBy(depChecks.dep)).map(
      (r) => ({
        dep: r.dep,
        ok: r.ok,
        detail: r.detail,
        fallback: r.fallback,
        at: r.at,
      }),
    );
    const worst = parts.reduce<Colour>(
      (w, p) => (RANK[p.status] > RANK[w] ? p.status : w),
      "green",
    );
    const overall: Colour = checks.some((k) => !k.ok) ? "red" : worst;
    const backup = (await latestBackup(ctx)) as {
      backup: unknown;
      drill: unknown;
    };
    return c.json({
      at: istText(ctx.now()),
      version: ctx.version,
      overall,
      parts,
      checks,
      promises,
      dependencies,
      backup,
      writes: await ctx.writes.status(),
    });
  });

  // Public, no secret, no data: builders and dispatchers read check results and budgets here.
  // The pause and version come from KV and the build, so a refusing database still answers them (brief D9):
  // `db: "refused"` then stands in for the checks and budgets, and deploy and rollback still read the pause.
  app.get("/api/status", async (c) => {
    const paused = await isReleasePaused(ctx).catch(() => null);
    if (paused === null) return c.json({ error: "pause flag unreadable" }, 503);
    // Who paused, when and why (newest log entry), so a deploy skipped by the pause can say so. KV, so it answers too.
    const last = paused ? (await readPauseLog(ctx))[0] : undefined;
    const pause = last
      ? {
          pause: {
            actor: pauseRole(last.actor),
            at: last.at,
            reason: publicReason(last.reason),
          } satisfies PauseNote,
        }
      : {};
    try {
      const checks = Object.fromEntries(
        (await ctx.db.select().from(checkResults)).map((r) => [r.checkId, { ok: r.ok, at: r.at }]),
      );
      const today = new Map(
        (
          await ctx.db
            .select()
            .from(writeBudget)
            .where(eq(writeBudget.day, istDay(ctx.now())))
        ).map((w) => [w.dataset, w.writes]),
      );
      const budgets = Object.fromEntries(
        Object.values(datasets).map((d) => {
          const used = today.get(d.name) ?? 0;
          return [
            d.name,
            { used, limit: d.writeBudget, percent: Math.round((used / d.writeBudget) * 1000) / 10 },
          ];
        }),
      );
      return c.json({
        at: istText(ctx.now()),
        version: ctx.version,
        paused,
        ...pause,
        db: "ok",
        checks,
        budgets,
      });
    } catch {
      return c.json({
        at: istText(ctx.now()),
        version: ctx.version,
        paused,
        ...pause,
        db: "refused",
        checks: {},
        budgets: {},
      });
    }
  });

  return app;
}

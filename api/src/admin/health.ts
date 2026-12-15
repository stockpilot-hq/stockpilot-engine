import {
  type Colour,
  type HealthPart,
  Heartbeat,
  istText,
  PARTS,
  SourceRows,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { githubFromEnv } from "../../../adapters/src/github";
import { heartbeats } from "../../drizzle/core";
import { type Ctx, rawBody } from "../app";
import { JobOutcome, recordJobResult } from "./jobhealth";
import { recordSources } from "./sourcehealth";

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

export function healthRoutes(ctx: Ctx) {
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
    return c.json(r);
  });

  // A run's outcomes by source (ADR 0030): one database row per source, sent once with the Job summaries. No KV write.
  app.post("/api/health/sources", ctx.guard.ingest, async (c) => {
    let json: unknown = null;
    try {
      json = JSON.parse(rawBody(c) || "null");
    } catch {
      // falls to the 400 below
    }
    const req = SourceRows.safeParse(json);
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await recordSources(ctx, req.data.rows);
    return c.json({ ok: true, sources: req.data.rows.length });
  });

  app.get("/api/health", ctx.guard.secret, async (c) => {
    const parts = await healthParts(ctx);
    const worst = parts.reduce<Colour>(
      (w, p) => (RANK[p.status] > RANK[w] ? p.status : w),
      "green",
    );
    return c.json({
      at: istText(ctx.now()),
      version: ctx.version,
      overall: worst,
      parts,
    });
  });

  return app;
}

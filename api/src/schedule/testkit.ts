// Test helpers for pressing a Job button: the real app over SQLite with a fake GitHub bot.
import type { CalendarRow } from "@stockpilot/contract";
import { SqliteD1 } from "../../../adapters/src/core";
import { type FakeGithub, fakeGithub } from "../../../adapters/src/github";
import { loadRegistry } from "../../migrate/discover";
import { createApp, type Env, istText, sign } from "../app";
import { jobRoutes } from "../jobs/routes";
import type { Core } from "../jobs/runtime";
import { publishPartsTo, smallParts } from "../previewseed/parts";
import { KEY } from "../testkit";
import { scheduleRoutes } from "./routes";

export async function scheduleApp(
  opts: { now?: () => Date; failDispatch?: () => boolean; env?: Partial<Env> } = {},
) {
  const db = new SqliteD1();
  const github: FakeGithub = fakeGithub({ failDispatch: opts.failDispatch });
  const registry = await loadRegistry();
  registry.areas = registry.areas.map((a) =>
    a.name === "schedule"
      ? { ...a, routes: (ctx) => scheduleRoutes(ctx, { github }) }
      : a.name === "jobs"
        ? { ...a, routes: (ctx) => jobRoutes(ctx) }
        : a,
  );
  const env = {
    INGEST_HMAC_KEY: KEY,
    HEALTH_SECRET: "h".repeat(24),
    SP_ENV: "dev",
    ...opts.env,
  } as never;
  const app = createApp({ d1: db, env, registry, version: "v1", now: opts.now });
  // The first request applies the migrations.
  await app.request("/api/ping");
  const core = (now: Date): Core => ({ d1: db, env, now: () => now, version: "v1" });
  const signed = async (method: string, path: string, body?: unknown) => {
    const raw = body === undefined ? "" : JSON.stringify(body);
    return app.request(path, {
      method,
      body: body === undefined ? undefined : raw,
      headers: { "content-type": "application/json", "x-signature": await sign(KEY, raw) },
    });
  };
  return {
    app,
    db,
    github,
    core,
    press: (body: Record<string, unknown>) =>
      app.request("/api/job/press", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    begin: (body: Record<string, unknown>) => signed("POST", "/api/job/begin", body),
    /** Put the calendar dataset's current run in place without going through the door. */
    async setCalendar(rows: Partial<CalendarRow>[]) {
      const blank = {
        reason: null,
        symbol: null,
        old_shares: null,
        new_shares: null,
        new_symbol: null,
      };
      await db.prepare("delete from parts where dataset = 'calendar'").run();
      await db.prepare("delete from pointers where dataset = 'calendar'").run();
      await publishPartsTo(
        db,
        "calendar",
        "c1",
        smallParts(rows.map((r) => ({ ...blank, ...r }))),
        { asOf: "2026-11-26", rows: rows.length },
      );
    },
    /** Mark a keyed Job failed with a retry time and an attempt count. */
    async fail(key: string, retryAt: string | null, error: string, attempts: number) {
      await db
        .prepare(
          "update job_runs set status = 'failed', error = ?, retry_at = ?, attempts = ?, finished_at = ? where key = ?",
        )
        .bind(error, retryAt, attempts, istText(new Date()), key)
        .run();
    },
  };
}

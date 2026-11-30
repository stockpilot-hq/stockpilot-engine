// Admin's backend: release pause, pause per Job kind, feature flags, the layout row, Recompute last N days.
import {
  AdminLayout,
  type AdminState,
  datasets,
  FlagWrite,
  JobPauseAdminRequest,
  PAUSE_DOOR_WINDOW_SECONDS,
  PAUSE_RELEASES,
  RecomputeRequest,
  ReleasePauseDoorRequest,
  ReleasePauseRequest,
} from "@stockpilot/contract";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { layout } from "../../drizzle/layout";
import { type Ctx, istDay, istText, rawBody } from "../app";
import { ownerOnly } from "../auth/lib";
import {
  changeReleasePause,
  claimPauseNonce,
  getFlags,
  kvOf,
  readPauseLog,
  setFlag as setControlFlag,
} from "../controls/controls";
import { scheduleRoutes } from "../schedule/routes";
import { ENGINE_REPO } from "../schedule/tick";

const DAY = 86_400_000;
const json = async (c: { req: { json: () => Promise<unknown> } }) =>
  c.req.json().catch(() => undefined);

/** Where production can live: the two Cloudflare accounts, or `preview` for a dry run (restore into the preview database only). */
export const MOVE_TARGETS = ["account1", "account2", "preview"] as const;

export function adminRoutes(ctx: Ctx, opts: { github?: GithubBot } = {}) {
  const app = new Hono();
  const db = drizzle(ctx.d1);
  const github = () => opts.github ?? githubFromEnv(ctx.env as Record<string, string | undefined>);
  const setFlag = (key: string, enabled: boolean, actor: string) =>
    key === PAUSE_RELEASES
      ? changeReleasePause(ctx, { paused: enabled, actor, reason: "Admin flag write" })
      : setControlFlag(ctx, key, enabled);
  const personOf = (c: unknown) =>
    (c as { get(k: string): string | undefined }).get("person") ?? "owner";

  app.get("/api/admin/state", ctx.guard.person, async (c) => {
    const fl = await getFlags(ctx);
    const pauses = (await ctx.d1.prepare("select kind from job_pauses order by kind").all()) as {
      results: { kind: string }[];
    };
    const [l] = await db.select().from(layout).limit(1);
    const parsed = l ? AdminLayout.safeParse(JSON.parse(l.json)) : null;
    const state = {
      release_paused: fl[PAUSE_RELEASES] === true,
      paused_kinds: pauses.results.map((r) => r.kind),
      flags: fl,
      layout: parsed?.success ? parsed.data : null,
      pause_log: (await readPauseLog(ctx)).slice(0, 5),
    } as AdminState;
    return c.json(state);
  });

  app.put("/api/admin/release-pause", ctx.guard.person, async (c) => {
    const req = ReleasePauseRequest.safeParse(await json(c));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await changeReleasePause(ctx, {
      paused: req.data.paused,
      actor: personOf(c),
      reason: "Admin switch",
    });
    return c.json({ paused: req.data.paused });
  });

  // An agent's pause or resume, signed with the Job door key. The reason, a fresh timestamp and a nonce never seen
  // before are all required: a captured request cannot be sent again. Everything it needs lives in KV, so it works
  // while the database refuses (the usual time to want a pause).
  app.post("/api/door/release-pause", ctx.guard.ingest, async (c) => {
    let body: unknown;
    try {
      body = JSON.parse(rawBody(c));
    } catch {
      return c.json({ error: "bad body" }, 400);
    }
    const req = ReleasePauseDoorRequest.safeParse(body);
    if (!req.success) {
      const field = req.error.issues[0]?.path[0];
      const what: Record<string, string> = {
        reason: "reason required: say why, in 5 to 300 characters",
        ts: "timestamp required (unix seconds)",
        nonce: "nonce required: 16 to 64 letters, digits, - or _",
        paused: "paused must be true or false",
      };
      return c.json({ error: what[String(field)] ?? "bad body" }, 400);
    }
    if (!kvOf(ctx)) return c.json({ error: "the controls store is not available" }, 503);
    const nowS = Math.floor(ctx.now().getTime() / 1000);
    if (Math.abs(nowS - req.data.ts) > PAUSE_DOOR_WINDOW_SECONDS)
      return c.json(
        { error: `stale timestamp: must be within ${PAUSE_DOOR_WINDOW_SECONDS} seconds of now` },
        400,
      );
    // A request may be valid for up to twice the window (timestamp ahead, then behind), so the nonce outlives that.
    if (!(await claimPauseNonce(ctx, req.data.nonce, 2 * PAUSE_DOOR_WINDOW_SECONDS + 60)))
      return c.json({ error: "nonce already used: sign a new request" }, 409);
    await changeReleasePause(ctx, {
      paused: req.data.paused,
      actor: req.data.actor ?? "agent",
      reason: req.data.reason,
    });
    return c.json({ paused: req.data.paused });
  });

  app.put("/api/admin/job-pause", ctx.guard.person, async (c) => {
    const req = JobPauseAdminRequest.safeParse(await json(c));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await ctx.d1
      .prepare(
        req.data.paused
          ? "insert or replace into job_pauses (kind, paused_at) values (?, ?)"
          : "delete from job_pauses where kind = ? and ? is not null",
      )
      .bind(req.data.kind, istText(ctx.now()))
      .run();
    return c.json({ kind: req.data.kind, paused: req.data.paused });
  });

  app.put("/api/admin/flags", ctx.guard.person, async (c) => {
    const req = FlagWrite.safeParse(await json(c));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await setFlag(req.data.key, req.data.enabled, personOf(c));
    return c.json(req.data);
  });

  app.put("/api/admin/layout", ctx.guard.person, async (c) => {
    const body = AdminLayout.safeParse(await json(c));
    if (!body.success) return c.json({ error: "bad body" }, 400);
    const row = { key: "default", json: JSON.stringify(body.data), updatedAt: istText(ctx.now()) };
    await db.insert(layout).values(row).onConflictDoUpdate({ target: layout.key, set: row });
    return c.json({ layout: body.data });
  });

  // Recompute: one Job through the button path (pause, duplicate and dispatch rules stay in one place).
  app.post("/api/admin/recompute", ctx.guard.person, async (c) => {
    const req = RecomputeRequest.safeParse(await json(c));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const ds = (datasets as Record<string, (typeof datasets)[keyof typeof datasets]>)[
      req.data.dataset
    ];
    if (!ds) return c.json({ error: "no such dataset" }, 404);
    if (!ds.recomputable) return c.json({ error: `${ds.name} cannot be recomputed` }, 400);
    const to = istDay(ctx.now());
    const from = istDay(new Date(ctx.now().getTime() - (req.data.days - 1) * DAY));
    const headers = new Headers(c.req.raw.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    return scheduleRoutes(ctx, { github: opts.github }).request("/api/job/press", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: ds.job, subject: ds.name, from, to, rerun: true }),
    });
  });

  // Move production: start the `move` workflow (docs/cutover-v3.md). The workflow holds, backs up, restores, checks
  // counts and switches the front door; each step is reported to the front door and read back by Admin.
  app.post("/api/admin/move", ownerOnly(ctx), async (c) => {
    const body = (await json(c)) as { target?: unknown } | undefined;
    const target = MOVE_TARGETS.find((t) => t === body?.target);
    if (!target) return c.json({ error: "bad target" }, 400);
    const bot = github();
    if (!bot) return c.json({ error: "the dispatcher has no bot key yet" }, 503);
    try {
      await bot.dispatchWorkflow({
        repo: ENGINE_REPO,
        workflow: "move.yml",
        ref: "main",
        inputs: { target },
      });
    } catch {
      return c.json({ error: "GitHub refused the dispatch" }, 502);
    }
    return c.json({ target, dry_run: target === "preview" });
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return adminRoutes(ctx);
}

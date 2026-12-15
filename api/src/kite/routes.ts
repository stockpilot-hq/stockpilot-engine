// Sync: tap, log in to Kite, the callback stores raw holdings and trades (read endpoints only) and says
// how many things changed. Refresh: the button starts the documents workflow in the private repo.
import type { SyncStatus } from "@stockpilot/contract";
import { istDay } from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type KiteClient, kiteFromEnv } from "../../../adapters/src/kite";
import type { Ctx } from "../app";
import { PRIVATE_REPO } from "../dispatch";
import { lastSync, storeSync } from "./sync";
import { syncDot } from "./syncdot";

export const DOCUMENTS_WORKFLOW = "documents.yml";

export function kiteRoutes(ctx: Ctx, opts: { kite?: KiteClient; github?: GithubBot } = {}) {
  const app = new Hono();
  const envOf = () => ctx.env as Record<string, string | undefined>;
  const kite = () => opts.kite ?? kiteFromEnv(envOf());
  const github = () => opts.github ?? githubFromEnv(envOf());

  app.get("/kite/login", ctx.guard.person, (c) => {
    const k = kite();
    if (!k) return c.json({ error: "Kite is not set up yet." }, 503);
    return c.redirect(k.loginUrl(), 302);
  });

  app.get("/kite/callback", ctx.guard.person, async (c) => {
    const k = kite();
    if (!k) return c.json({ error: "Kite is not set up yet." }, 503);
    const requestToken = c.req.query("request_token");
    if (!requestToken || c.req.query("status") === "error")
      return c.json({ error: "Kite login did not complete." }, 400);
    const token = await k.exchange(requestToken);
    if (!token) return c.json({ error: "Kite refused the login. Press Sync to try again." }, 502);
    let stored: Awaited<ReturnType<typeof storeSync>>;
    try {
      stored = await storeSync(ctx, await k.read(token));
    } catch {
      return c.json({ error: "Kite did not answer. Press Sync to try again." }, 502);
    }
    return c.redirect(`/sync?synced=1&changes=${stored.changes}`, 302);
  });

  app.get("/api/sync", ctx.guard.person, async (c) => {
    const last = await lastSync(ctx);
    const status: SyncStatus = {
      synced_at: last?.fetched_at ?? null,
      changes: last?.changes ?? null,
      steps: last
        ? [
            { id: "login", state: "ok", count: null },
            { id: "holdings", state: "ok", count: last.holdings },
            { id: "trades", state: "ok", count: last.trades },
            { id: "done", state: "ok", count: last.changes ?? 0 },
          ]
        : [],
      sync_dot: syncDot(last?.fetched_at ?? null, ctx.now()),
    };
    return c.json(status);
  });

  // Refresh: the button starts the documents workflow in the private repo. A press while one runs starts another; the workflow's
  // own concurrency group runs them one at a time.
  app.post("/api/refresh", ctx.guard.person, async (c) => {
    const bot = github();
    if (!bot) return c.json({ error: "the dispatcher has no bot key yet" }, 503);
    const day = istDay(ctx.now());
    try {
      await bot.dispatchWorkflow({
        repo: PRIVATE_REPO,
        workflow: DOCUMENTS_WORKFLOW,
        ref: "main",
        inputs: { kind: "documents", subject: "drive", day, from: day, to: day },
      });
    } catch {
      return c.json({ error: "GitHub refused the dispatch. Press Refresh again." }, 502);
    }
    return c.json({ status: "queued" });
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return kiteRoutes(ctx);
}

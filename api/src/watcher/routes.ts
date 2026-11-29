// A red smoke check in the deploy step (D17) tells the App here; the App pauses releases and rolls back.
import { Hono } from "hono";
import { platformFromEnv } from "../../../adapters/src/cloudflare";
import { githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, rawBody } from "../app";
import { rollBack } from "./watcher";

export default function routes(ctx: Ctx) {
  const app = new Hono();
  app.post("/api/deploy/red", ctx.guard.ingest, async (c) => {
    let detail = "smoke check red";
    try {
      const d = (JSON.parse(rawBody(c) || "{}") as { detail?: unknown }).detail;
      if (typeof d === "string" && d) detail = d.slice(0, 500);
    } catch {
      // a body that is not JSON keeps the default detail
    }
    const env = ctx.env as Record<string, string | undefined>;
    const github = githubFromEnv(env) ?? {
      openIssue: async () => 0,
    };
    const r = await rollBack(
      { d1: ctx.d1, env: ctx.env, now: ctx.now, version: ctx.version } as never,
      { github, platform: platformFromEnv(env) },
      detail,
    );
    return c.json(r);
  });
  return app;
}

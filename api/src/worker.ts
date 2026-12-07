// Cloudflare entry: the same app the Node server runs, over D1. Only /api/* and the sign-in paths reach this Worker
// (wrangler.toml run_worker_first); static files are served by the platform. Its cron only dispatches GitHub runs (`cron.ts`, ADR 0018); no queue, and nothing else runs on a timer.
import { githubFromEnv } from "../../adapters/src/github";
import { createApp, type Env } from "./app";
import { runScheduled } from "./cron";
import { registry, version } from "./generated/registry";

type Bindings = Env & {
  DB: unknown;
  GITHUB_APP_ID?: string;
  GITHUB_INSTALLATION_ID?: string;
  GITHUB_APP_KEY?: string;
  SITE_URL?: string;
  CF_DEPLOY_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_WORKER_NAME?: string;
  /** Read-only analytics token: Cloudflare usage is read once a day into the health record. */
  CF_ANALYTICS_TOKEN?: string;
};
let app: ReturnType<typeof createApp> | undefined;

export default {
  fetch(request: Request, env: Bindings): Response | Promise<Response> {
    app ??= createApp({ d1: env.DB, env, registry, version });
    return app.fetch(request);
  },
  async scheduled(event: { cron: string; scheduledTime: number }, env: Bindings): Promise<void> {
    const github = githubFromEnv(env as unknown as Record<string, string | undefined>);
    if (!github) throw new Error("the cron has no GitHub App key to dispatch with");
    await runScheduled(event, github);
  },
};

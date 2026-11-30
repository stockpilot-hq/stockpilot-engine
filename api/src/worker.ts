// Cloudflare entry: the same app the Node server runs, over D1. Only /api/* and the sign-in paths reach this Worker
// (wrangler.toml run_worker_first); static files are served by the platform. No cron and no queue: nothing here runs on a timer.
import { createApp, type Env } from "./app";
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
};

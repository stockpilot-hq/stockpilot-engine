# Worker settings for deploy watching

The duties read these from the Worker environment (`platformFromEnv`, `storePromises`).

| Name | Kind | Where it is set | Purpose |
| --- | --- | --- | --- |
| `CF_ANALYTICS_TOKEN` | secret | dashboard (`wrangler secret put`) | Read-only analytics token; without it the daily usage record says `skipped` |
| `CF_DEPLOY_TOKEN` | secret | dashboard (`wrangler secret put`) | API token that may roll the Worker back |
| `CF_ACCOUNT_ID` | variable | dashboard | Cloudflare account that owns the Worker |
| `CF_WORKER_NAME` | variable | `wrangler.toml` `[vars]` | Worker to roll back (default `stockpilot-app`) |
| `SITE_URL` | variable | dashboard | Public address of the site, for store promises |

Rollback needs both `CF_DEPLOY_TOKEN` and `CF_ACCOUNT_ID`; without either, the duty runs with no platform and skips rollback.
Never put the token in git. Preview (`wrangler.preview.toml`) leaves all four unset on purpose.

## Sign-in settings

| Name | Kind | Purpose |
| --- | --- | --- |
| `SP_BOT_KEY` | secret | The checking robot posts it as `Authorization: Bearer ...` to `/login/bot` and gets a one-hour session as person `bot`. It reads everything and makes normal app writes; Kite login and sync, sign-in, people and secrets answer it as signed out. 32+ characters; unset turns the bot off. |
| `GOOGLE_CLIENT_ID` | variable | Public OAuth client id for "Continue with Google" (`wrangler.toml` `[vars]`). Redirect path `/login/google/callback` on the origin of `SITE_URL`. |

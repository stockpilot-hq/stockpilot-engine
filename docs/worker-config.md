# Worker settings

The Worker reads these from its environment.

| Name | Kind | Where it is set | Purpose |
| --- | --- | --- | --- |
| `CF_ANALYTICS_TOKEN` | secret | dashboard (`wrangler secret put`) | Read-only analytics token; without it the daily usage record says `skipped` |
| `CF_ACCOUNT_ID` | variable | dashboard | Cloudflare account that owns the Worker |
| `CF_WORKER_NAME` | variable | `wrangler.toml` `[vars]` | The Worker's name (default `stockpilot-app`) |

Never put a token in git. Preview (`wrangler.preview.toml`) leaves these unset on purpose.

## Sign-in settings

| Name | Kind | Purpose |
| --- | --- | --- |
| `SP_BOT_KEY` | secret | The checking robot posts it as `Authorization: Bearer ...` to `/login/bot` and gets a one-hour session as person `bot`. It reads everything and makes normal app writes; Kite login and sync, sign-in, people and secrets answer it as signed out. 32+ characters; unset turns the bot off. |
| `GOOGLE_CLIENT_ID` | variable | Public OAuth client id for "Continue with Google" (`wrangler.toml` `[vars]`). Redirect path `/login/google/callback` on the app's own origin. |

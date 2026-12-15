# Cloud environment

All work runs in cloud sessions; there is no VM. Sessions start on the personal cloud environment `stockpilot`, which holds this repository, allows package managers, MCP servers, the hosts `stockpilot-app.stockpilotgn.workers.dev` and `stockpilotgn.pages.dev`, and runs this setup script when a container is built:

```bash
#!/bin/bash
set -e
if [ -d stockpilot-engine ]; then
  cd stockpilot-engine
  corepack enable
  corepack prepare pnpm@10.12.1 --activate
  pnpm install --frozen-lockfile
  pnpm gen
  command -v uv >/dev/null || pip install uv
  uv sync --frozen --project py
fi
```

Change it with `update_environment` from a session running on it, never by a committed hook. Sessions run in Auto mode so they don't stop for permission prompts.

## What stopped earlier sessions

- **Pull requests:** `gh pr create` is refused in cloud sessions. Open one with `gh api repos/stockpilot-hq/stockpilot-engine/pulls -f title=... -f head=... -f base=main -f body=...`.
- **The privacy check scans PR titles and bodies, not just code.** Company names, tickers and rupee amounts in a PR body fail it. Describe changes by Job, screen and count, and never by stock.
- **Usage limits:** never wait on a quota by hand. The Worker's write door refuses low-priority KV writes as the day fills (ADR 0029). A dry run (`run.yml` with `dry=true`) uses no Cloudflare quota.

## The model token (optional owner steps)

Workflows (`run.yml`, `morning.yml`, `news.yml`) read the model token from the `models` environment secret `MODEL_TOKEN_<n>`, where `<n>` is the repo variable `MODEL_ACCOUNT` (`1` or `2`; unset means `1`). The old `CLAUDE_CODE_OAUTH_TOKEN` secret is the fallback while `MODEL_TOKEN_<n>` is empty. Switching accounts is one variable, no code change.

Owner steps, none required until the first account runs out:

- Store each account's token (from `claude setup-token`) as `MODEL_TOKEN_1` and `MODEL_TOKEN_2` in Settings → Environments → `models`.
- Set the repo variable `MODEL_ACCOUNT` (Settings → Variables) to `1` or `2` to pick the account.

A run from a branch other than `main` has no token, so `model_read` and `news_tag` make no calls. The summary of such a dry run still says `model_read: would read N stocks`, from the same selection a real run uses (a dry run holds no door key, so it cannot read the holdings and watchlist; its N counts the top Ideas and triggered stocks only).

## Reading production from a cloud session

The `stockpilot` environment allows `stockpilotgn.pages.dev` and holds the bot key as a saved credential for that host (the proxy sends it as `Authorization: Bearer`; `SP_PROD_URL` names the site). Sign in with `curl -c jar -X POST $SP_PROD_URL/login/bot` (no header of your own), then read `/api/...` with `-b jar`. A bot session lasts an hour. A write sends `Origin: $SP_PROD_URL`; the Worker lists that origin in `SITE_ORIGINS` (`wrangler.account2.toml`), because it sees its own address behind the public one. Remove any test row you write.

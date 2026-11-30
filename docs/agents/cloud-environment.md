# Cloud environment

Spec sessions run on a cloud environment named `stockpilot-engine`. Each Claude account needs its own copy: environments don't cross accounts.

If the account has none, the session creates it with `create_environment` (the owner approves the prompt once):

- name `stockpilot-engine`, scope personal, repository `stockpilot-hq/stockpilot-engine`
- package managers and MCP servers allowed
- allowed host: `stockpilot-app.stockpilotgn.workers.dev` (preview)
- `switch_session`: none; the next session is started on it
- setup script:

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

The owner then adds the environment variable `SP_BOT_KEY` (the bot session key, used to sign in to preview) in Settings → Environments. Sessions run in Auto mode so they don't stop for permission prompts.

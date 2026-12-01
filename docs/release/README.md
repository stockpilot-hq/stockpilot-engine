# Release

Production deploys when someone dispatches `deploy.yml` on `main` (Cloudflare account 2): it applies the pending migrations, then runs `wrangler deploy --config wrangler.account2.toml`. There is no release pause, no smoke check, no rollback and no verify step (deleted in v3.2, #296; the app is pre-release, see `AGENTS.md`). Account 1 serves preview only (`wrangler.preview.toml`).

The session that owns the spec merges its PR when CI is green (auto-merge through the merge queue). Sessions leave their notes in commit messages, ending with a `Next:` line, and mark a blocked issue with a commit whose message starts with `STUCK:`.

No workflow on a timer reads production (`tools/gates/workflow_triggers.py`).

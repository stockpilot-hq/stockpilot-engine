# Release

A green `main` deploys to production on Cloudflare account 2: `promote` re-uses the build and runs `wrangler deploy --config wrangler.account2.toml`, then posts the What's new lines. There is no release pause, no smoke check, no rollback and no verify step (deleted in v3.2, #296; the app is pre-release, see `AGENTS.md`). Account 1 serves preview only (`wrangler.preview.toml`).

The session that owns the spec merges its PR when CI is green (auto-merge through the merge queue). Sessions leave their notes in commit messages, ending with a `Next:` line, and mark a blocked issue with a commit whose message starts with `STUCK:`.

No workflow on a timer reads production (`tools/gates/workflow_triggers.py`).

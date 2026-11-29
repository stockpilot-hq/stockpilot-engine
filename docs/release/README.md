# Release branches

`release/<N>-<slug>` branches carry the work of one v3 release issue. The session that owns the spec merges its PR when CI is green (auto-merge through the merge queue), and merging to `main` deploys: `promote` (and, on account 2, its `deploy-account2` job) runs the deploy decision, uploads, waits for the commit to be live and runs one smoke check. A red smoke rolls back and pauses releases. No owner step is involved. Sessions leave their notes in commit messages, ending with a `Next:` line, and mark a blocked issue with a commit whose message starts with `STUCK:`.

## The deploy decision

`api/migrate/deploy-decision.ts` is the one decision, used by `promote.yml` and `deploy-account2.yml`: pause flag off is `go`, on is `skip` (nothing is uploaded), unreadable or a crashing reader is `fail` (the run fails). It reads the flag from `/api/status`, which answers from the controls store while the database refuses. It runs after `pnpm install`, so it is built before it runs, and no shell step wraps it. No workflow on a timer reads production (`tools/gates/workflow_triggers.py`).

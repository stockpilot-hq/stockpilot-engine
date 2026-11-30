# Release branches

`release/<N>-<slug>` branches carry the work of one v3 release issue. The session that owns the spec merges its PR when CI is green (auto-merge through the merge queue), and merging to `main` deploys: `promote` (and, on account 2, its `deploy-account2` job) runs the deploy decision, uploads, waits for the commit to be live and runs one smoke check. A red smoke rolls back and pauses releases. No owner step is involved. Sessions leave their notes in commit messages, ending with a `Next:` line, and mark a blocked issue with a commit whose message starts with `STUCK:`.

## What the smoke judges

Two smokes exist, and both judge only the version that just went live, never what an earlier version left behind.

- The deploy step's smoke (`promote.ts smoke`): the status answers and reports the deployed commit. A database that refuses is amber, not red; a version still mid-deploy is pending, not a verdict. A red is judged twice, 30 seconds apart, and only one that holds rolls back and pauses.
- The watcher's smoke (every 15 minutes, in the version's first hour): a part is red only if it beat red on the live version, or was due after the live version went live and has not beaten. A beat stored before the version's first request (a failed `check_runner` beat from the last run, a part already overdue before the deploy such as the retired `duty.scheduler`) never counts. Spec-trace checks (`checks/C-*`) are never judged: they open issues, they do not roll back. A red seen while the deploy is still running, or one gone on the second run, rolls nothing back. A database that refuses reads is not a red version.

## The deploy decision

`api/migrate/deploy-decision.ts` is the one decision, used by `promote.yml` and `deploy-account2.yml`: pause flag off is `go`, on is `skip` (nothing is uploaded), unreadable or a crashing reader is `fail` (the run fails). It reads the flag from `/api/status`, which answers from the controls store while the database refuses. It runs after `pnpm install`, so it is built before it runs, and no shell step wraps it. A `skip` shows as a warning annotation and a step-summary line naming who paused (a role only: `owner`, `agent`, `bench` or `watcher`, never a person's name, since the logs are public), when and why (the newest `pause_log` entry, which `/api/status` carries while paused; the full actor stays in the log for Admin); it is not a failure. A skipped Job shows the same with its reason (`announce_skip` in `py/stockpilot/runtime/entry.py`) and starts no retry chain. No workflow on a timer reads production (`tools/gates/workflow_triggers.py`).

## Pausing from an agent

`POST /api/door/release-pause` (no cookie) is signed like every Job door call: `x-signature` is HMAC-SHA256 hex of the raw body under the Job door key. The body is `{paused, reason, ts, nonce}` and may carry `actor` (default `agent`). `reason` is 5 to 300 characters, `ts` is unix seconds within 300 seconds of the App's clock, `nonce` is 16 to 64 characters of `A-Za-z0-9_-` and works once. Refusals: 401 unsigned or wrongly signed, 400 missing reason, timestamp or nonce or a stale timestamp, 409 nonce reused, 503 no controls store. Everything is kept in KV, so it works while the database refuses. KV holds the flag (`pause_releases`), the last 20 changes in `pause_log` (newest first: `paused`, `actor`, `at`, `reason`) and each nonce for 11 minutes. The owner's Admin switch writes the same log with the signed-in person as actor. The pause is off by default and nothing flips it on a timer.

### Resuming after a fix-forward: the `release-pause` workflow

A red smoke rolls back and pauses releases. The session that fixed it forward puts releases back on with the `release-pause` workflow (Actions, Run workflow, or `gh workflow run release-pause.yml -f state=off -f reason="..."`). Inputs: `state` (`on` pauses, `off` resumes) and `reason` (required, 5 to 300 characters; an empty one is refused before any request is sent). The workflow signs the body with the Job door key (`INGEST_HMAC_KEY`, the secret every Job uses), adds a timestamp and a fresh nonce, and posts it to the door above. It starts only by hand, never on a timer, and needs no new secret.

Every pause or resume is on the log with who, when and why, whoever made it: the owner's Admin switch (the signed-in person), this workflow (the dispatching GitHub user), the bench (`bench`) and the post-deploy watcher (`watcher`). Admin shows the last five next to the switch. The bench keeps a claim on a pause only when it set it: a red bench sets the claim, a green one lifts the pause only while the claim stands, and any other change (Admin, this workflow, the watcher) clears it. So a pause set by an agent or the owner stays until one of them lifts it.

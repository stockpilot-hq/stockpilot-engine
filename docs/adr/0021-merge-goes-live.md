---
status: accepted
---
# A merge to main goes live; a live-site check closes work

**Context.** Until v4, deploy was dispatched by hand, and specs closed on merge before production proved them (#372, #388).

**Decision.**
- A green push to `main` applies D1 migrations and deploys the Worker, with no manual step.
- A merge reruns no Job and publishes nothing, so it spends no production quota (7 Dec 2026, spec #510: the rerun spent the day's KV writes). Jobs run from their schedule or by hand; a content check inside each run guards the data, and a dry run covers a PR that touches a morning Job.
- A small live-site check follows: one "site is up" request that reads no data. Tickets and specs close only when it passes.
- Pull-request checks still never touch Cloudflare. There is no automatic rollback before launch (owner, 5 Dec 2026).

**One lock for the model release (7 Dec 2026, spec #426).** Every workflow that publishes to the `model` release (morning, run.yml, and the news and quotes refreshes) waits in one concurrency group, `model-writes`, with `cancel-in-progress: false` everywhere: on 7 Dec overlapping runs deleted each other's assets (HTTP 404) because each held a group of its own. GitHub keeps one pending run per group and a newer pending run replaces it, so a refresh that cannot start is replaced by the next one (a stale refresh is worth nothing), but a refresh can also replace a pending long run (a long run that queues behind a running refresh is replaced by the next refresh within 5 minutes). That is accepted for now: rerunning morning by hand fixes it. `tools/gates/workflow_triggers.py` fails CI for a writer outside the group.

**Scheduling (7 Dec 2026, spec #510, #518).** The Worker's `scheduled()` handler (`api/src/cron.ts`, the one schedule; the 5 cron triggers are in `wrangler.account2.toml`, preview has none) only dispatches the group's workflow with the scheduled time as the `scheduled` input; every run summary prints "scheduled ..., started ...". It dispatches morning daily, weekly (`weekly.yml`) on Saturday and results (`results.yml`) daily in a results season and on Saturday otherwise, at 17:00 IST (11:30 UTC), after the 15:30 close. GitHub's `schedule:` lines in `morning.yml`, `news.yml` and `quotes.yml` stay for now as the backup. News and quotes are in the table but dispatch nothing while `WORKER_OWNS_MARKET_HOURS` is false, so they never run twice; when true they are dispatched in market hours only (weekdays 09:30 to 15:30 IST).
Follow-up after 3 on-time days (compare each summary's scheduled and start times):
1. Set `WORKER_OWNS_MARKET_HOURS = true` in `api/src/cron.ts` and update the tests that pin it to false.
2. Delete the `schedule:` lines of `morning.yml`, `news.yml` and `quotes.yml`, and move those three out of the `MORNING`, `NEWS`, `QUOTES` timer classes into `MANUAL` in `tools/gates/workflow_triggers.py` (with the matching gate tests).
3. Deploy; the Worker needs the GitHub App secrets (`GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_KEY`) set in production, as the Analyse button already does.

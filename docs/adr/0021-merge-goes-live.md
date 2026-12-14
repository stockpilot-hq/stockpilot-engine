---
status: accepted
---
# A merge to main goes live; a live-site check closes work

**Context.** Until v4, deploy was dispatched by hand, and specs closed on merge before production proved them (#372, #388).

**Decision.**
- A green push to `main` applies D1 migrations and deploys the Worker, with no manual step.
- A merge reruns no Job and publishes nothing, so it spends no production quota (7 Dec 2026, spec #510: the rerun spent the day's KV writes). Jobs run from their schedule or by hand; a content check inside each run guards the data, and a dry run covers a PR that touches a morning Job.
- A small live-site check follows: one "site is up" request that reads no data. Tickets and specs close only when it passes.
- The production-check runner this replaced is deleted (#617, 14 Dec 2026): its route, area checks field, results table and `check_runner` heartbeat part are gone; only the live-site check remains.
- Pull-request checks still never touch Cloudflare. There is no automatic rollback before launch (owner, 5 Dec 2026).

**One lock for the model release (7 Dec 2026, spec #426).** Every workflow that publishes to the `model` release (morning, run.yml, and the news and quotes refreshes) waits in one concurrency group, `model-writes`, with `cancel-in-progress: false` everywhere: on 7 Dec overlapping runs deleted each other's assets (HTTP 404) because each held a group of its own. GitHub keeps one pending run per group and a newer pending run replaces it, so a refresh that cannot start is replaced by the next one (a stale refresh is worth nothing), but a refresh can also replace a pending long run (a long run that queues behind a running refresh is replaced by the next refresh within 5 minutes). That is accepted for now: rerunning morning by hand fixes it. No gate checks this any more (the workflow-trigger gate was cut before launch, #614), so a new writer must join the group by hand.

**Scheduling (7 Dec 2026, spec #510, #518).** The Worker's `scheduled()` handler (`api/src/cron.ts`, the one schedule; the 5 cron triggers are in `wrangler.account2.toml`, preview has none) only dispatches the group's workflow with the scheduled time as the `scheduled` input; every run summary prints "scheduled ..., started ...". It dispatches morning daily, weekly (`weekly.yml`) on Saturday and results (`results.yml`) daily in a results season and on Saturday otherwise, at 17:00 IST (11:30 UTC), after the 15:30 close. News and quotes are dispatched by the Worker in market hours only (weekdays 09:30 to 15:30 IST): since 8 Dec 2026 (#549) `news.yml` and `quotes.yml` have no `schedule:` (GitHub's own schedule hardly fired; the 3-day comparison was skipped as a pre-release guard).
Done for all three (11 Dec 2026): `morning.yml`, `news.yml` and `quotes.yml` carry no `schedule:`; the Worker's cron is the only timer.
Deploy; the Worker needs the GitHub App secrets (`GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID`, `GITHUB_APP_KEY`) set in production, as the Analyse button already does.

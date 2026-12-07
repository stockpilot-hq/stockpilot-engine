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

---
status: accepted
---
# A merge to main goes live; a live-site check closes work

**Context.** Until v4, deploy was dispatched by hand, and specs closed on merge before production proved them (#372, #388).

**Decision.**
- A green push to `main` applies D1 migrations and deploys the Worker, with no manual step.
- After the deploy, the Jobs whose code or tables changed rerun, if their estimated rows fit the daily write budget. Otherwise the run says why it skipped them.
- A small live-site check follows. Every tab loads and holds data from today's run, reading at most a few hundred rows. Tickets and specs close only when it passes.
- Pull-request checks still never touch Cloudflare. There is no automatic rollback before launch (owner, 5 Dec 2026).

**One lock for the model release (7 Dec 2026, spec #426).** Every workflow that publishes to the `model` release (morning, the deploy rerun that calls it, run.yml, and the news and quotes refreshes) waits in one concurrency group, `model-writes`, with `cancel-in-progress: false` everywhere: on 7 Dec overlapping runs deleted each other's assets (HTTP 404) because each held a group of its own. GitHub keeps one pending run per group and a newer pending run replaces it, so a refresh that cannot start is replaced by the next one (a stale refresh is worth nothing), but a refresh can also replace a pending long run (a deploy rerun that queues behind a running refresh, about 5 of every 10 market-hours minutes, or behind a long run, is replaced by the next refresh within 5 minutes). That is accepted for now: the replaced rerun shows the deploy run as cancelled, its live check is skipped, and rerunning morning by hand fixes it. The group is held by the called workflow, never by deploy.yml (a caller in the same group would wait for itself). `tools/gates/workflow_triggers.py` fails CI for a writer outside the group.

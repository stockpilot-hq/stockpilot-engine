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

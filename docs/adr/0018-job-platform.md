---
status: accepted
---
# One Job platform; each Job built for one full run by hand

**Context.** Many Jobs share the same needs: polite fetching, caching, resuming, parallelism, reporting. Ad hoc Jobs and time-capped runs hide partial data. The glossary "Tick" removed the Worker timer; schedules return only at launch.

**Decision.**
- One Job platform: rate-limited clients, an HTTP and run cache, watermarks, a fan-out pool or matrix, content-hash publish (an unchanged result is not republished), and a DAG where a failing Job never skips an unrelated one. Each Job reports rows, time and coverage.
- Each Job is built for one full run started by hand: no time limits, no per-run caps, no sleep loops.
- Python with a uv lockfile.
- Schedules switch on only at launch: a 5-minute market-hours cycle (a Cloudflare cron tick dispatching GitHub) and one after-close run.

**Consequences.** Revives a timer on the Worker at launch, but only to dispatch GitHub; the Worker still runs no duty itself (glossary "Tick"). Rows-per-Job reporting keeps the free database budget visible.

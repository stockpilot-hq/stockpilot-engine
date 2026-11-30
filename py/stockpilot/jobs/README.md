# Jobs

Every Job is a GitHub Actions workflow in `.github/workflows/` that runs `python -m stockpilot.runtime <kind>` on a free
runner and publishes through the signed ingest door. The VM runs none of them. `tools/gates/workflow_triggers.py` (gate
`workflow-triggers`, plus `py/tests/ci_gates/test_job_schedules.py`) fails CI when a Job has no valid schedule, when the
news cadence drifts, when a workflow is not classified, or when a Job's reusable workflow asks for more permission than
its caller grants.

## Why the 29 Nov schedules never ran (#269)

What the repo and GitHub's public API show:

- The eleven crons merged on 29 Nov are valid, on `main`, and their workflows are `active`. No `schedule` run exists for
  any of them (the only scheduled runs in history are the old pre-v3 workflows of 26-27 Nov). Nothing in the cron
  syntax, the caller-to-`_job.yml` wiring (inputs, secrets) or the workflow state explains that.
- **Found and fixed: `_job.yml`'s `retry` job asks for `actions: write`, while every caller grants only `contents: read`.**
  A called workflow cannot raise its caller's permissions, so GitHub rejects the whole run at startup, scheduled or by
  hand. It landed on 30 Nov 05:16 UTC (spec 194, `retry`), so from then every Job run was refused before a runner
  started, and nothing in the log said why. The callers now grant `actions: write`, and the gate checks the pairing.
- **Not proven:** the same silence already held from 29 Nov 15:46 UTC to that commit, when `_job.yml` was valid. GitHub
  has no API that shows why a cron did not register, and a cloud session cannot dispatch one to test it (a Job run
  writes to production). So this note does not claim the permission mismatch alone explains the first window.
  Verify after merge: GitHub lists a `schedule` run for each Job in the run history (`event=schedule`). If a Job still
  has none after its first cron time, reopen #269 with that list.

## Schedules (UTC)

| Job | Cron | Notes |
| --- | --- | --- |
| usprices | `0 1 * * *` | |
| dividends | `15 1 * * *` | |
| calendar | `30 1 * * *` | |
| universe | `0 2 * * *` | |
| history | `30 15 * * 1-5` | trading days |
| mechanical | `0 16 * * 1-5` | trading days |
| market | `30 16 * * 1-5` | trading days |
| screen | `0 17 * * 1-5` | trading days |
| forecast | `30 17 * * 1-5` | trading days |
| lists | `0 18 * * 1-5` | trading days |
| funds | `30 18 * * *` | new: it was started by the removed Worker tick |
| record | `0 19 * * 1-5` | new, same reason; trading days |
| fundholdings | `30 4 * * 0` | new, same reason; weekly |
| facts | `30 21 * * *` | enabled again |
| news | every 15 min 03:30-10:00 weekdays, hourly otherwise (six crons in `NEWS_CRONS`) | new |

Dispatch only, on purpose: analyse, bench, fundcall, postmortem (they need models, v3.2 #251; also `disabled_manually` in
GitHub), archive (goes with `dataset_rows`, v3.1c), backup (started by the private repo's nightly step).

`facts` is `disabled_manually` on GitHub's side. A workflow file cannot re-enable itself: run
`gh workflow enable facts.yml` (or the Actions tab, Enable workflow) once after merge.

## Rows against the daily budget

Cloudflare free: 5,000,000 read and 100,000 written a day per account. The ingest door refuses a write that would take the
day past 60% (60,000 written) and the Job then reports "skipped: budget". Estimates, not measurements, for the dual-write
period (every row is written to Parts and to `dataset_rows`); the first full hand run replaces them with real counts.
Reads by Jobs through the door are small (the door looks up the run, not the dataset).

| Job | Runs a day | Rows written a run (Parts + `dataset_rows`) |
| --- | --- | --- |
| universe | 1 | about 8,000 |
| facts | 1 | about 8,000 |
| history | 1 on trading days | about 8,000 |
| mechanical | 1 on trading days | about 8,000 |
| screen | 1 on trading days | about 8,000 |
| forecast | 1 on trading days | about 8,000 (calls kept only where shown, about 200) |
| usprices | 1 | about 3,000 |
| funds | 1 | about 1,500 |
| dividends | 1 | about 1,000 |
| lists | 1 on trading days | about 500 |
| calendar, record | 1 each | about 300 each |
| market | 1 on trading days | about 100 |
| fundholdings | 1 a week | about 1,500 |
| news | 44 on a weekday, 24 at the weekend | a run writes only new items; at most 200 judged items a day, so about 400 a day with their impact rows |

Trading-day total: about 55,000 rows written if every dataset rewrites in full, under the door's 60,000 line with little
room; the nightly Jobs run in sequence from 15:30 UTC, so a late one can be skipped for budget. Writing Parts only
(v3.1c drops `dataset_rows`) roughly halves that. A skipped trading-only run writes nothing.

## Full hand run, in this order

Each depends on the one before it. Start one with `gh workflow run <name>.yml` (inputs `subject`, `day`, `from`, `to` are
optional); the cloud session reads the result from the run log. Run it once, not in a loop.

1. calendar, universe, usprices, dividends
2. history, mechanical
3. market, screen, forecast
4. lists, record
5. funds, fundholdings, facts
6. news

analyse, bench, fundcall and postmortem are skipped.

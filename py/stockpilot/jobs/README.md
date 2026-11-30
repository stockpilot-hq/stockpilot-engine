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

The cron of each scheduled Job is in `JOB_SCHEDULES` in `api/src/health/late.ts`; the test "the table matches the workflow
crons" in `api/src/health/late.test.ts` pins every one to its workflow file, so that table is the one to read and this
README does not repeat it. News runs every 15 minutes 03:30-10:00 on weekdays and hourly otherwise (six crons, `NEWS_CRONS`
in `tools/gates/workflow_triggers.py`).

The `record`, `fundholdings`, `funds`, `mechanical` and `universe` schedules were added because the Worker tick, which
used to start them, is gone.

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

## Logs on a public repo: counts, not names (#281)

Every Job kind is classed in `py/stockpilot/runtime/itemclass.py` (a test lists every kind and fails on an unclassed one).
A Job whose items come from the owners' own lists (`usprices`, `dividends`, `history`: the stocks they hold or watch)
prints counts only, failure lines and error text included: read, missed, held back. The names go to Admin's Job health in
the report the Job sends through the signed door (`ctx.admin_detail`, or `PrivateItemsError.private` on a failure). An
unclassed kind counts as private. Admin's detail keeps up to 2000 characters.

## Missed-run check (#272)

Each Job reports its result when it ends, and the Worker keeps the last one per Job (the "Job health"). A Job is **late**
when its last result is older than its schedule allows: the latest scheduled slot plus 3 hours of grace (GitHub starts
scheduled runs late), or, for news, more than 3 hours of silence. The table is `JOB_SCHEDULES` in
`api/src/health/late.ts`; a test pins each cron in it to the workflow's own, so a changed schedule fails CI until both agree.

- Admin lists every late Job under "Needs you", tagged `late`. A Job that never reported shows there too.
- One issue per late Job that has reported before is opened on this repo, labelled `job-late`, titled
  "Job <name> missed its run". None opens while one with that title is open; close it once the Job has run.
  A Job that has never reported is on Admin only: no issue is raised for it.
- It adds no timer. The issue is raised only when some Job reports its result (news does so every 15 minutes in market
  hours). If every Job stops at once, nothing reports, no issue is raised, and the stop shows on Admin only, when the page
  is read. It reads only the per-Job health (KV), no dataset rows.
- The release-pause door's nonce check is a get then a put on Workers KV, which is eventually consistent and has no
  put-if-absent. A signed request replayed inside its 300-second window can pass from another location or in the same
  instant, so a small replay risk remains inside that window; it can only repeat the same pause or resume.
- A trading-only Job that skips on a holiday still reports ("skipped: not a trading day"), so a holiday is not late.

## Running any Job by hand

Every Job workflow has `workflow_dispatch`, with the optional inputs `subject`, `day`, `from`, `to`, `rerun`. The workflow
file name is the Job name plus `.yml` (`history.yml`). From a cloud session `gh` has no token: use the GitHub tools
(`mcp__github__actions_run_trigger`, method `run_workflow`, `workflow_id` the file name, `ref` `main`), then read the run
with `mcp__github__actions_list` and its log with `mcp__github__get_job_logs`. A Job runs the commit it was dispatched at.
Dispatch one and read its log before the next; never in a loop. Each run writes to production, so a cloud session
dispatches only when the owner asked for it.

`rerun` (off by default): set it to run a Job again when the same day's run is locked as failed and out of tries (the retry
chain has given up), after the cause is fixed. Without it the door keeps refusing that day's run. Leave it off otherwise.
The door's daily-budget refusal still applies, so a rerun on a day past 60% of the write limit is skipped.
Schedules and the retry chain never set it.

## Full hand run, in this order

Each step needs the one before it. Dispatch as above; wait for a step's Jobs to finish green or skipped before the next
step. Rows are those of the table above (written per run, Parts and `dataset_rows` together); a whole pass is about
57,000 rows written, under the 60,000 line with little room, so run it once and not again the same day.

1. calendar, universe, usprices, dividends (about 12,300 rows)
2. history, mechanical (about 16,000)
3. market, screen, forecast (about 16,100)
4. lists, record (about 800)
5. funds, fundholdings, facts (about 11,000)
6. news (up to about 400)

analyse, bench, fundcall and postmortem are skipped.

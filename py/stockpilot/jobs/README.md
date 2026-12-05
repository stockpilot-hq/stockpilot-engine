# Jobs

Every Job is a GitHub Actions workflow in `.github/workflows/` that runs `python -m stockpilot.runtime <kind>` on a free
runner and publishes through the signed ingest door. The VM runs none of them. `tools/gates/workflow_triggers.py` (gate
`workflow-triggers`, plus `py/tests/ci_gates/test_job_schedules.py`) fails CI when a workflow carries a `schedule`, when a
workflow is not classified, or when a Job's reusable workflow asks for more permission than its caller grants.

## Schedules

feeds.yml, daily, saves the FII/DII flows (#327). Every other Job starts by `workflow_dispatch`, by hand or from a button. The Worker has no timer.

## Rows against the daily budget

Cloudflare free: 5,000,000 read and 100,000 written a day per account. A Job writes Parts and files through the publish
door and nothing else (ADR 0011): a full publish of every dataset is about 950 `parts` rows, plus one run-record row per
dataset (and the same number of old Parts dropped at the next finish). `calls_runs` is the largest at 528 Parts. The
records a Job keeps (calls, scores, the fund calls of a night, documents trades) are small rows written only where new.
Every Job's last log line, `rows written: N`, is its own count; the full-stack run reads it.

## Documents (upload)

`documents.yml` has no schedule: the Worker starts it with the upload id when the last piece of a file the owner added on the
Portfolio screen arrives (#368). Rows: the page's POST writes at most 25 `uploads` rows and one `upload_status` row per file
(a 10 MB file is 20); the Job reads at most 25 pieces, writes the trades it found (up to 5,000 for a first statement, a row
already stored with the same values writes nothing), then deletes the pieces. Logs and status carry counts only.

## Logs on a public repo: counts, not names (#281)

Every Job kind is classed in `py/stockpilot/runtime/itemclass.py` (a test lists every kind and fails on an unclassed one).
A Job whose items come from the owners' own lists (`usprices`, `dividends`, `history`: the stocks they hold or watch)
prints counts only, failure lines and error text included: read, missed, held back. The names go to Admin's Job health in
the report the Job sends through the signed door (`ctx.admin_detail`, or `PrivateItemsError.private` on a failure). An
unclassed kind counts as private. Admin's detail keeps up to 2000 characters.

## Running any Job by hand

Every Job workflow has `workflow_dispatch`, with the optional inputs `subject`, `day`, `from`, `to`, `rerun`. The workflow
file name is the Job name plus `.yml` (`history.yml`). From a cloud session `gh` has no token: use the GitHub tools
(`mcp__github__actions_run_trigger`, method `run_workflow`, `workflow_id` the file name, `ref` `main`), then read the run
with `mcp__github__actions_list` and its log with `mcp__github__get_job_logs`. A Job runs the commit it was dispatched at.
Dispatch one and read its log before the next; never in a loop. Each run writes to production, so a cloud session
dispatches only when the owner asked for it.

`rerun` (off by default): set it to run a Job again when the same day's run is locked as failed. Leave it off otherwise.

## Full hand run, in this order

Each step needs the one before it. Dispatch as above; wait for a step's Jobs to finish green or skipped before the next
step. A whole pass writes about a thousand rows of Parts plus the small records, far under the day's write budget.

1. calendar, universe, usprices, dividends (about 12,300 rows)
2. history, mechanical (about 16,000)
3. market, screen, forecast (about 16,100)
4. lists, record (about 800)
5. funds, fundholdings, facts (about 11,000)
6. news (up to about 400)

analyse, bench, fundcall and postmortem are skipped.

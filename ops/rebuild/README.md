# Production rebuild (v3.2, #312)

`.github/workflows/rebuild.yml` runs every Job once against production, in dependency order. It starts on a push to `main`
that touches this folder: merge a change to `request` (bump the number) to start it. It also runs by hand
(`workflow_dispatch`). Read the result in the run's job summary: one row per Job (result, `rows written`), then the
production screen timings.

A failed Job does not stop the rest. A Job locked as failed for the day is not re-run here; re-run it from its own workflow
with `rerun`. Output is public: counts, statuses and milliseconds only.

## Skipped on purpose

- `sync`: owner step (needs the Kite login). Holdings and trades are owner data and already in production.
- `bench`: a 90-minute benchmark, not a data Job.
- `fundcall` runs only when the `ops` environment has `SP_BOT_KEY` (it needs a fund id from `/api/funds`, which needs a sign-in).

## Order and row estimate

Rows written per Job are Parts, kept records and the run record (`rows written: N`). The estimate comes from the Parts layout
(`py/stockpilot/parts.py`): about 950 Parts for a full publish, `calls_runs` the largest at 528. Kept-record rows are guesses.
Production had already used some of today's 100,000 writes (38,000 on 30 Nov, reset 00:00 UTC), so the estimate is kept lean.

| # | Job | Writes | Basis |
| --- | --- | --- | --- |
| 1 | universe | 60 | stock slices plus the search index, run record |
| 2 | calendar | 2 | one `all` Part, run record |
| 3 | history | 80 | per-stock slices of 50 closes, run record |
| 4 | facts | 100 | per-stock slices, run record |
| 5 | mechanical | 2 | run summary only (the forecast file is a release, not rows) |
| 6 | screen | 60 | per-stock rank slices, run record |
| 7 | forecast | 730 | `calls_runs` 528 Parts, up to about 200 kept calls, run record |
| 8 | lists | 3 | `all` Parts, run record |
| 9 | market | 2 | one `all` Part, run record |
| 10 | record | 50 | run record, scores for calls already due (few on a new database) |
| 11 | funds | 345 | list and detail Parts, `fund_calls`, kept fund calls, run records |
| 12 | fundholdings | 30 | list and detail Parts, run record |
| 13 | usprices | 2 | run summary |
| 14 | dividends | 2 | run summary |
| 15 | news | 150 | one 190 KB Part, kept impact and judged rows (at most 200 model calls) |
| 16 | analyse x 10 | 30 | one kept analysis per stock on the ten-stock sample the full-stack run uses |
| 17 | fundcall | 3 | one kept fund call |
| 18 | postmortem | 5 | a few kept post-mortems |
| | **Total** | **about 1,660** | worst case about 3,300 if every dataset also drops a previous run's Parts at its finish |

That is about 2% of a day's write budget (3% worst case). Compare the summary's `rows written in all` line with it.

## Production timing and owner row counts

If the `ops` environment has the secret `SP_BOT_KEY`, the last job signs in as the bot (`POST /login/bot`, see
`docs/worker-config.md`) and opens each screen's route 5 times: `/api/today`, `/api/watchlist`, `/api/portfolio/holdings`,
`/api/stocks/<symbol>`, `/api/market/indices`. It logs the median in ms and the status, and flags any median over 1,500 ms.
It never logs a body. With no secret it prints one line saying the timing was skipped.

Owner row counts (against the #299 export) are not taken: no existing route returns table counts without returning the
rows themselves (`/api/admin` reports Job runs, not owner tables). Compare them by hand.

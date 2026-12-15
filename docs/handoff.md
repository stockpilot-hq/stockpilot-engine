# Handoff

The current state, for the next session. Overwrite this file when you finish work; don't add dated docs.

## Running specs (owner, 15 Dec 2026)

Two specs run in parallel, each in its own cloud session on its own account. They link only through native blocking edges between their tickets. Launch (#416, `ready-for-human`) is blocked by both.

Done: #594 v4.2.1 Clean base. Superseded on 15 Dec: #613, #564, #566, #565 (their decisions are in the two specs below).

### #640 v4.3 Budget and sources (account 1)

1. Do the spec's **Before the first ticket** steps. Its 19 tickets (#643–#661) are cut, with native blocking edges.
2. Run `/implement-spec #640`, one implementer subagent at a time; merge to `main` at each phase boundary the spec names.
3. Source health (#658) is on the integration branch: Admin's Sources section (#659) reads `sources` in the `/api/admin` answer (`AdminSource` in `contract/src/admin/admin.ts`).
4. The weekly live check (#660) first runs the Saturday after deploy: the owner enables Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests" once, then reads that run's summary and merges its `live-check/<day>` recordings pull request (it holds the first Yahoo, shareholding, surveillance and Atom captures; replace the hand-built fixtures in their tests with it). Its checks do not start by themselves on a pull request the workflow opens: push an empty commit or close and reopen it.
5. When the deploy check passes after the last merge, close the spec and overwrite this section.

### #641 v4.4 Web and forecast (account 2)

1. Do the spec's **Before the first ticket** steps, including the real-data check. Its 25 tickets (#662–#686) are cut; #671, #676 and #678 are blocked by tickets of #640.
2. Run `/implement-spec #641`, one implementer subagent at a time; web and Replay tickets first.
3. Real history comes from the `model` and `history-prices` releases and `data/nifty50_tri.csv`; #672 brings the releases local. A ticket that needs real data it cannot find stops and reports; it never measures on the made-up seed.
4. The weekly live check (#660) first runs the Saturday after deploy: the owner enables Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests" once, then reads that run's summary and merges its `live-check/<day>` recordings pull request (it holds the first Yahoo, shareholding, surveillance and Atom captures; replace the hand-built fixtures in their tests with it). Its checks do not start by themselves on a pull request the workflow opens: push an empty commit or close and reopen it.
5. When the deploy check passes after the last merge, close the spec and overwrite this section.

## Pending owner actions (from #594)

- The Worker's reader route was renamed to `/api/email/reader` (#620). The old family-word path now returns 404 (verified on production); the owner route is unchanged.
- Repo comments say the owner's Apps Script fetches `/api/email/owner` and `/api/email/reader` at 08:45. The script a VM session pulled with clasp (project `stockpilot`, version 6) has no such fetch: its `morning()` calls `/api/email/morning`, which 404s on production, and no code path found passes the reader path to its `send` operation.
- Unknown: which Google account and script actually sends the morning email. The Worker deploys under the second Cloudflare account, so the script may sit under the matching Google account (a guess).
- Open owner question: does the 08:45 email arrive today, and from which script? If not, the fix is a new change (`morning()` fetches the reader and owner pages and mails them), which needs the owner's decision.
- Decision still open: archived days were dropped (nothing ever wrote the table; production was not checked).

## Notes

- #640 needs the Worker's screen-store write door to count KV writes per quota day, and moves stock shard head, call and chance into one every-stock bundle. Its fast-content split changes what a stock shard holds, so read the empty-shard read in `web/src/panes/stock/useStockEntry.ts` first: a shard no stock hashes into is never stored.
- After a merge to `main`, check that `ci` started; if no run appears, start `deploy` by `workflow_dispatch`.
- Ideas for after the queue are in #612 (feature backlog); they go through `/triage`.
- The forecast research is in `docs/research/forecast-factors-india.md`. Its sources were read only through search summaries, so check the PDFs before any number becomes a constant.
- The glossary's Limits and Controls entries are out of date until #640's write door and health table land.

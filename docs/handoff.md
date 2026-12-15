# Handoff

The current state, for the next session. Overwrite this file when you finish work; don't add dated docs.

## Queue (owner, 14 Dec 2026)

Specs run one at a time, in this order. Each spec's Further Notes names the spec before and after it.

1. #613 v4.2.2 KV budget and health: fast content out of the stock shards, one write door, Job health in the database. **Next.** It has no tickets yet.
2. #564 v4.3 Reliable sources: one outbound call, an adapter per source, health per source, one Job runner.
3. #566 v4.4 Web: owner marks, one market clock, words that format, one live price, one list row, one Shown call.
4. #565 v4.5 One forecast.

Done: #594 v4.2.1 Clean base (closed 15 Dec 2026, deploy check passed).

## Next step

1. Run `/to-tickets #613` against the code as it is then. The owner pre-approves a breakdown that follows the spec: check the skill's three questions yourself instead of waiting.
2. Run `/implement-spec #613` with one implementer subagent at a time. Push each ticket and let `ci` pass before the next (the #594 run found its `e2e` failure only at the end).
3. When the deploy check passes, close it, overwrite this note, and move to the next spec.

## Pending owner actions (from #594)

- The Worker's reader route was renamed to `/api/email/reader` (#620). The old family-word path now returns 404 (verified on production); the owner route is unchanged.
- Repo comments say the owner's Apps Script fetches `/api/email/owner` and `/api/email/reader` at 08:45. The script a VM session pulled with clasp (project `stockpilot`, version 6) has no such fetch: its `morning()` calls `/api/email/morning`, which 404s on production, and no code path found passes the reader path to its `send` operation.
- Unknown: which Google account and script actually sends the morning email. The Worker deploys under the second Cloudflare account, so the script may sit under the matching Google account (a guess).
- Open owner question: does the 08:45 email arrive today, and from which script? If not, the fix is a new change (`morning()` fetches the reader and owner pages and mails them), which needs the owner's decision.
- Decision still open: archived days were dropped (nothing ever wrote the table; production was not checked).

## Notes

- #613 needs the Worker's screen-store write door to count KV writes per quota day, and moves stock shard head, call and chance into one every-stock bundle. Its fast-content split changes what a stock shard holds, so read the empty-shard read in `web/src/panes/stock/useStockEntry.ts` first: a shard no stock hashes into is never stored.
- After a merge to `main`, check that `ci` started; if no run appears, start `deploy` by `workflow_dispatch`.
- Ideas for after the queue are in #612 (feature backlog); they go through `/triage`.
- The forecast research is in `docs/research/forecast-factors-india.md`. Its sources were read only through search summaries, so check the PDFs before any number becomes a constant.
- The glossary's Limits and Controls entries are out of date until #613 lands.

# Handoff

The current state, for the next session. Overwrite this file when you finish work; don't add dated docs.

## Queue (owner, 14 Dec 2026)

Specs run one at a time, in this order. Each spec's Further Notes names the spec before and after it.

1. #594 v4.2.1 Clean base: dead code deleted, tests beside their modules, one Admin module, one price reader and stock panel, one screen-reading module. Ticketed: #614 to #628, sub-issues of #594 with native blocking links; #614 and #615 start first.
2. #613 v4.2.2 KV budget and health: fast content out of the stock shards, one write door, Job health in the database.
3. #564 v4.3 Reliable sources: one outbound call, an adapter per source, health per source, one Job runner.
4. #566 v4.4 Web: owner marks, one market clock, words that format, one live price, one list row, one Shown call.
5. #565 v4.5 One forecast.

## Next step

Take the first spec in the queue that is still open:

1. If it has no open tickets (sub-issues), run `/to-tickets <spec>` against the code as it is then. The owner pre-approves a breakdown that follows the spec: check the skill's three questions yourself instead of waiting.
2. Run `/implement-spec <spec>` with one implementer subagent at a time.
3. When the spec's deploy check passes, close it, overwrite this note, and move to the next spec.

## Notes

- Ideas for after the queue are in #612 (feature backlog); they go through `/triage`.
- The forecast research is in `docs/research/forecast-factors-india.md`. Its sources were read only through search summaries, so check the PDFs before any number becomes a constant.
- #620 renames the morning email's reader route: the owner updates the Apps Script in the same deploy, so its PR body must say so.
- The glossary's Limits and Controls entries are out of date until #613 lands.

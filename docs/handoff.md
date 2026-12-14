# Handoff

The current state, for the next session. Overwrite this file when you finish work; don't add dated docs.

## Queue (owner, 14 Dec 2026)

Specs run one at a time, in this order:

1. #594 v4.2.1 Clean base and KV budget: fast content out of the stock shards, one write door for KV, Job health in the database, dead code and tables deleted, owner marks. Production KV writes passed the free 1,000 a day on 7 Dec.
2. #564 v4.3 Reliable sources: one outbound call, an adapter per source, health per source (tickets #568 to #577, plus #595 fast tests and #596 one runner).
3. #565 v4.4 One forecast: a code-driven score for every liquid stock, Ideas as its top 25, an honest replay and a live scorer (#578 to #587). It builds on #574 (price reader), #597 (the stock panel) and #598 (read each table once a run).
4. #566 v4.5 Web: words that format, one live price, one market clock (#588 to #590).
5. #567 v4.6 Web: one screen-reading module, one list-row adapter (#591, #592, #599 to #601).

#594 is ticketed (#603 to #611). The order of the specs and their tickets is under review with the owner (14 Dec): check this note again before `/implement-spec`.

## Notes

- Spec 510 is closed. Its open tickets were folded into #564.
- The forecast research is in `docs/research/forecast-factors-india.md`. Its sources were read only through search summaries, so check the PDFs before any number becomes a constant.
- The Worker's cron is the only timer: morning, weekly, results, news and quotes.

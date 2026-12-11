# Handoff

The current state, for the next session. Overwrite this file when you finish work; don't add dated docs.

## Queue (owner, 11 Dec 2026)

Specs run one at a time, in this order:

1. #564 v4.3 Reliable sources: one outbound call, an adapter per source, health per source (tickets #568 to #577).
2. #565 v4.4 One forecast: a code-driven score for every liquid stock, Ideas as its top 25, an honest replay and a live scorer (#578 to #587). It builds on #574 (price reader).
3. #566 v4.5 Web: words that format, one live price, one market clock (#588 to #590).
4. #567 v4.6 Web: one screen-reading module, one list-row adapter (#591, #592).

Next step: `/implement-spec 564` in a cloud session.

## Notes

- Spec 510 is closed. Its open tickets were folded into #564.
- The forecast research is in `docs/research/forecast-factors-india.md`. Its sources were read only through search summaries, so check the PDFs before any number becomes a constant.
- The Worker's cron is the only timer: morning, weekly, results, news and quotes.

---
status: accepted
---
# Point-in-time storage: every fact carries the date it became knowable

**Context.** Backtests and the scorecard are only honest if a row shows what was known on a given day. Sources revise results, restate shareholding, rename symbols and delist names; adjusted prices change on every split. `docs/research/source-map.md` marks which sources carry a knowable-from time; `docs/research/signals.md` and `docs/research/algorithms.md` show how look-ahead and survivor bias inflate results.

**Decision.**
- Every fact stores the date it became knowable (`known_from`) beside the date it describes.
- A revision appends a new row; nothing is overwritten. A second run on the same day replaces that day's row (the day is the grain: no reader can have seen the first one as a different day).
- Delisted names are kept.
- Prices are stored raw, with a corporate-actions table; adjusted series are derived, never stored as truth.
- A benchmark comparison is always total-return against total-return.

**Consequences.** Tables are larger and queries must say "as of". Any model table can be rebuilt as it stood on any past date. A source with no knowable-from time gets the date we first fetched it, which is recorded as such. Supersedes nothing; ADR 0011's "Published data is rebuilt" still holds for derived tables, and this rule governs the facts they are built from.

**Amendment (ADR 0034).** The Replay's application of the last rule: both sides are total return. The stock's side is its split-adjusted close with dividends added back and delisted names booked to their last price; the index side is the Nifty 50 TRI.
